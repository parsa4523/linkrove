// Page-metadata extraction for bookmark URLs (main process — renderer
// fetches are CORS-bound): a metascraper rules bundle parses the fetched
// HTML (Open Graph, Twitter Cards, JSON-LD, markup icons). Our own SSRF-safe
// fetch stays the bot-unblocking layer (spoofed Chrome UA + 512 KiB byte cap);
// metascraper only parses. The Google favicon API fallback is disabled
// (privacy: bookmarked domains must not leak to google.com).
import { setTimeout as setTimeoutPromise } from "node:timers/promises";

import { EMPTY_PAGE_METADATA } from "@bookmark/extension-protocol";
import type { PageMetadata } from "@bookmark/extension-protocol";
import type {
  PageMetadataRow,
  SqlClientService,
} from "@bookmark/server-core/sql";
import { Effect } from "effect";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperLogoFavicon from "metascraper-logo-favicon";
import metascraperTitle from "metascraper-title";

import { detectSite } from "../../src/lib/site-detect";
import {
  emptyRich,
  enrichPageMetadata,
  githubRepoOf,
  hasAnyRichValue,
  isGenericMusicTitle,
  twitterStatusIdOf,
} from "./rich-metadata";
import {
  isWebUrl as isSafeWebUrl,
  safeFetchBytes,
  safeFetchText,
} from "./safe-fetch";

// Some sites serve bots minimal HTML; a browser UA gets full metadata.
export const PAGE_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const PAGE_FETCH_TIMEOUT_MS = 5000;
const PAGE_HTML_CAP_BYTES = 512 * 1024;

/** Whether the URL is a fetchable web page (valid http/https with hostname). */
export const isWebUrl = (url: string): boolean => isSafeWebUrl(url);

/** Fetches a page's HTML: SSRF-safe, spoofed UA, 5s abort, 512 KiB byte cap. */
export const fetchPageHtml = (pageUrl: string): Promise<string | null> =>
  safeFetchText(pageUrl, {
    byteCap: PAGE_HTML_CAP_BYTES,
    headers: { "User-Agent": PAGE_USER_AGENT },
    timeoutMs: PAGE_FETCH_TIMEOUT_MS,
    truncateAtCap: true,
  });

const textOrNull = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

/** Resolves a possibly-relative URL against the page and validates it. */
const resolveUrlOrNull = (
  pageUrl: string,
  raw: string | undefined
): string | null => {
  const value = textOrNull(raw);
  if (value === null) {
    return null;
  }
  try {
    const resolved = new URL(value, pageUrl);
    return isWebUrl(resolved.toString()) ? resolved.toString() : null;
  } catch {
    return null;
  }
};

/** metascraper-logo-favicon options (the factory's escape hatches for tests). */
export type LogoFaviconOptions = Parameters<typeof metascraperLogoFavicon>[0];

const FAVICON_PROBE_TIMEOUT_MS = 4000;
const FAVICON_PROBE_BUDGET_MS = 6000;
const FAVICON_PROBE_CONCURRENCY = 3;
const FAVICON_PROBE_MAX_CANDIDATES = 12;
const FAVICON_PROBE_SNIFF_BYTES = 64;
const FAVICON_PROBE_ACCEPT =
  "image/x-icon,image/vnd.microsoft.icon,image/png,image/svg+xml,image/webp,image/gif,image/jpeg,image/*;q=0.8";

const isHtmlContentType = (contentType: string): boolean =>
  contentType.includes("text/html") ||
  contentType.includes("application/xhtml+xml") ||
  contentType.includes("text/plain");

const bytesLookLikeHtml = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength === 0) {
    return true;
  }
  const prefix = new TextDecoder()
    .decode(bytes.subarray(0, FAVICON_PROBE_SNIFF_BYTES))
    .trimStart()
    .toLowerCase();
  return prefix.startsWith("<!doctype") || prefix.startsWith("<html");
};

