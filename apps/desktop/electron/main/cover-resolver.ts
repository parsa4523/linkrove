// Main-process pipeline: page URL → locally captured cover ref. page_cover
// first (offline relaunch), then coverOf precedence; every win pins page_cover.
import type { PageMetadata } from "@bookmark/extension-protocol";
import { parseCaptureRef } from "@bookmark/server-core/capture-store";
import type {
  CaptureLookup,
  CaptureStoreService,
  CoverSource,
  PageCoverHit,
} from "@bookmark/server-core/capture-store";
import type { Effect } from "effect";

import { detectSite } from "../../src/lib/site-detect";
import { fetchOembedThumbnail } from "./capture-fetch";
import { COVER_BYTE_CAP, isFailureFresh } from "./capture-manager";
import type { CaptureManager } from "./capture-manager";
import { githubRepoOf, twitterStatusIdOf } from "./rich-metadata";
import { isWebUrl } from "./safe-fetch";
import type { ScreenshotResult } from "./screenshot";

export interface ResolvedCover {
  readonly height: number | null;
  readonly ref: string;
  readonly source: CoverSource;
  readonly width: number | null;
}

export interface CoverResolver {
  readonly resolveCover: (pageUrl: string) => Promise<ResolvedCover | null>;
}

type CoverCandidate =
  | { readonly _tag: "metadata" }
  | {
      readonly _tag: "oembed";
      readonly oembedUrl: string;
    }
  | {
      readonly _tag: "screenshot";
    }
  | {
      readonly _tag: "url";
      readonly remoteUrl: string;
      readonly source: CoverSource;
    };

export interface CoverResolverDeps {
  readonly log: (message: string) => void;
  readonly manager: CaptureManager;
  readonly metadata: (pageUrl: string) => Promise<PageMetadata | null>;
  readonly now: () => number;
  readonly run: <A>(effect: Effect.Effect<A, unknown>) => Promise<A>;
  readonly screenshot: (pageUrl: string) => Promise<ScreenshotResult>;
  readonly store: CaptureStoreService;
}

const candidatesFor = (pageUrl: string): CoverCandidate[] => {
  const site = detectSite(pageUrl);
  const candidates: CoverCandidate[] = [];
  if (site.variant === "youtube" && site.thumbnailUrl !== null) {
    candidates.push({
      _tag: "url",
      remoteUrl: site.thumbnailUrl,
      source: "youtube",
    });
  }
  if (site.variant === "music" && site.oembedUrl !== null) {
    candidates.push({ _tag: "oembed", oembedUrl: site.oembedUrl });
  }
  candidates.push({ _tag: "metadata" });
  // Tweets and GitHub repos render bespoke cards from rich metadata; avoid
  // falling back to login-wall or generic full-page screenshots for them.
  if (twitterStatusIdOf(pageUrl) === null && githubRepoOf(pageUrl) === null) {
    candidates.push({ _tag: "screenshot" });
  }
  return candidates;
};

