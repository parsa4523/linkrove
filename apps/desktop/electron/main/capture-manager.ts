// Single owner of capture throttling and negative caching: store-first,
// failure-TTL-second, fetch-last; rejections are values end to end.
import type {
  CaptureKind,
  CaptureLookup,
  CaptureStoreService,
  StoreableFailReason,
} from "@linkrove/server-core/capture-store";
import { Effect } from "effect";
import type { Semaphore } from "effect";
import { imageSize } from "image-size";

import type { ImageFetchResult } from "./capture-fetch";
import { isWebUrl } from "./safe-fetch";

export const COVER_BYTE_CAP = 2 * 1024 * 1024;

export const ICON_BYTE_CAP = 1024 * 1024;

/** A pinned capture: the capture:// ref plus decoded pixel dims (null when
 * the bytes could not be decoded; the ratio then falls back at render). */
export interface CaptureResult {
  readonly height: number | null;
  readonly ref: string;
  readonly width: number | null;
}

const dimsOf = (
  bytes: Uint8Array
): {
  height: number | null;
  width: number | null;
} => {
  try {
    const size = imageSize(bytes);
    return { height: size.height, width: size.width };
  } catch {
    return { height: null, width: null };
  }
};

const DAY_MS = 24 * 60 * 60 * 1000;
const TRANSIENT_TTL_MS = DAY_MS;
const PERMANENT_TTL_MS = 7 * DAY_MS;

const ttlForReason = (reason: string): number =>
  reason === "timeout" || reason === "unreachable"
    ? TRANSIENT_TTL_MS
    : PERMANENT_TTL_MS;

/** True while a failure row still suppresses refetching (shared policy). */
export const isFailureFresh = (lookup: CaptureLookup, nowMs: number): boolean =>
  lookup._tag === "failed" &&
  nowMs - lookup.failedAt < ttlForReason(lookup.reason);

export interface CaptureRequest {
  readonly byteCap: number;
  readonly kind: CaptureKind;
  readonly remoteUrl: string;
}

export interface CaptureManager {
  readonly capture: (request: CaptureRequest) => Promise<CaptureResult | null>;
  readonly fail: (args: {
    readonly kind: CaptureKind;
    readonly reason: StoreableFailReason;
    readonly remoteUrl: string;
  }) => Promise<void>;
}

export interface CaptureManagerDeps {
  readonly fetchBytes: (
    remoteUrl: string,
    byteCap: number,
    signal?: AbortSignal
  ) => Promise<ImageFetchResult>;
  readonly getFailureKind?: (
    remoteUrl: string
  ) => Effect.Effect<string | null, unknown>;
  readonly log: (message: string) => void;
  readonly now: () => number;
  readonly run: <A>(effect: Effect.Effect<A, unknown>) => Promise<A>;
  readonly semaphore: Semaphore.Semaphore;
  readonly store: CaptureStoreService;
}

export const makeCaptureManager = (
  deps: CaptureManagerDeps
): CaptureManager => {
  const inFlight = new Map<string, Promise<CaptureResult | null>>();
  // Tracks URLs that failed oversized specifically at ICON_BYTE_CAP so an
  // icon oversized failure never poisons a higher-cap cover request.
  const iconOversized = new Set<string>();
  const { fetchBytes, getFailureKind, log, now, run, semaphore, store } = deps;

  const readStore = async (
    remoteUrl: string
  ): Promise<CaptureLookup | null> => {
    try {
      return await run(store.get(remoteUrl));
    } catch (error) {
      log(
        `capture store read failed; fetching without persistence (${String(error)})`
      );
      return null;
    }
  };

  const readFailureKind = async (remoteUrl: string): Promise<string | null> => {
    if (getFailureKind === undefined) {
      return null;
    }
    try {
      return await run(getFailureKind(remoteUrl));
    } catch {
      return null;
    }
  };

  const writeFailure = async (
    kind: CaptureKind,
    reason: StoreableFailReason,
    remoteUrl: string
  ): Promise<void> => {
    if (reason === "oversized") {
      if (kind === "icon") {
        iconOversized.add(remoteUrl);
      } else {
        iconOversized.delete(remoteUrl);
      }
    }
    try {
      await run(store.fail({ kind, nowMs: now(), reason, remoteUrl }));
    } catch (error) {
      log(`capture failure row write failed (${String(error)})`);
    }
  };

  const runFetch = (
    remoteUrl: string,
    byteCap: number
  ): Promise<ImageFetchResult> =>
    run(
      semaphore.withPermits(1)(
        Effect.tryPromise({
          catch: (error) => error,
          try: (signal) => fetchBytes(remoteUrl, byteCap, signal),
        })
      )
    );

  return {
    capture: (request) => {
      const { byteCap, kind, remoteUrl } = request;
      if (!isWebUrl(remoteUrl)) {
        log(`rejected capture url (caller bug): ${remoteUrl}`);
        return Promise.resolve(null);
      }
      // Keyed by kind too: icon (1 MiB cap) and cover (2 MiB) requests for
      // one URL must not share a promise — the lower cap would deny the other.
      const key = `${kind}:${remoteUrl}`;
      const pending = inFlight.get(key);
      if (pending !== undefined) {
        return pending;
      }
      const promise = (async (): Promise<CaptureResult | null> => {
        try {
          const lookup = await readStore(remoteUrl);
          if (lookup?._tag === "captured") {
            // A store hit has no dims on hand; decoding again would defeat
            // the cache, so the ratio falls back at render for hits.
            return { height: null, ref: lookup.ref, width: null };
          }
          if (lookup?._tag === "failed" && isFailureFresh(lookup, now())) {
            const skipIconOversizedForCover =
              kind === "cover" &&
              lookup.reason === "oversized" &&
              (iconOversized.has(remoteUrl) ||
                (await readFailureKind(remoteUrl)) === "icon");
            if (!skipIconOversizedForCover) {
              return null;
            }
          }
          const result = await runFetch(remoteUrl, byteCap);
          if (result._tag === "ok") {
            iconOversized.delete(remoteUrl);
            const ref = await run(
              store.save({
                bytes: result.bytes,
                kind,
                mime: result.mime,
                nowMs: now(),
                remoteUrl,
              })
            );
            return { ...dimsOf(result.bytes), ref };
          }
          if (
            result._tag === "not-image" ||
            result._tag === "oversized" ||
            result._tag === "timeout" ||
            result._tag === "unreachable"
          ) {
            await writeFailure(kind, result._tag, remoteUrl);
          }
          return null;
        } catch (error) {
          log(`capture failed without a typed reason (${String(error)})`);
          return null;
        } finally {
          inFlight.delete(key);
        }
      })();
      inFlight.set(key, promise);
      return promise;
    },

    fail: (args) => writeFailure(args.kind, args.reason, args.remoteUrl),
  };
};
