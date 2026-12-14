/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// Content-addressed capture store. The capture:// ref format and the blob
// path layout are pinned here; bytes are written before rows.
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { Context, Effect, Layer, Predicate, Schema } from "effect";

import { Config } from "./config.ts";
import { SqlClient } from "./sql.ts";
import type { SqlClientService, SqlError } from "./sql.ts";

/** Mimes the store accepts (sniffed magic bytes, never Content-Type). */
export type ImageMime =
  | "image/gif"
  | "image/jpeg"
  | "image/png"
  | "image/svg+xml"
  | "image/webp"
  | "image/x-icon";

/** What the image is for: card cover art vs favicon/logo. */
export type CaptureKind = "cover" | "icon";

/**
 * Why a capture failed. `rejected-url` is a caller bug (non-web URL): the
 * manager logs it and writes no negative cache row, so fail() excludes it
 * from its parameter type.
 */
export type CaptureFailReason =
  | "no-source"
  | "not-image"
  | "oversized"
  | "rejected-url"
  | "timeout"
  | "unreachable";

export type StoreableFailReason = Exclude<CaptureFailReason, "rejected-url">;

export type CoverSource = "opengraph" | "screenshot" | "spotify" | "youtube";

/** capture://b/<64-hex-sha256>.<ext> — validated before any path join. */
export interface CaptureRef {
  readonly ext: "gif" | "ico" | "jpeg" | "png" | "svg" | "webp";
  readonly hash: string;
}

const REF_PATTERN =
  /^capture:\/\/b\/(?<hash>[0-9a-f]{64})\.(?<ext>gif|ico|jpeg|png|svg|webp)$/u;

export const parseCaptureRef = (ref: string): CaptureRef | null => {
  const match = REF_PATTERN.exec(ref);
  const { ext, hash } = match?.groups ?? {};
  if (ext === undefined || hash === undefined) {
    return null;
  }
  // The regex group already pinned ext to the literal set.
  return { ext: ext as CaptureRef["ext"], hash };
};

const EXT_FOR_MIME: Record<string, CaptureRef["ext"]> = {
  "image/gif": "gif",
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/svg+xml": "svg",
  "image/webp": "webp",
  "image/x-icon": "ico",
};

const extForMime = (mime: string): CaptureRef["ext"] | null => {
  const entry = Object.entries(EXT_FOR_MIME).find(([key]) => key === mime);
  return entry?.[1] ?? null;
};

export const captureRefFor = (
  contentHash: string,
  mime: string
): string | null => {
  const ext = extForMime(mime);
  const hashOk = /^[0-9a-f]{64}$/u.test(contentHash);
  return ext !== null && hashOk ? `capture://b/${contentHash}.${ext}` : null;
};

const MIME_FOR_EXT: Record<CaptureRef["ext"], string> = {
  gif: "image/gif",
  ico: "image/x-icon",
  jpeg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
};

export const mimeForRef = (ref: CaptureRef): string => MIME_FOR_EXT[ref.ext];

export const blobPathFor = (ref: CaptureRef, capturesDir: string): string =>
  path.join(capturesDir, "b", ref.hash.slice(0, 2), `${ref.hash}.${ref.ext}`);

const SVG_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

const buildBlobHeaders = (parsed: CaptureRef): Record<string, string> => {
  const headers: Record<string, string> = {
    "cache-control": "public, max-age=31536000, immutable",
    "content-type": mimeForRef(parsed),
    "x-content-type-options": "nosniff",
  };
  if (parsed.ext === "svg") {
    headers["content-security-policy"] = SVG_CSP;
  }
  return headers;
};

const isEnoentError = (error: unknown): boolean =>
  Predicate.isObject(error) && error.code === "ENOENT";

export const blobResponse = (ref: string, capturesDir: string): Response => {
  const parsed = parseCaptureRef(ref);
  if (parsed === null) {
    return new Response("not found", { status: 404 });
  }
  const blobPath = blobPathFor(parsed, capturesDir);
  try {
    const bytes = readFileSync(blobPath);
    return new Response(bytes, { headers: buildBlobHeaders(parsed) });
  } catch (error) {
    if (isEnoentError(error)) {
      return new Response("not found", { status: 404 });
    }
    throw error;
  }
};

export const blobResponseAsync = async (
  ref: string,
  capturesDir: string
): Promise<Response> => {
  const parsed = parseCaptureRef(ref);
  if (parsed === null) {
    return new Response("not found", { status: 404 });
  }
  const blobPath = blobPathFor(parsed, capturesDir);
  try {
    const bytes = await readFile(blobPath);
    return new Response(bytes, { headers: buildBlobHeaders(parsed) });
  } catch (error) {
    if (isEnoentError(error)) {
      return new Response("not found", { status: 404 });
    }
    throw error;
  }
};

