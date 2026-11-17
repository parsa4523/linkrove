/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// SqlClient service: better-sqlite3 wrapper persisting the relay event log
// (`eventlog_v1_<storeId>` rows + `meta` kv) and the page-metadata cache
// (`page_metadata`, 7-day TTL), plus a driver-compatible surface for
// @bookmark/sync/server (see docs/implementation-notes.md relay contract).
import type { PageMetadata } from "@bookmark/extension-protocol";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { Context, Effect, Layer, Schema } from "effect";

import { Config } from "./config.ts";

export const STORE_ID_PATTERN = /^[\w-]+$/u;
export const EVENTLOG_TABLE_PREFIX = "eventlog_v1_";
const META_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)";
const META_GET_SQL = "SELECT value FROM meta WHERE key = ?";
const META_SET_SQL =
  "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
const PAGE_METADATA_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS page_metadata (url TEXT PRIMARY KEY, title TEXT, description TEXT, image TEXT, logo TEXT, fetched_at INTEGER NOT NULL)";
const PAGE_METADATA_GET_SQL =
  "SELECT description, fetched_at, image, logo, title FROM page_metadata WHERE url = ?";
const PAGE_METADATA_SET_SQL =
  "INSERT INTO page_metadata (description, fetched_at, image, logo, title, url) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(url) DO UPDATE SET description = excluded.description, fetched_at = excluded.fetched_at, image = excluded.image, logo = excluded.logo, title = excluded.title";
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
const EMPTY_HEAD = -1;
const HEAD_COLUMN = "head";

export type SqlValue = null | Buffer | bigint | number | string;

export type SqlRow = Record<string, SqlValue>;

export interface SqlRunResult {
  readonly changes: number | bigint;
  readonly lastInsertRowid: number | bigint;
}

export interface SqliteStatement {
  readonly all: (...params: SqlValue[]) => SqlRow[];
  readonly get: (...params: SqlValue[]) => SqlRow | undefined;
  readonly run: (...params: SqlValue[]) => SqlRunResult;
}

/**
 * Minimal driver interface @bookmark/sync/server consumes:
 * { prepare, run, all, transaction } — caller owns the Database.
 */
export interface SqliteDriver {
  readonly all: (sql: string, ...params: SqlValue[]) => SqlRow[];
  readonly prepare: (sql: string) => SqliteStatement;
  readonly run: (sql: string, ...params: SqlValue[]) => SqlRunResult;
  readonly transaction: <A>(fn: () => A) => A;
}

/** One relay event row; mirrors LiveStoreEvent.Global.Encoded with args as JSON. */
export interface RelayEventRow {
  readonly args: unknown;
  readonly clientId: string;
  readonly name: string;
  readonly parentSeqNum: number;
  readonly seqNum: number;
  readonly sessionId: string;
}

/** One cached page-metadata row keyed by bookmark URL. */
export interface PageMetadataRow {
  readonly description: string | null;
  readonly fetchedAt: number;
  readonly image: string | null;
  readonly logo: string | null;
  readonly title: string | null;
}

/** One stored image's byte identity: hash → mime + size + first-capture time. */
export interface ImageBlobRow {
  readonly byteSize: number;
  readonly capturedAt: number;
  readonly contentHash: string;
  readonly mime: string;
}

/** One capture attempt's state for a remote URL: success or typed failure. */
export interface ImageCaptureRow {
  readonly contentHash: string | null;
  readonly failedAt: number | null;
  readonly failedReason: string | null;
  readonly kind: string;
  readonly mime: string | null;
  readonly updatedAt: number;
}

/** One page's winning cover capture (offline-relaunch path). */
export interface PageCoverRow {
  readonly contentHash: string;
  readonly pageUrl: string;
  readonly remoteUrl: string;
  readonly source: string;
  readonly updatedAt: number;
}

export class SqlError extends Schema.TaggedError<SqlError>()("SqlError", {
  cause: Schema.Defect(),
  message: Schema.String,
}) {}