export const makeCoverResolver = (deps: CoverResolverDeps): CoverResolver => {
  const { log, manager, metadata, now, run, screenshot, store } = deps;
  const inFlight = new Map<string, Promise<ResolvedCover | null>>();

  const safeGetPageCover = async (
    pageUrl: string
  ): Promise<PageCoverHit | null> => {
    try {
      return await run(store.getPageCover(pageUrl));
    } catch (error) {
      log(`page_cover read failed (${String(error)})`);
      return null;
    }
  };

  const safeGetCapture = async (
    remoteUrl: string
  ): Promise<CaptureLookup | null> => {
    try {
      return await run(store.get(remoteUrl));
    } catch (error) {
      log(`capture read failed (${String(error)})`);
      return null;
    }
  };

  const safePinPageCover = async (args: {
    readonly contentHash: string;
    readonly pageUrl: string;
    readonly remoteUrl: string;
    readonly source: CoverSource;
  }): Promise<void> => {
    try {
      await run(
        store.putPageCover({
          contentHash: args.contentHash,
          nowMs: now(),
          pageUrl: args.pageUrl,
          remoteUrl: args.remoteUrl,
          source: args.source,
        })
      );
    } catch (error) {
      // The capture itself won; the offline-path row can retry next ask.
      log(`page_cover write failed (${String(error)})`);
    }
  };

  const captureAndPin = async (
    pageUrl: string,
    remoteUrl: string,
    source: CoverSource
  ): Promise<ResolvedCover | null> => {
    const captured = await manager.capture({
      byteCap: COVER_BYTE_CAP,
      kind: "cover",
      remoteUrl,
    });
    if (captured === null) {
      return null;
    }
    const { height, ref, width } = captured;
    const parsed = parseCaptureRef(ref);
    if (parsed === null) {
      return null;
    }
    await safePinPageCover({
      contentHash: parsed.hash,
      pageUrl,
      remoteUrl,
      source,
    });
    return { height, ref, source, width };
  };

  // Screenshot leg: store-first by page URL (a prior shot is already on
  // disk), typed misses record a failure row, wins reuse the shared pin tail.
  const tryScreenshot = async (
    pageUrl: string
  ): Promise<ResolvedCover | null> => {
    const lookup = await safeGetCapture(pageUrl);
    if (lookup?._tag === "captured") {
      const parsed = parseCaptureRef(lookup.ref);
      return parsed === null
        ? null
        : { height: null, ref: lookup.ref, source: "screenshot", width: null };
    }
    if (lookup !== null && isFailureFresh(lookup, now())) {
      return null;
    }
    const result = await screenshot(pageUrl);
    if (result._tag === "ok") {
      let ref: string;
      try {
        ref = await run(
          store.save({
            bytes: result.bytes,
            kind: "cover",
            mime: result.mime,
            nowMs: now(),
            remoteUrl: pageUrl,
          })
        );
      } catch (error) {
        log(`screenshot save failed (${String(error)})`);
        return null;
      }
      const parsed = parseCaptureRef(ref);
      if (parsed === null) {
        return null;
      }
      await safePinPageCover({
        contentHash: parsed.hash,
        pageUrl,
        remoteUrl: pageUrl,
        source: "screenshot",
      });
      return {
        height: result.height,
        ref,
        source: "screenshot",
        width: result.width,
      };
    }
    await manager.fail({
      kind: "cover",
      reason: result._tag,
      remoteUrl: pageUrl,
    });
    return null;
  };

  const tryCandidate = async (
    pageUrl: string,
    candidate: CoverCandidate
  ): Promise<ResolvedCover | null> => {
    if (candidate._tag === "url") {
      return captureAndPin(pageUrl, candidate.remoteUrl, candidate.source);
    }
    if (candidate._tag === "oembed") {
      const lookup = await safeGetCapture(candidate.oembedUrl);
      if (lookup !== null && isFailureFresh(lookup, now())) {
        return null;
      }
      const thumbnail = await fetchOembedThumbnail(candidate.oembedUrl);
      if (thumbnail === null) {
        await manager.fail({
          kind: "cover",
          reason: "no-source",
          remoteUrl: candidate.oembedUrl,
        });
        return null;
      }
      return captureAndPin(pageUrl, thumbnail, "spotify");
    }
    if (candidate._tag === "screenshot") {
      return tryScreenshot(pageUrl);
    }
    const meta = await metadata(pageUrl);
    const image = meta?.image ?? null;
    if (image === null) {
      return null;
    }
    return captureAndPin(pageUrl, image, "opengraph");
  };

  const resolveOnce = async (
    pageUrl: string
  ): Promise<ResolvedCover | null> => {
    const cached = await safeGetPageCover(pageUrl);
    if (cached !== null) {
      // The capture cache stores no dims by design; the renderer node
      // already carries dims from the first resolve.
      return {
        height: null,
        ref: cached.ref,
        source: cached.source,
        width: null,
      };
    }
    for (const candidate of candidatesFor(pageUrl)) {
      // Fallback legs are inherently sequential — each runs only if the
      // previous one missed.
      // oxlint-disable-next-line no-await-in-loop
      const won = await tryCandidate(pageUrl, candidate);
      if (won !== null) {
        return won;
      }
    }
    return null;
  };

  return {
    resolveCover: (pageUrl) => {
      if (!isWebUrl(pageUrl)) {
        return Promise.resolve(null);
      }
      const pending = inFlight.get(pageUrl);
      if (pending !== undefined) {
        return pending;
      }
      const promise = (async (): Promise<ResolvedCover | null> => {
        try {
          return await resolveOnce(pageUrl);
        } catch (error) {
          log(`resolveCover failed (${String(error)})`);
          return null;
        } finally {
          inFlight.delete(pageUrl);
        }
      })();
      inFlight.set(pageUrl, promise);
      return promise;
    },
  };
};
