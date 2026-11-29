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

export type PageMetadataExtractor = (
  pageUrl: string,
  html: string
) => Promise<PageMetadata>;

/**
 * Builds the extractor over a metascraper rules bundle. `logoOptions`
 * override the logo-favicon rule config (tests stub `resolveFaviconUrl` —
 * the default validates candidates with real network fetches). Production
 * always runs with Google's favicon API disabled.
 */
export const createExtractPageMetadata = (
  logoOptions: LogoFaviconOptions = {}
): PageMetadataExtractor => {
  const metascraperInstance = metascraper([
    metascraperDescription(),
    metascraperImage(),
    metascraperLogoFavicon({ google: false, ...logoOptions }),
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
