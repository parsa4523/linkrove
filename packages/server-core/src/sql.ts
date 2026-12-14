/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// SqlClient service: better-sqlite3 wrapper over the desktop capture-cache
// database (`<userData>/desktop-cache.db`): page metadata (7-day TTL), image
// blobs, image captures and page covers. The sync eventlog lives in Evolu's
// own relay db (`evolu-relay.db`, owned by the EvoluRelay service); bytes stay
// in files under `<userData>/captures/` (see docs/implementation-notes.md).
import { RichPageMetadataSchema } from "@bookmark/extension-protocol";
import type {
  PageMetadata,
  RichPageMetadata,
} from "@bookmark/extension-protocol";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { Config } from "./config.ts";

const PAGE_METADATA_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS page_metadata (url TEXT PRIMARY KEY, title TEXT, description TEXT, image TEXT, logo TEXT, rich_json TEXT, fetched_at INTEGER NOT NULL)";
const PAGE_METADATA_GET_SQL =
  "SELECT description, fetched_at, image, logo, rich_json, title FROM page_metadata WHERE url = ?";
const PAGE_METADATA_SET_SQL =
  "INSERT INTO page_metadata (description, fetched_at, image, logo, rich_json, title, url) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(url) DO UPDATE SET description = excluded.description, fetched_at = excluded.fetched_at, image = excluded.image, logo = excluded.logo, rich_json = excluded.rich_json, title = excluded.title";
/** Rows older than this are cache misses (lazy expiry — upserts overwrite). */
export const PAGE_METADATA_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_BLOB_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS image_blob (content_hash TEXT PRIMARY KEY, mime TEXT NOT NULL, byte_size INTEGER NOT NULL, captured_at INTEGER NOT NULL)";
const IMAGE_BLOB_GET_SQL =
  "SELECT byte_size, captured_at, mime FROM image_blob WHERE content_hash = ?";
const IMAGE_BLOB_SET_SQL =
  "INSERT INTO image_blob (byte_size, captured_at, content_hash, mime) VALUES (?, ?, ?, ?) ON CONFLICT(content_hash) DO UPDATE SET byte_size = excluded.byte_size, captured_at = excluded.captured_at, mime = excluded.mime";
const IMAGE_CAPTURE_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS image_capture (remote_url TEXT PRIMARY KEY, kind TEXT NOT NULL, content_hash TEXT, mime TEXT, failed_reason TEXT, failed_at INTEGER, updated_at INTEGER NOT NULL)";
const IMAGE_CAPTURE_GET_SQL =
  "SELECT content_hash, failed_at, failed_reason, kind, mime, updated_at FROM image_capture WHERE remote_url = ?";
const IMAGE_CAPTURE_SET_CAPTURED_SQL =
  "INSERT INTO image_capture (content_hash, failed_at, failed_reason, kind, mime, remote_url, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?) ON CONFLICT(remote_url) DO UPDATE SET content_hash = excluded.content_hash, failed_at = NULL, failed_reason = NULL, kind = excluded.kind, mime = excluded.mime, updated_at = excluded.updated_at";
const IMAGE_CAPTURE_SET_FAILED_SQL =
  "INSERT INTO image_capture (content_hash, failed_at, failed_reason, kind, mime, remote_url, updated_at) VALUES (NULL, ?, ?, ?, NULL, ?, ?) ON CONFLICT(remote_url) DO UPDATE SET content_hash = NULL, failed_at = excluded.failed_at, failed_reason = excluded.failed_reason, kind = excluded.kind, mime = NULL, updated_at = excluded.updated_at";
const PAGE_COVER_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS page_cover (page_url TEXT PRIMARY KEY, remote_url TEXT NOT NULL, content_hash TEXT NOT NULL, source TEXT NOT NULL, updated_at INTEGER NOT NULL)";
const PAGE_COVER_GET_SQL =
  "SELECT content_hash, remote_url, source, updated_at FROM page_cover WHERE page_url = ?";
const PAGE_COVER_SET_SQL =
  "INSERT INTO page_cover (content_hash, page_url, remote_url, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(page_url) DO UPDATE SET content_hash = excluded.content_hash, remote_url = excluded.remote_url, source = excluded.source, updated_at = excluded.updated_at";
const SITE_FAVICON_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS site_favicon (host TEXT PRIMARY KEY, remote_url TEXT NOT NULL, content_hash TEXT NOT NULL, tier INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)";
const SITE_FAVICON_GET_SQL =
  "SELECT content_hash, remote_url, tier, updated_at FROM site_favicon WHERE host = ?";