/**
 * Validates a favicon candidate over our SSRF-safe fetcher so system
 * proxies/VPNs and the spoofed Chrome UA apply, rejecting HTML soft-404s,
 * private IPs, and empty bodies.
 */
const electronResolveFaviconUrl = (async (
  faviconUrl: string,
  contentTypes?: readonly [string, readonly string[]]
) => {
  if (!isWebUrl(faviconUrl)) {
    return;
  }
  const result = await safeFetchBytes(faviconUrl, {
    byteCap: FAVICON_PROBE_SNIFF_BYTES,
    headers: {
      Accept: FAVICON_PROBE_ACCEPT,
      "User-Agent": PAGE_USER_AGENT,
    },
    timeoutMs: FAVICON_PROBE_TIMEOUT_MS,
    truncateAtCap: true,
  });
  if (result._tag !== "ok") {
    return;
  }
  const { bytes, contentType, finalUrl } = result;
  if (isHtmlContentType(contentType)) {
    return;
  }
  if (
    contentTypes !== undefined &&
    contentType !== "" &&
    !contentType.startsWith("image/") &&
    !contentType.includes("octet-stream") &&
    !contentTypes[1].some((allowed) => contentType.includes(allowed))
  ) {
    return;
  }
  if (bytesLookLikeHtml(bytes)) {
    return;
  }
  return { url: finalUrl };
}) as unknown as NonNullable<LogoFaviconOptions>["resolveFaviconUrl"];

export type PageMetadataExtractor = (
  pageUrl: string,
  html: string
) => Promise<PageMetadata>;

interface FaviconCandidate {
  readonly rel?: string;
  readonly size: {
    readonly height: number;
    readonly priority: number;
    readonly square: boolean;
    readonly width: number;
  };
  readonly type?: string;
  readonly url: string;
}

type ResolveFaviconFn = (
  url: string,
  contentTypes: readonly [string, readonly string[]] | undefined,
  gotOpts: unknown
) => Promise<{ readonly url: string } | undefined>;

const SVG_ICON_SCORE = 600;
const DEFAULT_RASTER_WIDTH = 64;
const DEFAULT_ICO_WIDTH = 16;