/** Store ids become table names — restrict to table-safe characters. */
export const eventlogTableName = (storeId: string): string => {
  if (!STORE_ID_PATTERN.test(storeId)) {
    throw new Error(`invalid storeId: ${storeId}`);
  }
  return `${EVENTLOG_TABLE_PREFIX}${storeId}`;
};

const eventlogTableSql = (table: string): string =>
  `CREATE TABLE IF NOT EXISTS ${table} (
  args TEXT NOT NULL,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_seq_num INTEGER NOT NULL,
  seq_num INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL
)`;

const insertSql = (table: string): string =>
  `INSERT OR REPLACE INTO ${table} (args, client_id, name, parent_seq_num, seq_num, session_id) VALUES (?, ?, ?, ?, ?, ?)`;

/** Nullable TEXT column -> string | null. */
const textOrNullColumn = (value: SqlValue | undefined): string | null =>
  value === undefined || value === null ? null : String(value);

const rowFromDb = (raw: SqlRow): RelayEventRow => ({
  args: JSON.parse(String(raw.args)) as unknown,
  clientId: String(raw.client_id),
  name: String(raw.name),
  parentSeqNum: Number(raw.parent_seq_num),
  seqNum: Number(raw.seq_num),
  sessionId: String(raw.session_id),
});

const rowToParams = (event: RelayEventRow): SqlValue[] => [
  JSON.stringify(event.args),
  event.clientId,
  event.name,
  event.parentSeqNum,
  event.seqNum,
  event.sessionId,
];

/** Synchronous, throwing core — trivially testable; the service wraps it. */
export interface SqliteCore {
  readonly close: () => void;
  readonly driver: () => SqliteDriver;
  readonly ensureEventlogTable: (storeId: string) => void;
  readonly eventsSince: (
    storeId: string,
    cursor: number,
    limit: number
  ) => RelayEventRow[];
  readonly head: (storeId: string) => number;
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
  readonly insertEvents: (storeId: string, events: RelayEventRow[]) => number;
  readonly metaGet: (key: string) => string | null;
  readonly metaSet: (key: string, value: string) => void;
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
}