const SITE_FAVICON_SET_SQL =
  "INSERT INTO site_favicon (content_hash, host, remote_url, tier, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(host) DO UPDATE SET content_hash = excluded.content_hash, remote_url = excluded.remote_url, tier = excluded.tier, updated_at = excluded.updated_at";

export type SqlValue = null | Buffer | bigint | number | string;

export type SqlRow = Record<string, SqlValue>;

/** One cached page-metadata row keyed by bookmark URL. */
export interface PageMetadataRow {
  readonly description: string | null;
  readonly fetchedAt: number;
  readonly image: string | null;
  readonly logo: string | null;
  readonly rich?: RichPageMetadata | null;
  readonly title: string | null;
}

export interface ImageBlobRow {
  readonly byteSize: number;
  readonly capturedAt: number;
  readonly contentHash: string;
  readonly mime: string;
}

export interface ImageCaptureRow {
  readonly contentHash: string | null;
  readonly failedAt: number | null;
  readonly failedReason: string | null;
  readonly kind: string;
  readonly mime: string | null;
  readonly updatedAt: number;
}

export interface PageCoverRow {
  readonly contentHash: string;
  readonly pageUrl: string;
  readonly remoteUrl: string;
  readonly source: string;
  readonly updatedAt: number;
}

export interface SiteFaviconRow {
  readonly contentHash: string;
  readonly host: string;
  readonly remoteUrl: string;
  readonly tier: number;
  readonly updatedAt: number;
}

export class SqlError extends Schema.TaggedError<SqlError>()("SqlError", {
  cause: Schema.Defect(),
  message: Schema.String,
}) {}

/** Nullable TEXT column -> string | null. */
const textOrNullColumn = (value: SqlValue | undefined): string | null =>
  value === undefined || value === null ? null : String(value);

export interface SaveCapturedBlobArgs {
  readonly byteSize: number;
  readonly contentHash: string;
  readonly kind: string;
  readonly mime: string;
  readonly nowMs: number;
  readonly remoteUrl: string;
}

/** Synchronous, throwing core — trivially testable; the service wraps it. */
export interface SqliteCore {
  readonly close: () => void;
  readonly imageBlobGet: (contentHash: string) => ImageBlobRow | null;
  readonly imageBlobSet: (
    contentHash: string,
    mime: string,
    byteSize: number,
    nowMs: number
  ) => void;
  readonly imageCaptureGet: (remoteUrl: string) => ImageCaptureRow | null;
  readonly imageCaptureSetCaptured: (
    remoteUrl: string,
    kind: string,
    contentHash: string,
    mime: string,
    nowMs: number
  ) => void;
  readonly imageCaptureSetFailed: (
    remoteUrl: string,
    kind: string,
    failedReason: string,
    nowMs: number
  ) => void;
  readonly init: () => void;
  readonly pageCoverGet: (pageUrl: string) => PageCoverRow | null;
  readonly pageCoverSet: (
    pageUrl: string,
    remoteUrl: string,
    contentHash: string,
    source: string,
    nowMs: number
  ) => void;
  readonly pageMetadataGet: (
    url: string,
    nowMs: number
  ) => PageMetadataRow | null;
  readonly pageMetadataSet: (
    url: string,
    meta: PageMetadata,
    nowMs: number
  ) => void;
  readonly saveCapturedBlob: (args: SaveCapturedBlobArgs) => void;
  readonly siteFaviconGet: (host: string) => SiteFaviconRow | null;
  readonly siteFaviconSet: (
    host: string,
    remoteUrl: string,
    contentHash: string,
    nowMs: number,
    tier?: number
  ) => void;
}

const decodeRichJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(RichPageMetadataSchema)
);

const ensureColumn = (
  db: Database.Database,
  table: string,
  column: string,
  alterSql: string
): void => {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as {
    name?: string;
  }[];
  if (!columns.some((col) => col.name === column)) {
    db.exec(alterSql);
  }
};

const parseRichJson = (raw: SqlValue | undefined): RichPageMetadata | null => {
  if (typeof raw !== "string" || raw === "") {
    return null;
  }
  return Option.getOrNull(decodeRichJson(raw));
};