const urlPathnameLower = (rawUrl: string): string => {
  try {
    return new URL(rawUrl).pathname.toLowerCase();
  } catch {
    return rawUrl.toLowerCase().split(/[?#]/u)[0] ?? "";
  }
};

const isSvgCandidate = (item: FaviconCandidate): boolean =>
  item.type?.toLowerCase().includes("svg") === true ||
  urlPathnameLower(item.url).endsWith(".svg");

const isMaskIcon = (item: FaviconCandidate): boolean =>
  (item.rel ?? "")
    .toLowerCase()
    .split(/\s+/u)
    .some((token) => token === "mask-icon");

const effectiveWidthOf = (item: FaviconCandidate, isIco: boolean): number => {
  if (item.size.width > 0) {
    return item.size.width;
  }
  return isIco ? DEFAULT_ICO_WIDTH : DEFAULT_RASTER_WIDTH;
};

const contentTypesForExt = (
  url: string
): readonly [string, readonly string[]] | undefined => {
  const pathname = urlPathnameLower(url);
  if (pathname.endsWith(".ico")) {
    return ["ico", ["image/vnd.microsoft.icon", "image/x-icon"]];
  }
  if (pathname.endsWith(".png")) {
    return ["png", ["image/png"]];
  }
  return undefined;
};

const highQualityScoreOf = (item: FaviconCandidate): number => {
  if (isSvgCandidate(item)) {
    return SVG_ICON_SCORE;
  }
  const pathname = urlPathnameLower(item.url);
  const lower = item.url.toLowerCase();
  const isIco =
    pathname.endsWith(".ico") ||
    item.type?.toLowerCase().includes("icon") === true;
  const effectiveWidth = effectiveWidthOf(item, isIco);
  if (lower.includes("apple") || lower.includes("android")) {
    return 5 * effectiveWidth;
  }
  if (pathname.endsWith(".png") || item.type?.toLowerCase() === "image/png") {
    return 5 * effectiveWidth;
  }
  if (pathname.endsWith(".webp") || item.type?.toLowerCase() === "image/webp") {
    return 4 * effectiveWidth;
  }
  if (isIco) {
    return 2 * effectiveWidth;
  }
  return 3 * effectiveWidth;
};

const raceBudget = async <T>(
  promise: Promise<T>,
  remainingMs: number
): Promise<T | undefined> => {
  if (remainingMs <= 0) {
    return undefined;
  }
  const controller = new AbortController();
  const waitBudget = async (): Promise<undefined> => {
    try {
      await setTimeoutPromise(remainingMs, undefined, {
        signal: controller.signal,
      });
    } catch {
      // Timer aborted once the race settled.
    }
    return undefined;
  };
  try {
    return await Promise.race([promise, waitBudget()]);
  } finally {
    controller.abort();
  }
};

const safeProbeCandidate = async (
  resolveFaviconUrl: ResolveFaviconFn,
  item: FaviconCandidate,
  gotOpts: unknown
): Promise<{ readonly url: string } | undefined> => {
  try {
    return await resolveFaviconUrl(
      item.url,
      contentTypesForExt(item.url),
      gotOpts
    );
  } catch {
    return undefined;
  }
};

const pickHighQualityFavicon = async (
  candidates: readonly FaviconCandidate[],
  options?: {
    readonly gotOpts?: unknown;
    readonly resolveFaviconUrl?: ResolveFaviconFn;
  }
): Promise<string | undefined> => {
  const resolveFaviconUrl = options?.resolveFaviconUrl;
  if (resolveFaviconUrl === undefined) {
    return undefined;
  }
  const usable = candidates.filter((item) => !isMaskIcon(item));
  const sorted = usable
    .toSorted((a, b) => {
      const scoreDiff = highQualityScoreOf(b) - highQualityScoreOf(a);
      if (scoreDiff !== 0) {
        return scoreDiff;
      }
      return Number(b.size.square) - Number(a.size.square);
    })
    .slice(0, FAVICON_PROBE_MAX_CANDIDATES);

  const deadline = Date.now() + FAVICON_PROBE_BUDGET_MS;
  for (
    let offset = 0;
    offset < sorted.length;
    offset += FAVICON_PROBE_CONCURRENCY
  ) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return undefined;
    }
    const batch = sorted.slice(offset, offset + FAVICON_PROBE_CONCURRENCY);
    const probes = Promise.all(
      batch.map((item) =>
        safeProbeCandidate(resolveFaviconUrl, item, options?.gotOpts)
      )
    );
    // Batched probing preserves descending quality priority under a bounded budget.
    // oxlint-disable-next-line no-await-in-loop
    const results = await raceBudget(probes, remainingMs);
    if (results === undefined) {
      return undefined;
    }
    const winner = results.find((entry) => entry !== undefined);
    if (winner !== undefined) {
      return winner.url;
    }
  }
  return undefined;
};

/**
 * Builds the extractor over a metascraper rules bundle. `logoOptions`
 * override the logo-favicon rule config (tests stub `resolveFaviconUrl` —
 * the default validates candidates with `safeFetchBytes`). Production always
 * runs with Google's favicon API disabled.
 */