export const makeSqliteCore = (db: Database.Database): SqliteCore => {
  const ensureEventlogTable = (storeId: string): void => {
    const table = eventlogTableName(storeId);
    db.exec(eventlogTableSql(table));
  };

  const core: SqliteCore = {
    close: () => {
      db.close();
    },
    driver: () => ({
      all: (sql, ...params) => db.prepare(sql).all(...params) as SqlRow[],
      prepare: (sql) => {
        const statement = db.prepare(sql);
        return {
          all: (...params) => statement.all(...params) as SqlRow[],
          get: (...params) => statement.get(...params) as SqlRow | undefined,
          run: (...params) => statement.run(...params),
        };
      },
      run: (sql, ...params) => db.prepare(sql).run(...params),
      transaction: (fn) => db.transaction(fn)(),
    }),
    ensureEventlogTable,
    eventsSince: (storeId, cursor, limit) => {
      ensureEventlogTable(storeId);
      const table = eventlogTableName(storeId);
      const rows = db
        .prepare(
          `SELECT args, client_id, name, parent_seq_num, seq_num, session_id FROM ${table} WHERE seq_num > ? ORDER BY seq_num ASC LIMIT ?`
        )
        .all(cursor, limit) as SqlRow[];
      return rows.map(rowFromDb);
    },
    head: (storeId) => {
      ensureEventlogTable(storeId);
      const table = eventlogTableName(storeId);
      const row = db
        .prepare(`SELECT MAX(seq_num) AS ${HEAD_COLUMN} FROM ${table}`)
        .get() as SqlRow | undefined;
      const head = row?.[HEAD_COLUMN];
      return head === null || head === undefined ? EMPTY_HEAD : Number(head);
    },
    imageBlobGet: (contentHash) => {
      const row = db.prepare(IMAGE_BLOB_GET_SQL).get(contentHash) as
        | SqlRow
        | undefined;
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
      db.prepare(IMAGE_BLOB_SET_SQL).run(byteSize, nowMs, contentHash, mime);
    },
    imageCaptureGet: (remoteUrl) => {
      const row = db.prepare(IMAGE_CAPTURE_GET_SQL).get(remoteUrl) as
        | SqlRow
        | undefined;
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
      db.prepare(IMAGE_CAPTURE_SET_CAPTURED_SQL).run(
        contentHash,
        nowMs,
        kind,
        mime,
        remoteUrl,
        nowMs
      );
    },
    imageCaptureSetFailed: (remoteUrl, kind, failedReason, nowMs) => {
      db.prepare(IMAGE_CAPTURE_SET_FAILED_SQL).run(
        nowMs,
        failedReason,
        kind,
        remoteUrl,
        nowMs
      );
    },
    init: () => {
      db.pragma("journal_mode = WAL");
      db.exec(META_TABLE_SQL);
      db.exec(PAGE_METADATA_TABLE_SQL);
      db.exec(IMAGE_BLOB_TABLE_SQL);
      db.exec(IMAGE_CAPTURE_TABLE_SQL);
      db.exec(PAGE_COVER_TABLE_SQL);
    },
    insertEvents: (storeId, events) => {
      const inserted = db.transaction(() => {
        ensureEventlogTable(storeId);
        const table = eventlogTableName(storeId);
        const statement = db.prepare(insertSql(table));
        for (const event of events) {
          statement.run(...rowToParams(event));
        }
        return events.length;
      })();
      return inserted;
    },
    metaGet: (key) => {
      const row = db.prepare(META_GET_SQL).get(key) as SqlRow | undefined;
      const value = row?.value;
      return value === undefined || value === null ? null : String(value);
    },
    metaSet: (key, value) => {
      db.prepare(META_SET_SQL).run(key, value);
    },
    pageCoverGet: (pageUrl) => {
      const row = db.prepare(PAGE_COVER_GET_SQL).get(pageUrl) as
        | SqlRow
        | undefined;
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
      db.prepare(PAGE_COVER_SET_SQL).run(
        contentHash,
        pageUrl,
        remoteUrl,
        source,
        nowMs
      );
    },
    pageMetadataGet: (url, nowMs) => {
      const row = db.prepare(PAGE_METADATA_GET_SQL).get(url) as
        | SqlRow
        | undefined;
      if (row === undefined) {
        return null;
      }
      const fetchedAt = Number(row.fetched_at);
      // Lazy TTL: a stale row is a cache miss; the upsert overwrites it.
      if (fetchedAt <= nowMs - PAGE_METADATA_TTL_MS) {
        return null;
      }
      return {
        description: textOrNullColumn(row.description),
        fetchedAt,
        image: textOrNullColumn(row.image),
        logo: textOrNullColumn(row.logo),
        title: textOrNullColumn(row.title),
      };
    },
    pageMetadataSet: (url, meta, nowMs) => {
      db.prepare(PAGE_METADATA_SET_SQL).run(
        meta.description,
        nowMs,
        meta.image,
        meta.logo,
        meta.title,
        url
      );
    },
  };
  return core;
};

const attempt = <A>(
  message: string,
  thunk: () => A
): Effect.Effect<A, SqlError> =>
  Effect.sync(thunk).pipe(
    Effect.catchDefect((defect) => new SqlError({ cause: defect, message }))
  );