const initSchema = (db: Database.Database): void => {
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(PAGE_METADATA_TABLE_SQL);
  ensureColumn(
    db,
    "page_metadata",
    "rich_json",
    "ALTER TABLE page_metadata ADD COLUMN rich_json TEXT"
  );
  db.exec(IMAGE_BLOB_TABLE_SQL);
  db.exec(IMAGE_CAPTURE_TABLE_SQL);
  db.exec(PAGE_COVER_TABLE_SQL);
  db.exec(SITE_FAVICON_TABLE_SQL);
  ensureColumn(
    db,
    "site_favicon",
    "tier",
    "ALTER TABLE site_favicon ADD COLUMN tier INTEGER NOT NULL DEFAULT 0"
  );
};

export const makeSqliteCore = (db: Database.Database): SqliteCore => {
  initSchema(db);

  const imageBlobGetStmt = db.prepare(IMAGE_BLOB_GET_SQL);
  const imageBlobSetStmt = db.prepare(IMAGE_BLOB_SET_SQL);
  const imageCaptureGetStmt = db.prepare(IMAGE_CAPTURE_GET_SQL);
  const imageCaptureSetCapturedStmt = db.prepare(
    IMAGE_CAPTURE_SET_CAPTURED_SQL
  );
  const imageCaptureSetFailedStmt = db.prepare(IMAGE_CAPTURE_SET_FAILED_SQL);
  const pageCoverGetStmt = db.prepare(PAGE_COVER_GET_SQL);
  const pageCoverSetStmt = db.prepare(PAGE_COVER_SET_SQL);
  const pageMetadataGetStmt = db.prepare(PAGE_METADATA_GET_SQL);
  const pageMetadataSetStmt = db.prepare(PAGE_METADATA_SET_SQL);
  const siteFaviconGetStmt = db.prepare(SITE_FAVICON_GET_SQL);
  const siteFaviconSetStmt = db.prepare(SITE_FAVICON_SET_SQL);

  const saveCapturedBlobTx = db.transaction((args: SaveCapturedBlobArgs) => {
    imageBlobSetStmt.run(
      args.byteSize,
      args.nowMs,
      args.contentHash,
      args.mime
    );
    imageCaptureSetCapturedStmt.run(
      args.contentHash,
      args.nowMs,
      args.kind,
      args.mime,
      args.remoteUrl,
      args.nowMs
    );
  });

  const core: SqliteCore = {
    close: () => {
      db.close();
    },
    imageBlobGet: (contentHash) => {
      const row = imageBlobGetStmt.get(contentHash) as SqlRow | undefined;
      if (row === undefined) {
        return null;
      }
      return {
        byteSize: Number(row.byte_size),
        capturedAt: Number(row.captured_at),
        contentHash,
        mime: String(row.mime),
      };
    },
    imageBlobSet: (contentHash, mime, byteSize, nowMs) => {
      imageBlobSetStmt.run(byteSize, nowMs, contentHash, mime);
    },
    imageCaptureGet: (remoteUrl) => {
      const row = imageCaptureGetStmt.get(remoteUrl) as SqlRow | undefined;
      if (row === undefined) {
        return null;
      }
      return {
        contentHash: textOrNullColumn(row.content_hash),
        failedAt:
          row.failed_at === null || row.failed_at === undefined
            ? null
            : Number(row.failed_at),
        failedReason: textOrNullColumn(row.failed_reason),
        kind: String(row.kind),
        mime: textOrNullColumn(row.mime),
        updatedAt: Number(row.updated_at),
      };
    },
    imageCaptureSetCaptured: (remoteUrl, kind, contentHash, mime, nowMs) => {
      imageCaptureSetCapturedStmt.run(
        contentHash,
        nowMs,
        kind,
        mime,
        remoteUrl,
        nowMs
      );
    },
    imageCaptureSetFailed: (remoteUrl, kind, failedReason, nowMs) => {
      imageCaptureSetFailedStmt.run(
        nowMs,
        failedReason,
        kind,
        remoteUrl,
        nowMs
      );
    },
    init: () => {
      initSchema(db);
    },
    pageCoverGet: (pageUrl) => {
      const row = pageCoverGetStmt.get(pageUrl) as SqlRow | undefined;
      if (row === undefined) {
        return null;
      }
      return {
        contentHash: String(row.content_hash),
        pageUrl,
        remoteUrl: String(row.remote_url),
        source: String(row.source),
        updatedAt: Number(row.updated_at),
      };
    },
    pageCoverSet: (pageUrl, remoteUrl, contentHash, source, nowMs) => {
      pageCoverSetStmt.run(contentHash, pageUrl, remoteUrl, source, nowMs);
    },
    pageMetadataGet: (url, nowMs) => {
      const row = pageMetadataGetStmt.get(url) as SqlRow | undefined;
      if (row === undefined) {
        return null;
      }
      const fetchedAt = Number(row.fetched_at);
      // Lazy TTL: a stale row is a cache miss; the upsert overwrites it.
      if (fetchedAt <= nowMs - PAGE_METADATA_TTL_MS) {
        return null;
      }
      const rich = parseRichJson(row.rich_json);
      return {
        description: textOrNullColumn(row.description),
        fetchedAt,
        image: textOrNullColumn(row.image),
        logo: textOrNullColumn(row.logo),
        ...(rich === null ? {} : { rich }),
        title: textOrNullColumn(row.title),
      };
    },
    pageMetadataSet: (url, meta, nowMs) => {
      const richJson =
        meta.rich === null || meta.rich === undefined
          ? null
          : JSON.stringify(meta.rich);
      pageMetadataSetStmt.run(
        meta.description,
        nowMs,
        meta.image,
        meta.logo,
        richJson,
        meta.title,
        url
      );
    },
    saveCapturedBlob: (args) => {
      saveCapturedBlobTx(args);
    },
    siteFaviconGet: (host) => {
      const row = siteFaviconGetStmt.get(host) as SqlRow | undefined;
      if (row === undefined) {
        return null;
      }
      return {
        contentHash: String(row.content_hash),
        host,
        remoteUrl: String(row.remote_url),
        tier: Number(row.tier ?? 0),
        updatedAt: Number(row.updated_at),
      };
    },
    siteFaviconSet: (host, remoteUrl, contentHash, nowMs, tier = 0) => {
      siteFaviconSetStmt.run(contentHash, host, remoteUrl, tier, nowMs);
    },
  };
  return core;
};