export class CaptureStoreError extends Schema.TaggedError<CaptureStoreError>()(
  "CaptureStoreError",
  { cause: Schema.Defect(), message: Schema.String }
) {}

export interface SaveCaptureArgs {
  readonly bytes: Uint8Array;
  readonly kind: CaptureKind;
  readonly mime: ImageMime;
  readonly nowMs: number;
  readonly remoteUrl: string;
}

export interface FailCaptureArgs {
  readonly kind: CaptureKind;
  readonly nowMs: number;
  readonly reason: StoreableFailReason;
  readonly remoteUrl: string;
}

export interface PutPageCoverArgs {
  readonly contentHash: string;
  readonly nowMs: number;
  readonly pageUrl: string;
  readonly remoteUrl: string;
  readonly source: CoverSource;
}

export interface PutSiteFaviconArgs {
  readonly contentHash: string;
  readonly host: string;
  readonly nowMs: number;
  readonly remoteUrl: string;
  readonly tier?: number;
}

export type CaptureLookup =
  | {
      readonly _tag: "captured";
      readonly ref: string;
    }
  | {
      readonly _tag: "failed";
      readonly failedAt: number;
      readonly reason: string;
    };

export interface PageCoverHit {
  readonly pageUrl: string;
  readonly ref: string;
  readonly source: CoverSource;
}

export interface SiteFaviconHit {
  readonly host: string;
  readonly ref: string;
  readonly remoteUrl: string;
  readonly tier: number;
}

export interface CaptureStoreService {
  readonly fail: (
    args: FailCaptureArgs
  ) => Effect.Effect<void, CaptureStoreError>;
  /** Rows whose blob file vanished read as absent. */
  readonly get: (
    remoteUrl: string
  ) => Effect.Effect<CaptureLookup | null, CaptureStoreError>;
  readonly getPageCover: (
    pageUrl: string
  ) => Effect.Effect<PageCoverHit | null, CaptureStoreError>;
  readonly getSiteFavicon: (
    host: string
  ) => Effect.Effect<SiteFaviconHit | null, CaptureStoreError>;
  readonly putPageCover: (
    args: PutPageCoverArgs
  ) => Effect.Effect<void, CaptureStoreError>;
  readonly putSiteFavicon: (
    args: PutSiteFaviconArgs
  ) => Effect.Effect<void, CaptureStoreError>;
  readonly save: (
    args: SaveCaptureArgs
  ) => Effect.Effect<string, CaptureStoreError>;
}

export class CaptureStore extends Context.Service<
  CaptureStore,
  CaptureStoreService
>()("bookmark/server-core/CaptureStore") {}

const fromSql = <A>(
  message: string,
  effect: Effect.Effect<A, SqlError>
): Effect.Effect<A, CaptureStoreError> =>
  effect.pipe(
    Effect.mapError(
      (sqlError) =>
        new CaptureStoreError({
          cause: sqlError,
          message,
        })
    )
  );

const attempt = <A>(
  message: string,
  thunk: () => A
): Effect.Effect<A, CaptureStoreError> =>
  Effect.try({
    catch: (cause) => new CaptureStoreError({ cause, message }),
    try: thunk,
  });

const narrowCoverSource = (raw: string): CoverSource =>
  raw === "screenshot" || raw === "spotify" || raw === "youtube"
    ? raw
    : "opengraph";