export const createExtractPageMetadata = (
  logoOptions: LogoFaviconOptions = {}
): PageMetadataExtractor => {
  const metascraperInstance = metascraper([
    metascraperDescription(),
    metascraperImage(),
    metascraperLogoFavicon({
      google: false,
      pickFn:
        pickHighQualityFavicon as unknown as NonNullable<LogoFaviconOptions>["pickFn"],
      resolveFaviconUrl: electronResolveFaviconUrl,
      ...logoOptions,
    }),
    metascraperTitle(),
  ]);
  return async (pageUrl, html) => {
    try {
      const metadata = await metascraperInstance({ html, url: pageUrl });
      return {
        description: textOrNull(metadata.description),
        image: resolveUrlOrNull(pageUrl, metadata.image),
        logo: resolveUrlOrNull(pageUrl, metadata.logo),
        title: textOrNull(metadata.title),
      };
    } catch {
      // Malformed markup / URL edge cases must never reject the IPC promise.
      return EMPTY_PAGE_METADATA;
    }
  };
};

/** Production extractor: Google favicon API disabled (privacy). */
export const extractPageMetadata = createExtractPageMetadata();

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

export interface MetadataForUrlOptions {
  readonly enrich?: typeof enrichPageMetadata;
  readonly extract?: PageMetadataExtractor;
  readonly fetchHtml?: (pageUrl: string) => Promise<string | null>;
  readonly now?: () => number;
}

/**
 * Fetches, enriches, and caches page metadata in SQLite (7-day TTL).
 * Deduplicates concurrent calls per URL, persists an empty-rich marker when
 * rich enrichment ran with no result (avoiding permanent API hammer loops),
 * and returns computed metadata even when SQLite reads/writes fail.
 */
export const metadataForUrl = (
  runtime: {
    readonly runPromise: <A>(effect: Effect.Effect<A, unknown>) => Promise<A>;
  },
  sql: Pick<SqlClientService, "pageMetadataGet" | "pageMetadataSet">,
  options: MetadataForUrlOptions = {}
): ((pageUrl: string) => Promise<PageMetadata | null>) => {
  const {
    enrich = enrichPageMetadata,
    extract = extractPageMetadata,
    fetchHtml = fetchPageHtml,
    now = Date.now,
  } = options;
  const inFlight = new Map<string, Promise<PageMetadata | null>>();

  const logWarning = (message: string, cause: unknown): void => {
    void (async () => {
      try {
        await runtime.runPromise(
          Effect.logWarning(message, { cause: String(cause) })
        );
      } catch {
        // Runtime may already be disposed during shutdown.
      }
    })();
  };

  const loadMetadata = async (
    pageUrl: string
  ): Promise<PageMetadata | null> => {
    const nowMs = now();
    let cached: PageMetadataRow | null = null;
    try {
      cached = await runtime.runPromise(sql.pageMetadataGet(pageUrl, nowMs));
    } catch (error) {
      logWarning(
        "page metadata cache read failed; fetching without cache",
        error
      );
    }

    if (
      cached !== null &&
      (cached.rich !== undefined || !needsRichUpgrade(pageUrl, cached.title))
    ) {
      const hasRich =
        cached.rich !== undefined &&
        cached.rich !== null &&
        hasAnyRichValue(cached.rich);
      return {
        description: cached.description,
        image: cached.image,
        logo: cached.logo,
        ...(hasRich && cached.rich !== undefined && cached.rich !== null
          ? { rich: cached.rich }
          : {}),
        title: cached.title,
      };
    }

    const html = await fetchHtml(pageUrl);
    const cachedBase: PageMetadata =
      cached === null
        ? EMPTY_PAGE_METADATA
        : {
            description: cached.description,
            image: cached.image,
            logo: cached.logo,
            title: cached.title,
          };
    const base = html === null ? cachedBase : await extract(pageUrl, html);
    const metadata = await enrich({ base, html, pageUrl });

    const toPersist: PageMetadata =
      (metadata.rich === undefined || metadata.rich === null) &&
      needsRichUpgrade(pageUrl, metadata.title)
        ? { ...metadata, rich: emptyRich() }
        : metadata;

    try {
      await runtime.runPromise(sql.pageMetadataSet(pageUrl, toPersist, nowMs));
    } catch (error) {
      logWarning(
        "page metadata cache write failed; returning computed metadata",
        error
      );
    }
    return metadata;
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
