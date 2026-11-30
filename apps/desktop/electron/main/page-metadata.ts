// Page-metadata extraction for bookmark URLs (main process — renderer
// fetches are CORS-bound): a metascraper rules bundle parses the fetched
// HTML (Open Graph, Twitter Cards, JSON-LD, markup icons). Our own fetch
// stays the bot-unblocking layer (spoofed Chrome UA + early </head> stop);
// metascraper only parses. The Google favicon API fallback is disabled
// (privacy: bookmarked domains must not leak to google.com).
import { EMPTY_PAGE_METADATA } from "@bookmark/extension-protocol";
import type { PageMetadata } from "@bookmark/extension-protocol";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperLogoFavicon from "metascraper-logo-favicon";
import metascraperTitle from "metascraper-title";

import { electronFetch } from "./net-fetch";

// Some sites serve bots minimal HTML; a browser UA gets full metadata.
export const PAGE_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const PAGE_FETCH_TIMEOUT_MS = 5000;
const PAGE_HTML_CAP_BYTES = 512 * 1024;

/** Whether the URL is a fetchable web page (not file:, data:, chrome: …). */
export const isWebUrl = (url: string): boolean =>
  url.startsWith("https:") || url.startsWith("http:");

/** Fetches a page's HTML: spoofed UA, 5s abort, </head> early-stop, 512KiB cap. */
export const fetchPageHtml = async (
  pageUrl: string
): Promise<string | null> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, PAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await electronFetch(pageUrl, {
      headers: { "User-Agent": PAGE_USER_AGENT },
      signal: controller.signal,
    });
    if (!response.ok || response.body === null) {
      return null;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    // Streaming reads are sequential by nature — each chunk continues the doc.
    // oxlint-disable-next-line no-await-in-loop
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      html += decoder.decode(value, { stream: true });
      // Metadata lives in <head>; stop early once past it or at the cap.
      if (html.length > PAGE_HTML_CAP_BYTES || html.includes("</head>")) {
        break;
      }
    }
    return html;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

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
const FAVICON_PROBE_ACCEPT =
  "image/x-icon,image/vnd.microsoft.icon,image/png,image/svg+xml,image/webp,image/gif,image/jpeg,image/*;q=0.8";

const isHtmlContentType = (contentType: string): boolean =>
  contentType.includes("text/html") ||
  contentType.includes("application/xhtml+xml") ||
  contentType.includes("text/plain");

const cancelSilently = async (
  target: { readonly cancel: () => Promise<void> } | null | undefined
): Promise<void> => {
  if (target === null || target === undefined) {
    return;
  }
  try {
    await target.cancel();
  } catch {
    // Ignore stream cancellation errors during probe cleanup.
  }
};

const firstChunkLooksLikeHtml = async (
  body: ReadableStream<Uint8Array> | null
): Promise<boolean> => {
  if (body === null) {
    return true;
  }
  const reader = body.getReader();
  try {
    const { done, value } = await reader.read();
    if (done || value === undefined || value.length === 0) {
      return true;
    }
    const prefix = new TextDecoder()
      .decode(value.subarray(0, 64))
      .trimStart()
      .toLowerCase();
    return prefix.startsWith("<!doctype") || prefix.startsWith("<html");
  } finally {
    await cancelSilently(reader);
  }
};

/**
 * Validates a favicon candidate over Electron's Chromium network stack
 * (`electronFetch`) so system proxies/VPNs and the spoofed Chrome UA apply,
 * rejecting HTML soft-404s and empty bodies.
 */
const electronResolveFaviconUrl = (async (
  faviconUrl: string,
  contentTypes?: readonly [string, readonly string[]]
) => {
  if (!isWebUrl(faviconUrl)) {
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, FAVICON_PROBE_TIMEOUT_MS);
  try {
    const response = await electronFetch(faviconUrl, {
      headers: {
        Accept: FAVICON_PROBE_ACCEPT,
        "User-Agent": PAGE_USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      await cancelSilently(response.body);
      return;
    }
    const contentType = (
      response.headers.get("content-type")?.split(";")[0] ?? ""
    )
      .trim()
      .toLowerCase();
    if (isHtmlContentType(contentType)) {
      await cancelSilently(response.body);
      return;
    }
    if (
      contentTypes !== undefined &&
      contentType !== "" &&
      !contentType.startsWith("image/") &&
      !contentType.includes("octet-stream") &&
      !contentTypes[1].some((allowed) => contentType.includes(allowed))
    ) {
      await cancelSilently(response.body);
      return;
    }
    if (await firstChunkLooksLikeHtml(response.body)) {
      return;
    }
    return { url: response.url === "" ? faviconUrl : response.url };
  } catch {
    // Probe failure is non-fatal; undefined tells metascraper to try the next icon.
  } finally {
    clearTimeout(timer);
  }
}) as unknown as NonNullable<LogoFaviconOptions>["resolveFaviconUrl"];

export type PageMetadataExtractor = (
  pageUrl: string,
  html: string
) => Promise<PageMetadata>;

/**
 * Builds the extractor over a metascraper rules bundle. `logoOptions`
 * override the logo-favicon rule config (tests stub `resolveFaviconUrl` —
 * the default validates candidates with `electronFetch`). Production always
 * runs with Google's favicon API disabled.
 */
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

const isSvgCandidate = (item: FaviconCandidate): boolean =>
  item.type?.toLowerCase().includes("svg") === true ||
  item.url.toLowerCase().split("?")[0]?.endsWith(".svg") === true;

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
  const ext = url.toLowerCase().split(".").pop()?.split("?")[0];
  if (ext === "ico") {
    return ["ico", ["image/vnd.microsoft.icon", "image/x-icon"]];
  }
  if (ext === "png") {
    return ["png", ["image/png"]];
  }
  return undefined;
};

const highQualityScoreOf = (item: FaviconCandidate): number => {
  if (isSvgCandidate(item)) {
    return SVG_ICON_SCORE;
  }
  const lower = item.url.toLowerCase();
  const isIco =
    lower.split("?")[0]?.endsWith(".ico") === true ||
    item.type?.toLowerCase().includes("icon") === true;
  const effectiveWidth = effectiveWidthOf(item, isIco);
  if (lower.includes("apple") || lower.includes("android")) {
    return 5 * effectiveWidth;
  }
  if (lower.endsWith(".png") || item.type?.toLowerCase() === "image/png") {
    return 5 * effectiveWidth;
  }
  if (lower.endsWith(".webp") || item.type?.toLowerCase() === "image/webp") {
    return 4 * effectiveWidth;
  }
  if (isIco) {
    return 2 * effectiveWidth;
  }
  return 3 * effectiveWidth;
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
  const sorted = usable.toSorted((a, b) => {
    const scoreDiff = highQualityScoreOf(b) - highQualityScoreOf(a);
    if (scoreDiff !== 0) {
      return scoreDiff;
    }
    return Number(b.size.square) - Number(a.size.square);
  });
  for (const item of sorted) {
    const contentTypes = contentTypesForExt(item.url);
    // Sequential probe in descending quality order; return the first hit.
    // oxlint-disable-next-line no-await-in-loop
    const resolved = await resolveFaviconUrl(
      item.url,
      contentTypes,
      options?.gotOpts
    );
    if (resolved !== undefined) {
      return resolved.url;
    }
  }
  return undefined;
};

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
