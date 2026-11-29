// Main-process pipeline: host / page URL → locally captured favicon ref.
// site_favicon first (offline relaunch), then candidate precedence:
// explicit/metadata logo → <origin>/favicon.ico → DuckDuckGo favicon CDN.
// Every win pins site_favicon so all cards for a host share one local ref.
import type { PageMetadata } from "@bookmark/extension-protocol";
import { parseCaptureRef } from "@bookmark/server-core/capture-store";
import type { CaptureStoreService } from "@bookmark/server-core/capture-store";
import type { Effect } from "effect";

import { faviconUrlFor } from "../../src/lib/site-detect";
import { ICON_BYTE_CAP } from "./capture-manager";
import type { CaptureManager } from "./capture-manager";
import { isWebUrl } from "./page-metadata";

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

const originFaviconUrlOf = (
  host: string,
  pageUrl: string | null | undefined
): string[] => {
  const urls: string[] = [];
  if (typeof pageUrl === "string" && isWebUrl(pageUrl)) {
    try {
      urls.push(`${new URL(pageUrl).origin}/favicon.ico`);
    } catch {
      // Ignore unparseable URL; fall through to host fallback.
    }
  }
  const hostFavicon = `https://${host}/favicon.ico`;
  if (!urls.includes(hostFavicon)) {
    urls.push(hostFavicon);
  }
  return urls;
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
    try {
      const cached = await run(store.getSiteFavicon(host));
      if (cached !== null) {
        return cached.ref;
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
    for (const originIcon of originFaviconUrlOf(host, input.pageUrl)) {
      pushCandidate(originIcon);
    }
    pushCandidate(faviconUrlFor(host));

    for (const remoteUrl of candidates) {
      // Candidate fallback is sequential — try the next source only on miss.
      // oxlint-disable-next-line no-await-in-loop
      const captured = await manager.capture({
        byteCap: ICON_BYTE_CAP,
        kind: "icon",
        remoteUrl,
      });
      if (captured !== null) {
        // oxlint-disable-next-line no-await-in-loop
        await pinSiteFavicon(host, remoteUrl, captured.ref);
        return captured.ref;
      }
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