export const makeCaptureStore = (args: {
  readonly capturesDir: string;
  readonly sql: SqlClientService;
}): CaptureStoreService => {
  const { capturesDir, sql } = args;

  const refOnDisk = (contentHash: string, mime: string): string | null => {
    const ext = extForMime(mime);
    if (ext === null || !/^[0-9a-f]{64}$/u.test(contentHash)) {
      return null;
    }
    const blobPath = blobPathFor({ ext, hash: contentHash }, capturesDir);
    return existsSync(blobPath) ? `capture://b/${contentHash}.${ext}` : null;
  };

  return {
    fail: Effect.fn("CaptureStore.fail")(function* fail(a: FailCaptureArgs) {
      yield* fromSql(
        "write capture failure row",
        sql.imageCaptureSetFailed(a.remoteUrl, a.kind, a.reason, a.nowMs)
      );
    }),
    get: Effect.fn("CaptureStore.get")(function* get(remoteUrl: string) {
      return yield* fromSql(
        "read capture row",
        Effect.gen(function* readCapture() {
          const row = yield* sql.imageCaptureGet(remoteUrl);
          if (row === null) {
            return null;
          }
          if (row.contentHash !== null && row.mime !== null) {
            const ref = refOnDisk(row.contentHash, row.mime);
            if (ref !== null) {
              return { _tag: "captured", ref } as const;
            }
          }
          if (row.failedAt !== null && row.failedReason !== null) {
            return {
              _tag: "failed",
              failedAt: row.failedAt,
              reason: row.failedReason,
            } as const;
          }
          return null;
        })
      );
    }),
    getPageCover: Effect.fn("CaptureStore.getPageCover")(function* getPageCover(
      pageUrl: string
    ) {
      return yield* fromSql(
        "read page cover row",
        Effect.gen(function* readPageCover() {
          const row = yield* sql.pageCoverGet(pageUrl);
          if (row === null) {
            return null;
          }
          const blob = yield* sql.imageBlobGet(row.contentHash);
          if (blob === null) {
            return null;
          }
          const ref = refOnDisk(blob.contentHash, blob.mime);
          if (ref === null) {
            return null;
          }
          return {
            pageUrl: row.pageUrl,
            ref,
            source: narrowCoverSource(row.source),
          };
        })
      );
    }),
    getSiteFavicon: Effect.fn("CaptureStore.getSiteFavicon")(
      function* getSiteFavicon(host: string) {
        return yield* fromSql(
          "read site favicon row",
          Effect.gen(function* readSiteFavicon() {
            const row = yield* sql.siteFaviconGet(host);
            if (row === null) {
              return null;
            }
            const blob = yield* sql.imageBlobGet(row.contentHash);
            if (blob === null) {
              return null;
            }
            const ref = refOnDisk(blob.contentHash, blob.mime);
            if (ref === null) {
              return null;
            }
            return {
              host: row.host,
              ref,
              remoteUrl: row.remoteUrl,
              tier: row.tier,
            };
          })
        );
      }
    ),
    putPageCover: Effect.fn("CaptureStore.putPageCover")(function* putPageCover(
      a: PutPageCoverArgs
    ) {
      yield* fromSql(
        "write page cover row",
        sql.pageCoverSet(
          a.pageUrl,
          a.remoteUrl,
          a.contentHash,
          a.source,
          a.nowMs
        )
      );
    }),
    putSiteFavicon: Effect.fn("CaptureStore.putSiteFavicon")(
      function* putSiteFavicon(a: PutSiteFaviconArgs) {
        yield* fromSql(
          "write site favicon row",
          sql.siteFaviconSet(
            a.host,
            a.remoteUrl,
            a.contentHash,
            a.nowMs,
            a.tier
          )
        );
      }
    ),
    save: Effect.fn("CaptureStore.save")(function* save(a: SaveCaptureArgs) {
      const contentHash = createHash("sha256").update(a.bytes).digest("hex");
      const ext = extForMime(a.mime);
      if (ext === null) {
        return yield* new CaptureStoreError({
          cause: "unknown mime",
          message: `unhashable capture payload for ${a.remoteUrl}`,
        });
      }
      const parsed: CaptureRef = { ext, hash: contentHash };
      const ref = `capture://b/${contentHash}.${ext}`;
      const blobPath = blobPathFor(parsed, capturesDir);
      yield* attempt("write blob bytes", () => {
        if (existsSync(blobPath)) {
          return;
        }
        mkdirSync(path.join(capturesDir, "b", contentHash.slice(0, 2)), {
          recursive: true,
        });
        const tmpPath = `${blobPath}.tmp-${randomUUID()}`;
        try {
          writeFileSync(tmpPath, a.bytes);
          renameSync(tmpPath, blobPath);
        } catch (error) {
          try {
            if (existsSync(tmpPath)) {
              unlinkSync(tmpPath);
            }
          } catch {
            // Ignore temp cleanup errors.
          }
          throw error;
        }
      });
      yield* fromSql(
        "write captured image rows",
        sql.saveCapturedBlob({
          byteSize: a.bytes.byteLength,
          contentHash,
          kind: a.kind,
          mime: a.mime,
          nowMs: a.nowMs,
          remoteUrl: a.remoteUrl,
        })
      );
      return ref;
    }),
  };
};

export const CaptureStoreLive: Layer.Layer<
  CaptureStore,
  never,
  Config | SqlClient
> = Layer.effect(
  CaptureStore,
  Effect.gen(function* CaptureStoreLive() {
    const config = yield* Config;
    const sql = yield* SqlClient;
    return CaptureStore.of(
      makeCaptureStore({ capturesDir: config.paths.capturesDir, sql })
    );
  })
);