const attempt = <A>(
  message: string,
  thunk: () => A
): Effect.Effect<A, SqlError> =>
  Effect.try({
    catch: (cause) => new SqlError({ cause, message }),
    try: thunk,
  });

export interface SqlClientService {
  readonly close: () => Effect.Effect<void, SqlError>;
  readonly imageBlobGet: (
    contentHash: string
  ) => Effect.Effect<ImageBlobRow | null, SqlError>;
  readonly imageBlobSet: (
    contentHash: string,
    mime: string,
    byteSize: number,
    nowMs: number
  ) => Effect.Effect<void, SqlError>;
  readonly imageCaptureGet: (
    remoteUrl: string
  ) => Effect.Effect<ImageCaptureRow | null, SqlError>;
  readonly imageCaptureSetCaptured: (
    remoteUrl: string,
    kind: string,
    contentHash: string,
    mime: string,
    nowMs: number
  ) => Effect.Effect<void, SqlError>;
  readonly imageCaptureSetFailed: (
    remoteUrl: string,
    kind: string,
    failedReason: string,
    nowMs: number
  ) => Effect.Effect<void, SqlError>;
  readonly init: () => Effect.Effect<void, SqlError>;
  readonly pageCoverGet: (
    pageUrl: string
  ) => Effect.Effect<PageCoverRow | null, SqlError>;
  readonly pageCoverSet: (
    pageUrl: string,
    remoteUrl: string,
    contentHash: string,
    source: string,
    nowMs: number
  ) => Effect.Effect<void, SqlError>;
  readonly pageMetadataGet: (
    url: string,
    nowMs: number
  ) => Effect.Effect<PageMetadataRow | null, SqlError>;
  readonly pageMetadataSet: (
    url: string,
    meta: PageMetadata,
    nowMs: number
  ) => Effect.Effect<void, SqlError>;
  readonly saveCapturedBlob: (
    args: SaveCapturedBlobArgs
  ) => Effect.Effect<void, SqlError>;
  readonly siteFaviconGet: (
    host: string
  ) => Effect.Effect<SiteFaviconRow | null, SqlError>;
  readonly siteFaviconSet: (
    host: string,
    remoteUrl: string,
    contentHash: string,
    nowMs: number,
    tier?: number
  ) => Effect.Effect<void, SqlError>;
}

export class SqlClient extends Context.Service<SqlClient, SqlClientService>()(
  "bookmark/server-core/SqlClient"
) {}

