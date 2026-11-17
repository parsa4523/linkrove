/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// Content-addressed capture store: validated image bytes live as files under
// <capturesDir>/b/<hash[0:2]>/<hash>.<ext>, and state lives in relay.db
// (image_blob / image_capture / page_cover). Bytes are written before rows
// (tmp -> rename, then upserts), so a row always claims existing bytes; rows
// whose file disappeared read as absent on next ask. The capture:// ref
// format and the blob path layout are pinned here. Serving never touches the
// database: blobResponse is a pure function of the ref + captures dir.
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

/** Which resolution leg won the page's cover. */
export type CoverSource = "opengraph" | "spotify" | "youtube";

/** capture://b/<64-hex-sha256>.<ext> — validated before any path join. */
export interface CaptureRef {
  readonly ext: "gif" | "ico" | "jpeg" | "png" | "webp";
  readonly hash: string;
}

const REF_PATTERN =
  /^capture:\/\/b\/(?<hash>[0-9a-f]{64})\.(?<ext>gif|ico|jpeg|png|webp)$/u;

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
  "image/webp": "webp",
  "image/x-icon": "ico",
};

const extForMime = (mime: string): CaptureRef["ext"] | null => {
  const entry = Object.entries(EXT_FOR_MIME).find(([key]) => key === mime);
  return entry?.[1] ?? null;
};

/** Mints a ref from a hash + mime; null on unknown mime or malformed hash. */
export const captureRefFor = (
  contentHash: string,
  mime: string
): string | null => {
  const ext = extForMime(mime);
  const hashOk = /^[0-9a-f]{64}$/u.test(contentHash);
  return ext !== null && hashOk ? `capture://b/${contentHash}.${ext}` : null;
};

/** Content-Type for a parsed ref (pure; used by the protocol handler). */
const MIME_FOR_EXT: Record<CaptureRef["ext"], string> = {
  gif: "image/gif",
  ico: "image/x-icon",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export const mimeForRef = (ref: CaptureRef): string => MIME_FOR_EXT[ref.ext];

/** Blob file path: <capturesDir>/b/<hash[0:2]>/<hash>.<ext>. */
export const blobPathFor = (ref: CaptureRef, capturesDir: string): string =>
  path.join(capturesDir, "b", ref.hash.slice(0, 2), `${ref.hash}.${ref.ext}`);

/**
 * Serves one ref as an HTTP Response (the capture:// protocol handler).
 * Pure function of ref + captures dir: parse, join path, read bytes — no
 * database read, no network. 404 on malformed refs and missing files.
 */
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
  return new Response(bytes, {
    headers: { "content-type": mimeForRef(parsed) },
  });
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

/** Row-with-reconciliation lookup for one remote URL. */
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

/** A page_cover hit, blob-verified (offline-safe ref for the renderer). */
export interface PageCoverHit {
  readonly pageUrl: string;
  readonly ref: string;
  readonly source: CoverSource;
}

export interface CaptureStoreService {
  /** Typed negative-cache row; `rejected-url` is unrepresentable here. */
  readonly fail: (
    args: FailCaptureArgs
  ) => Effect.Effect<void, CaptureStoreError>;
  /** Row-with-reconciliation: rows whose blob file vanished read as absent. */
  readonly get: (
    remoteUrl: string
  ) => Effect.Effect<CaptureLookup | null, CaptureStoreError>;
  readonly getPageCover: (
    pageUrl: string
  ) => Effect.Effect<PageCoverHit | null, CaptureStoreError>;
  readonly putPageCover: (
    args: PutPageCoverArgs
  ) => Effect.Effect<void, CaptureStoreError>;
  /** Hashes, writes bytes (tmp -> rename), then upserts blob + capture rows. */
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

/** Narrow a stored source string back to the union (our own writes). */
const narrowCoverSource = (raw: string): CoverSource =>
  raw === "spotify" || raw === "youtube" ? raw : "opengraph";

export const makeCaptureStore = (args: {
  readonly capturesDir: string;
  readonly sql: SqlClientService;
}): CaptureStoreService => {
  const { capturesDir, sql } = args;

  /** Ref for a hash+mime iff the blob file exists (null otherwise). */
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
