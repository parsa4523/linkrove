// Main-process pipeline: host / page URL → locally captured favicon ref.
// site_favicon first (offline relaunch), then candidate precedence:
// explicit/metadata logo → <origin>/apple-touch-icon.png → /favicon.svg →
// /favicon.png → /favicon.ico → DuckDuckGo favicon CDN.
// Tiny (< 32px) raster hits keep searching for crisp/vector icons first.
import type { PageMetadata } from "@bookmark/extension-protocol";
import { parseCaptureRef } from "@bookmark/server-core/capture-store";
import type { CaptureStoreService } from "@bookmark/server-core/capture-store";
import type { Effect } from "effect";

import { faviconUrlFor } from "../../src/lib/site-detect";
import { ICON_BYTE_CAP } from "./capture-manager";
import type { CaptureManager, CaptureResult } from "./capture-manager";
import { isWebUrl } from "./page-metadata";

export const FAVICON_QUALITY_TIER = 1;
const MIN_CRISP_ICON_PX = 32;

export interface ResolveFaviconInput {
  readonly host: string;
  readonly logoUrl?: string | null;
  readonly pageUrl?: string | null;
}

export interface FaviconResolver {
  readonly resolveFavicon: (
    input: ResolveFaviconInput
  ) => Promise<string | null>;
}

export interface FaviconResolverDeps {
  readonly log: (message: string) => void;
  readonly manager: CaptureManager;
  readonly metadata: (pageUrl: string) => Promise<PageMetadata | null>;
  readonly now: () => number;
  readonly run: <A>(effect: Effect.Effect<A, unknown>) => Promise<A>;
  readonly store: CaptureStoreService;
}

const normalizeHost = (raw: string): string =>
  raw
    .trim()
    .toLowerCase()
    .replace(/^www\./u, "");

const originsFor = (
  host: string,
  pageUrl: string | null | undefined
): string[] => {
  const origins: string[] = [];
  if (typeof pageUrl === "string" && isWebUrl(pageUrl)) {
    try {
      origins.push(new URL(pageUrl).origin);
    } catch {
      // Ignore unparseable URL; fall through to host origin.
    }
  }
  const hostOrigin = `https://${host}`;
  if (!origins.includes(hostOrigin)) {
    origins.push(hostOrigin);
  }
  return origins;
};

const isCrispIcon = (captured: CaptureResult): boolean =>
  captured.ref.endsWith(".svg") ||
  captured.width === null ||
  captured.width >= MIN_CRISP_ICON_PX;

const widthScore = (captured: CaptureResult): number =>
  captured.ref.endsWith(".svg")
    ? Number.MAX_SAFE_INTEGER
    : (captured.width ?? MIN_CRISP_ICON_PX);

export const makeFaviconResolver = (
  deps: FaviconResolverDeps
): FaviconResolver => {
  const { log, manager, metadata, now, run, store } = deps;
  const inFlight = new Map<string, Promise<string | null>>();

  const pinSiteFavicon = async (
    host: string,
    remoteUrl: string,
    ref: string
  ): Promise<void> => {
    const parsed = parseCaptureRef(ref);
    if (parsed === null) {
      return;
    }
    try {
      await run(
        store.putSiteFavicon({
          contentHash: parsed.hash,
          host,
          nowMs: now(),
          remoteUrl,
          tier: FAVICON_QUALITY_TIER,
        })
      );
    } catch (error) {
      // The capture itself won; the offline-path row can retry next ask.
      log(`site_favicon write failed (${String(error)})`);
    }
  };

  const resolveHost = async (
    host: string,
    input: ResolveFaviconInput
  ): Promise<string | null> => {
    let staleHit: { readonly ref: string; readonly remoteUrl: string } | null =
      null;
    try {
      const cached = await run(store.getSiteFavicon(host));
      if (cached !== null) {
        if (cached.tier >= FAVICON_QUALITY_TIER) {
          return cached.ref;
        }
        staleHit = { ref: cached.ref, remoteUrl: cached.remoteUrl };
      }
    } catch (error) {
      log(`site_favicon read failed (${String(error)})`);
    }

    const candidates: string[] = [];
    const pushCandidate = (url: string | null | undefined): void => {
      if (
        typeof url === "string" &&
        isWebUrl(url) &&
        !candidates.includes(url)
      ) {
        candidates.push(url);
      }
    };

    pushCandidate(input.logoUrl);
    if (
      (input.logoUrl === null || input.logoUrl === undefined) &&
      typeof input.pageUrl === "string" &&
      isWebUrl(input.pageUrl)
    ) {
      const meta = await metadata(input.pageUrl);
      pushCandidate(meta?.logo);
    }
    const origins = originsFor(host, input.pageUrl);
    for (const origin of origins) {
      pushCandidate(`${origin}/apple-touch-icon.png`);
      pushCandidate(`${origin}/favicon.svg`);
      pushCandidate(`${origin}/favicon.png`);
    }
    for (const origin of origins) {
      pushCandidate(`${origin}/favicon.ico`);
    }
    pushCandidate(faviconUrlFor(host));

    let bestLowRes: {
      readonly captured: CaptureResult;
      readonly remoteUrl: string;
    } | null = null;

    for (const remoteUrl of candidates) {
      // Candidate fallback is sequential — try the next source only on miss
      // or when an early raster hit is smaller than 32px.
      // oxlint-disable-next-line no-await-in-loop
      const captured = await manager.capture({
        byteCap: ICON_BYTE_CAP,
        kind: "icon",
        remoteUrl,
      });
      if (captured === null) {
        continue;
      }
      if (isCrispIcon(captured)) {
        // oxlint-disable-next-line no-await-in-loop
        await pinSiteFavicon(host, remoteUrl, captured.ref);
        return captured.ref;
      }
      if (
        bestLowRes === null ||
        widthScore(captured) > widthScore(bestLowRes.captured)
      ) {
        bestLowRes = { captured, remoteUrl };
      }
    }

    if (bestLowRes !== null) {
      await pinSiteFavicon(host, bestLowRes.remoteUrl, bestLowRes.captured.ref);
      return bestLowRes.captured.ref;
    }
    if (staleHit !== null) {
      await pinSiteFavicon(host, staleHit.remoteUrl, staleHit.ref);
      return staleHit.ref;
    }
    return null;
  };

  return {
    resolveFavicon: (input) => {
      const host = normalizeHost(input.host);
      if (host === "") {
        return Promise.resolve(null);
      }
      const pending = inFlight.get(host);
      if (pending !== undefined) {
        return pending;
      }
      const promise = (async (): Promise<string | null> => {
        try {
          return await resolveHost(host, input);
        } finally {
          inFlight.delete(host);
        }
      })();
      inFlight.set(host, promise);
      return promise;
    },
  };
};