export const makeSqlClient = (core: SqliteCore): SqlClientService => ({
  close: Effect.fn("SqlClient.close")(function* close() {
    yield* attempt("close cache database", () => {
      core.close();
    });
  }),
  imageBlobGet: Effect.fn("SqlClient.imageBlobGet")(function* imageBlobGet(
    contentHash: string
  ) {
    return yield* attempt("read image blob row", () =>
      core.imageBlobGet(contentHash)
    );
  }),
  imageBlobSet: Effect.fn("SqlClient.imageBlobSet")(function* imageBlobSet(
    contentHash: string,
    mime: string,
    byteSize: number,
    nowMs: number
  ) {
    yield* attempt("write image blob row", () => {
      core.imageBlobSet(contentHash, mime, byteSize, nowMs);
    });
  }),
  imageCaptureGet: Effect.fn("SqlClient.imageCaptureGet")(
    function* imageCaptureGet(remoteUrl: string) {
      return yield* attempt("read image capture row", () =>
        core.imageCaptureGet(remoteUrl)
      );
    }
  ),
  imageCaptureSetCaptured: Effect.fn("SqlClient.imageCaptureSetCaptured")(
    function* imageCaptureSetCaptured(
      remoteUrl: string,
      kind: string,
      contentHash: string,
      mime: string,
      nowMs: number
    ) {
      yield* attempt("write captured image row", () => {
        core.imageCaptureSetCaptured(remoteUrl, kind, contentHash, mime, nowMs);
      });
    }
  ),
  imageCaptureSetFailed: Effect.fn("SqlClient.imageCaptureSetFailed")(
    function* imageCaptureSetFailed(
      remoteUrl: string,
      kind: string,
      failedReason: string,
      nowMs: number
    ) {
      yield* attempt("write failed image capture row", () => {
        core.imageCaptureSetFailed(remoteUrl, kind, failedReason, nowMs);
      });
    }
  ),
  init: Effect.fn("SqlClient.init")(function* init() {
    yield* attempt("init cache database", () => {
      core.init();
    });
  }),
  pageCoverGet: Effect.fn("SqlClient.pageCoverGet")(function* pageCoverGet(
    pageUrl: string
  ) {
    return yield* attempt("read page cover row", () =>
      core.pageCoverGet(pageUrl)
    );
  }),
  pageCoverSet: Effect.fn("SqlClient.pageCoverSet")(function* pageCoverSet(
    pageUrl: string,
    remoteUrl: string,
    contentHash: string,
    source: string,
    nowMs: number
  ) {
    yield* attempt("write page cover row", () => {
      core.pageCoverSet(pageUrl, remoteUrl, contentHash, source, nowMs);
    });
  }),
  pageMetadataGet: Effect.fn("SqlClient.pageMetadataGet")(
    function* pageMetadataGet(url: string, nowMs: number) {
      return yield* attempt("read page metadata", () =>
        core.pageMetadataGet(url, nowMs)
      );
    }
  ),
  pageMetadataSet: Effect.fn("SqlClient.pageMetadataSet")(
    function* pageMetadataSet(url: string, meta: PageMetadata, nowMs: number) {
      yield* attempt("write page metadata", () => {
        core.pageMetadataSet(url, meta, nowMs);
      });
    }
  ),
  saveCapturedBlob: Effect.fn("SqlClient.saveCapturedBlob")(
    function* saveCapturedBlob(args: SaveCapturedBlobArgs) {
      yield* attempt("write captured image transaction", () => {
        core.saveCapturedBlob(args);
      });
    }
  ),
  siteFaviconGet: Effect.fn("SqlClient.siteFaviconGet")(
    function* siteFaviconGet(host: string) {
      return yield* attempt("read site favicon row", () =>
        core.siteFaviconGet(host)
      );
    }
  ),
  siteFaviconSet: Effect.fn("SqlClient.siteFaviconSet")(
    function* siteFaviconSet(
      host: string,
      remoteUrl: string,
      contentHash: string,
      nowMs: number,
      tier?: number
    ) {
      yield* attempt("write site favicon row", () => {
        core.siteFaviconSet(host, remoteUrl, contentHash, nowMs, tier);
      });
    }
  ),
});

/** Opens the cache db from Config.paths.cacheDbPath (WAL); closes on scope exit. */
export const SqlClientLive: Layer.Layer<SqlClient, never, Config> =
  Layer.effect(
    SqlClient,
    Effect.gen(function* SqlClientLive() {
      const config = yield* Config;
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => new BetterSqlite3(config.paths.cacheDbPath)),
        (opened) =>
          Effect.sync(() => {
            opened.close();
          })
      );
      const core = makeSqliteCore(db);
      return SqlClient.of(makeSqlClient(core));
    })
  );
