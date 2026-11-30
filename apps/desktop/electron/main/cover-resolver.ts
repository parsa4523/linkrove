// Main-process pipeline: page URL → locally captured cover ref. page_cover
// first (offline relaunch), then coverOf precedence; every win pins page_cover.
import { EMPTY_PAGE_METADATA } from "@bookmark/extension-protocol";
import type { PageMetadata } from "@bookmark/extension-protocol";
import { parseCaptureRef } from "@bookmark/server-core/capture-store";
import type {
  CoverSource,
  CaptureStoreService,
} from "@bookmark/server-core/capture-store";
import type { AppServices } from "@bookmark/server-core/layers";
import type { SqlClientService } from "@bookmark/server-core/sql";
import { Effect } from "effect";
import type { ManagedRuntime } from "effect";

import { detectSite } from "../../src/lib/site-detect";
import { fetchOembedThumbnail } from "./capture-fetch";
import { COVER_BYTE_CAP, isFailureFresh } from "./capture-manager";
import type { CaptureManager } from "./capture-manager";
import { extractPageMetadata, fetchPageHtml, isWebUrl } from "./page-metadata";
import {
  enrichPageMetadata,
  githubRepoOf,
  isGenericMusicTitle,
  twitterStatusIdOf,
} from "./rich-metadata";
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

const needsRichUpgrade = (
  pageUrl: string,
  cachedTitle?: string | null
): boolean => {
  if (twitterStatusIdOf(pageUrl) !== null || githubRepoOf(pageUrl) !== null) {
    return true;
  }
  const { variant } = detectSite(pageUrl);
  if (variant === "music" && isGenericMusicTitle(cachedTitle)) {
    return true;
  }
  return variant === "youtube" || variant === "music";
};

/** The fetchPageMetadata IPC handler body, extracted (lifecycle delegates to it). */
export const metadataForUrl = (
  runtime: ManagedRuntime.ManagedRuntime<AppServices, never>,
  sql: SqlClientService
): ((pageUrl: string) => Promise<PageMetadata | null>) => {
  const inFlight = new Map<string, Promise<PageMetadata | null>>();

  const loadMetadata = async (
    pageUrl: string
  ): Promise<PageMetadata | null> => {
    const nowMs = Date.now();
    try {
      const cached = await runtime.runPromise(
        sql.pageMetadataGet(pageUrl, nowMs)
      );
      const upgradeGenericMusic =
        detectSite(pageUrl).variant === "music" &&
        isGenericMusicTitle(cached?.title);
      if (
        cached !== null &&
        !upgradeGenericMusic &&
        (cached.rich !== undefined || !needsRichUpgrade(pageUrl, cached.title))
      ) {
        return {
          description: cached.description,
          image: cached.image,
          logo: cached.logo,
          ...(cached.rich === undefined ? {} : { rich: cached.rich }),
          title: cached.title,
        };
      }
      const html = await fetchPageHtml(pageUrl);
      const cachedBase: PageMetadata =
        cached === null
          ? EMPTY_PAGE_METADATA
          : {
              description: cached.description,
              image: cached.image,
              logo: cached.logo,
              title: cached.title,
            };
      const base =
        html === null ? cachedBase : await extractPageMetadata(pageUrl, html);
      const metadata = await enrichPageMetadata({ base, html, pageUrl });
      await runtime.runPromise(sql.pageMetadataSet(pageUrl, metadata, nowMs));
      return metadata;
    } catch (error) {
      // Cache errors must not reject the IPC promise — fetch wins over
      // persistence; the next call retries the write.
      void runtime.runPromise(
        Effect.logWarning(
          "page metadata cache failed; fetching without persistence",
          {
            cause: String(error),
          }
        )
      );
      const html = await fetchPageHtml(pageUrl);
      const base =
        html === null
          ? EMPTY_PAGE_METADATA
          : await extractPageMetadata(pageUrl, html);
      return enrichPageMetadata({ base, html, pageUrl });
    }
  };

  return (pageUrl) => {
    const pending = inFlight.get(pageUrl);
    if (pending !== undefined) {
      return pending;
    }
    const promise = (async (): Promise<PageMetadata | null> => {
      try {
        return await loadMetadata(pageUrl);
      } finally {
        inFlight.delete(pageUrl);
      }
    })();
    inFlight.set(pageUrl, promise);
    return promise;
  };
};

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
    try {
      await run(
        store.putPageCover({
          contentHash: parsed.hash,
          nowMs: now(),
          pageUrl,
          remoteUrl,
          source,
        })
      );
    } catch (error) {
      // The capture itself won; the offline-path row can retry next ask.
      log(`page_cover write failed (${String(error)})`);
    }
    return { height, ref, source, width };
  };

  // Screenshot leg: store-first by page URL (a prior shot is already on
  // disk), typed misses record a failure row, wins reuse the shared pin tail.
  const tryScreenshot = async (
    pageUrl: string
  ): Promise<ResolvedCover | null> => {
    const lookup = await run(store.get(pageUrl));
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
      const ref = await run(
        store.save({
          bytes: result.bytes,
          kind: "cover",
          mime: result.mime,
          nowMs: now(),
          remoteUrl: pageUrl,
        })
      );
      const parsed = parseCaptureRef(ref);
      if (parsed === null) {
        return null;
      }
      try {
        await run(
          store.putPageCover({
            contentHash: parsed.hash,
            nowMs: now(),
            pageUrl,
            remoteUrl: pageUrl,
            source: "screenshot",
          })
        );
      } catch (error) {
        // The shot is saved; the offline-path row can retry next ask.
        log(`page_cover write failed (${String(error)})`);
      }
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
      const lookup = await run(store.get(candidate.oembedUrl));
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

  return {
    resolveCover: async (pageUrl) => {
      if (!isWebUrl(pageUrl)) {
        return null;
      }
      const cached = await run(store.getPageCover(pageUrl));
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
    },
  };
};