export interface SqlClientService {
  readonly close: () => Effect.Effect<void, SqlError>;
  readonly driver: () => SqliteDriver;
  readonly ensureEventlogTable: (
    storeId: string
  ) => Effect.Effect<void, SqlError>;
  readonly eventsSince: (
    storeId: string,
    cursor: number,
    limit: number
  ) => Effect.Effect<RelayEventRow[], SqlError>;
  readonly head: (storeId: string) => Effect.Effect<number, SqlError>;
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
  readonly insertEvents: (
    storeId: string,
    events: RelayEventRow[]
  ) => Effect.Effect<number, SqlError>;
  readonly metaGet: (key: string) => Effect.Effect<string | null, SqlError>;
  readonly metaSet: (
    key: string,
    value: string
  ) => Effect.Effect<void, SqlError>;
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
}

export class SqlClient extends Context.Service<SqlClient, SqlClientService>()(
  "bookmark/server-core/SqlClient"
) {}

export const makeSqlClient = (core: SqliteCore): SqlClientService => ({
  close: () =>
    attempt("close relay database", () => {
      core.close();
    }),
  driver: () => core.driver(),
  ensureEventlogTable: (storeId) =>
    attempt("ensure eventlog table", () => {
      core.ensureEventlogTable(storeId);
    }),
  eventsSince: (storeId, cursor, limit) =>
    attempt("read eventlog page", () =>
      core.eventsSince(storeId, cursor, limit)
    ),
  head: (storeId) => attempt("read eventlog head", () => core.head(storeId)),
  imageBlobGet: (contentHash) =>
    attempt("read image blob row", () => core.imageBlobGet(contentHash)),
  imageBlobSet: (contentHash, mime, byteSize, nowMs) =>
    attempt("write image blob row", () => {
      core.imageBlobSet(contentHash, mime, byteSize, nowMs);
    }),
  imageCaptureGet: (remoteUrl) =>
    attempt("read image capture row", () => core.imageCaptureGet(remoteUrl)),
  imageCaptureSetCaptured: (remoteUrl, kind, contentHash, mime, nowMs) =>
    attempt("write captured image row", () => {
      core.imageCaptureSetCaptured(remoteUrl, kind, contentHash, mime, nowMs);
    }),
  imageCaptureSetFailed: (remoteUrl, kind, failedReason, nowMs) =>
    attempt("write failed image capture row", () => {
      core.imageCaptureSetFailed(remoteUrl, kind, failedReason, nowMs);
    }),
  init: () =>
    attempt("init relay database", () => {
      core.init();
    }),
  insertEvents: (storeId, events) =>
    attempt("insert eventlog batch", () => core.insertEvents(storeId, events)),
  metaGet: (key) => attempt("read meta key", () => core.metaGet(key)),
  metaSet: (key, value) =>
    attempt("write meta key", () => {
      core.metaSet(key, value);
    }),
  pageCoverGet: (pageUrl) =>
    attempt("read page cover row", () => core.pageCoverGet(pageUrl)),
  pageCoverSet: (pageUrl, remoteUrl, contentHash, source, nowMs) =>
    attempt("write page cover row", () => {
      core.pageCoverSet(pageUrl, remoteUrl, contentHash, source, nowMs);
    }),
  pageMetadataGet: (url, nowMs) =>
    attempt("read page metadata", () => core.pageMetadataGet(url, nowMs)),
  pageMetadataSet: (url, meta, nowMs) =>
    attempt("write page metadata", () => {
      core.pageMetadataSet(url, meta, nowMs);
    }),
});

/** Opens relay.db from Config.paths.relayDbPath (WAL) and closes it on scope exit. */
export const SqlClientLive: Layer.Layer<SqlClient, never, Config> =
  Layer.effect(
    SqlClient,
    Effect.gen(function* SqlClientLive() {
      const config = yield* Config;
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => new BetterSqlite3(config.paths.relayDbPath)),
        (opened) =>
          Effect.sync(() => {
            opened.close();
          })
      );
      const core = makeSqliteCore(db);
      // Schema exists as soon as the database opens — consumers beyond the
      // relay server (page-metadata cache, capture tables) depend on it, and
      // with the relay disabled nothing else would ever call init.
      core.init();
      return SqlClient.of(makeSqlClient(core));
    })
  );
