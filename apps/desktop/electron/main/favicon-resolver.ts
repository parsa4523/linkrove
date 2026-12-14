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
import { isBlockedHostnameSync, isWebUrl } from "./safe-fetch";

export const FAVICON_QUALITY_TIER = 1;
const MIN_CRISP_ICON_PX = 32;
const FALLBACK_ICO_WIDTH = 16;
const MAX_HOSTNAME_LENGTH = 253;

// Strict DNS hostname validation: labels of [a-z0-9-], no slashes/ports/queries/paths.
const VALID_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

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

const normalizeValidHost = (raw: string): string | null => {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^www\./u, "");
  if (
    host === "" ||
    host.length > MAX_HOSTNAME_LENGTH ||
    !VALID_HOSTNAME_RE.test(host) ||
    isBlockedHostnameSync(host)
  ) {
    return null;
  }
  return host;
};

const originsFor = (
  host: string,
  pageUrl: string | null | undefined
): string[] => {
  const origins: string[] = [];
  if (typeof pageUrl === "string" && isWebUrl(pageUrl)) {
    try {
      const parsed = new URL(pageUrl);
      if (!isBlockedHostnameSync(parsed.hostname)) {
        origins.push(parsed.origin);
      }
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

const isIcoAsset = (ref: string, remoteUrl: string): boolean => {
  if (ref.endsWith(".ico")) {
    return true;
  }
  const pathname = remoteUrl.toLowerCase().split(/[?#]/u)[0] ?? "";
  return pathname.endsWith(".ico");
};

const isCrispIcon = (captured: CaptureResult, remoteUrl: string): boolean => {
  if (captured.ref.endsWith(".svg")) {
    return true;
  }
  if (captured.width !== null) {
    return captured.width >= MIN_CRISP_ICON_PX;
  }
  // A cached .ico hit carries null dims (often 16x16); keep searching for a
  // higher-tier crisp raster or vector icon rather than short-circuiting.
  return !isIcoAsset(captured.ref, remoteUrl);
};

const widthScore = (captured: CaptureResult, remoteUrl: string): number => {
  if (captured.ref.endsWith(".svg")) {
    return Number.MAX_SAFE_INTEGER;
  }
  if (captured.width !== null) {
    return captured.width;
  }
  return isIcoAsset(captured.ref, remoteUrl)
    ? FALLBACK_ICO_WIDTH
    : MIN_CRISP_ICON_PX;
};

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
      if (isCrispIcon(captured, remoteUrl)) {
        // oxlint-disable-next-line no-await-in-loop
        await pinSiteFavicon(host, remoteUrl, captured.ref);
        return captured.ref;
      }
      if (
        bestLowRes === null ||
        widthScore(captured, remoteUrl) >
          widthScore(bestLowRes.captured, bestLowRes.remoteUrl)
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
      const host = normalizeValidHost(input.host);
      if (host === null) {
        return Promise.resolve(null);
      }
      const pending = inFlight.get(host);
      if (pending !== undefined) {
        return pending;
      }
      const promise = (async (): Promise<string | null> => {
        try {
          return await resolveHost(host, input);
        } catch (error) {
          log(`resolveFavicon failed (${String(error)})`);
          return null;
        } finally {
          inFlight.delete(host);
        }
      })();
      inFlight.set(host, promise);
      return promise;
    },
  };
};
