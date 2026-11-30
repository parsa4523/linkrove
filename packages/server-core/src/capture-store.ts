/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// Content-addressed capture store. The capture:// ref format and the blob
// path layout are pinned here; bytes are written before rows.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { Context, Effect, Layer, Schema } from "effect";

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

export const blobResponse = (ref: string, capturesDir: string): Response => {
  const parsed = parseCaptureRef(ref);
  if (parsed === null) {
    return new Response("not found", { status: 404 });
  }
  const blobPath = blobPathFor(parsed, capturesDir);
  if (!existsSync(blobPath)) {
    return new Response("not found", { status: 404 });
  }
  const bytes = readFileSync(blobPath);
  const headers: Record<string, string> = {
    "cache-control": "public, max-age=31536000, immutable",
    "content-type": mimeForRef(parsed),
    "x-content-type-options": "nosniff",
  };
  if (parsed.ext === "svg") {
    headers["content-security-policy"] =
      "default-src 'none'; style-src 'unsafe-inline'";
  }
  return new Response(bytes, { headers });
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
  Effect.sync(thunk).pipe(
    Effect.catchDefect(
      (defect) => new CaptureStoreError({ cause: defect, message })
    )
  );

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
    fail: (a) =>
      fromSql(
        "write capture failure row",
        sql.imageCaptureSetFailed(a.remoteUrl, a.kind, a.reason, a.nowMs)
      ),
    get: (remoteUrl) =>
      fromSql(
        "read capture row",
        Effect.gen(function* readCapture() {
          const row = yield* sql.imageCaptureGet(remoteUrl);
          if (row === null) {
            return null;
          }
          if (row.contentHash !== null && row.mime !== null) {
            const ref = refOnDisk(row.contentHash, row.mime);
            if (ref !== null) {
              return { _tag: "captured", ref };
            }
          }
          if (row.failedAt !== null && row.failedReason !== null) {
            return {
              _tag: "failed",
              failedAt: row.failedAt,
              reason: row.failedReason,
            };
          }
          return null;
        })
      ),
    getPageCover: (pageUrl) =>
      fromSql(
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
      ),
    getSiteFavicon: (host) =>
      fromSql(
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
      ),
    putPageCover: (a) =>
      fromSql(
        "write page cover row",
        sql.pageCoverSet(
          a.pageUrl,
          a.remoteUrl,
          a.contentHash,
          a.source,
          a.nowMs
        )
      ),
    putSiteFavicon: (a) =>
      fromSql(
        "write site favicon row",
        sql.siteFaviconSet(a.host, a.remoteUrl, a.contentHash, a.nowMs, a.tier)
      ),
    save: (a) =>
      Effect.gen(function* saveCapture() {
        const contentHash = createHash("sha256").update(a.bytes).digest("hex");
        const ref = captureRefFor(contentHash, a.mime);
        if (ref === null) {
          return yield* new CaptureStoreError({
            cause: "unknown mime or malformed hash",
            message: `unhashable capture payload for ${a.remoteUrl}`,
          });
        }
        const parsed = parseCaptureRef(ref);
        if (parsed === null) {
          return yield* new CaptureStoreError({
            cause: "minted ref failed validation",
            message: "capture ref mint/parse mismatch",
          });
        }
        const blobPath = blobPathFor(parsed, capturesDir);
        yield* attempt("write blob bytes", () => {
          mkdirSync(path.join(capturesDir, "b", contentHash.slice(0, 2)), {
            recursive: true,
          });
          const tmpPath = `${blobPath}.tmp-${crypto.randomUUID()}`;
          writeFileSync(tmpPath, a.bytes);
          renameSync(tmpPath, blobPath);
        });
        yield* fromSql(
          "write blob row",
          sql.imageBlobSet(contentHash, a.mime, a.bytes.byteLength, a.nowMs)
        );
        yield* fromSql(
          "write capture row",
          sql.imageCaptureSetCaptured(
            a.remoteUrl,
            a.kind,
            contentHash,
            a.mime,
            a.nowMs
          )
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
