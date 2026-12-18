// Zero-dependency site-specific metadata extractors for alive bookmark cards:
// X/Twitter (syndication + oEmbed fallback), GitHub REST repo stats, YouTube
// duration + channel, Spotify/Apple Music metadata, and shopping price tags.
// Runs in Electron main only; cached in SQLite (`page_metadata.rich_json`).
import type {
  PageMetadata,
  RichPageMetadata,
} from "@linkrove/extension-protocol";
import { Predicate } from "effect";

import { detectSite } from "../../src/lib/site-detect";
import { safeFetchJson } from "./safe-fetch";

const RICH_FETCH_TIMEOUT_MS = 4000;
const MAX_TWEET_MEDIA = 2;

export type JsonFetch = (
  url: string,
  headers?: Readonly<Record<string, string>>
) => Promise<unknown>;

const defaultFetchJson: JsonFetch = (url, headers = {}) =>
  safeFetchJson(url, {
    headers: {
      "User-Agent": "Linkrove-Desktop/1.0",
      ...headers,
    },
    timeoutMs: RICH_FETCH_TIMEOUT_MS,
  });

export const emptyRich = (): RichPageMetadata => ({
  authorAvatar: null,
  authorHandle: null,
  authorName: null,
  duration: null,
  forks: null,
  language: null,
  mediaImages: [],
  price: null,
  stars: null,
  text: null,
});

export const hasAnyRichValue = (rich: RichPageMetadata): boolean =>
  rich.authorAvatar !== null ||
  rich.authorHandle !== null ||
  rich.authorName !== null ||
  rich.duration !== null ||
  rich.forks !== null ||
  rich.language !== null ||
  rich.mediaImages.length > 0 ||
  rich.price !== null ||
  rich.stars !== null ||
  rich.text !== null;

const trimmedOrNull = (value: unknown): string | null => {
  if (!Predicate.isString(value)) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

const finiteNumberOrNull = (value: unknown): number | null =>
  Predicate.isNumber(value) && Number.isFinite(value) ? value : null;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

const ENTITY_RE =
  /&(?:(?<named>amp|apos|gt|lt|nbsp|quot)|#(?<dec>\d+)|#x(?<hex>[0-9a-f]+));/giu;

/** Single-pass HTML entity decoder (`&amp;lt;` decodes once to `&lt;`). */
export const decodeEntities = (text: string): string =>
  text.replaceAll(ENTITY_RE, (full, ...args: unknown[]) => {
    const groups = args.at(-1);
    if (!Predicate.isObject(groups)) {
      return full;
    }
    const { named } = groups;
    if (Predicate.isString(named)) {
      return NAMED_ENTITIES[named.toLowerCase()] ?? full;
    }
    const { dec } = groups;
    if (Predicate.isString(dec)) {
      const code = Math.trunc(Number(dec));
      return Number.isFinite(code) && code >= 0 && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : full;
    }
    const { hex } = groups;
    if (Predicate.isString(hex)) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : full;
    }
    return full;
  });

// --- Attribute-order-independent HTML tag helpers ---

const TAG_ATTR_RE =
  /(?<name>[a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"(?<dval>[^"]*)"|'(?<sval>[^']*)'|(?<uval>[^\s"'=<>`]+))/gu;
const META_OR_LINK_TAG_RE = /<(?<tag>meta|link)\b(?<attrs>[^>]*)\/?>/giu;
const SPAN_BLOCK_RE =
  /<span\b(?<attrs>[^>]*)>(?<inner>[\s\S]{0,400}?)<\/span>/giu;
const SCRIPT_BLOCK_RE =
  /<script\b(?<attrs>[^>]*)>(?<bodyText>[\s\S]*?)<\/script>/giu;

const parseTagAttrs = (rawAttrs: string): ReadonlyMap<string, string> => {
  const attrs = new Map<string, string>();
  for (const match of rawAttrs.matchAll(TAG_ATTR_RE)) {
    const name = match.groups?.name?.toLowerCase();
    const value =
      match.groups?.dval ?? match.groups?.sval ?? match.groups?.uval;
    if (name !== undefined && value !== undefined) {
      attrs.set(name, decodeEntities(value).trim());
    }
  }
  return attrs;
};

const iterMetaOrLinkAttrs = (
  html: string,
  allowedTags: readonly ("link" | "meta")[]
): ReadonlyMap<string, string>[] => {
  const results: ReadonlyMap<string, string>[] = [];
  for (const match of html.matchAll(META_OR_LINK_TAG_RE)) {
    const tag = match.groups?.tag?.toLowerCase();
    const rawAttrs = match.groups?.attrs;
    if (
      rawAttrs === undefined ||
      (tag !== "meta" && tag !== "link") ||
      !allowedTags.includes(tag)
    ) {
      continue;
    }
    results.push(parseTagAttrs(rawAttrs));
  }
  return results;
};

// --- URL matchers ---

const TWEET_URL_RE = /^\/(?:i\/web|[a-zA-Z0-9_]+)\/status\/(?<id>\d+)(?:\/|$)/u;

export const twitterStatusIdOf = (rawUrl: string): string | null => {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^(?:www|mobile)\./u, "");
    if (host !== "x.com" && host !== "twitter.com") {
      return null;
    }
    return TWEET_URL_RE.exec(parsed.pathname)?.groups?.id ?? null;
  } catch {
    return null;
  }
};

const GITHUB_RESERVED = new Set([
  "about",
  "collections",
  "enterprise",
  "explore",
  "features",
  "issues",
  "login",
  "marketplace",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "settings",
  "sponsors",
  "topics",
  "trending",
]);

export const githubRepoOf = (
  rawUrl: string
): { readonly owner: string; readonly repo: string } | null => {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, "");
    if (host !== "github.com") {
      return null;
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    const [owner, repo] = segments;
    if (
      owner === undefined ||
      repo === undefined ||
      GITHUB_RESERVED.has(owner.toLowerCase()) ||
      segments.length > 2
    ) {
      return null;
    }
    return { owner, repo };
  } catch {
    return null;
  }
};

// --- HTML extractors (duration, author, price) ---

const ISO_DURATION_RE =
  /^PT(?:(?<hours>\d+)H)?(?:(?<minutes>\d+)M)?(?:(?<seconds>\d+)S)?$/u;
const APPROX_MS_RE = /"approxDurationMs"\s*:\s*"(?<ms>\d+)"/u;

export const formatIsoDuration = (iso: string): string | null => {
  const match = ISO_DURATION_RE.exec(iso.trim().toUpperCase());
  if (match === null) {
    return null;
  }
  const hours = Number(match.groups?.hours ?? "0");
  const minutes = Number(match.groups?.minutes ?? "0");
  const seconds = Number(match.groups?.seconds ?? "0");
  if (hours === 0 && minutes === 0 && seconds === 0) {
    return null;
  }
  if (hours > 0) {
    return `${String(hours)}h ${String(minutes)}m`;
  }
  return `${String(minutes)}:${String(seconds).padStart(2, "0")}`;
};

export const extractDurationFromHtml = (html: string): string | null => {
  for (const attrs of iterMetaOrLinkAttrs(html, ["meta"])) {
    const itemprop = attrs.get("itemprop")?.toLowerCase();
    const property = attrs.get("property")?.toLowerCase();
    const content = attrs.get("content");
    if (
      content !== undefined &&
      content !== "" &&
      (itemprop === "duration" ||
        property === "duration" ||
        property === "music:duration")
    ) {
      if (/^\d+$/u.test(content)) {
        const totalSec = Math.round(Number(content));
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        return `${String(mins)}:${String(secs).padStart(2, "0")}`;
      }
      const formatted = formatIsoDuration(content);
      if (formatted !== null) {
        return formatted;
      }
    }
  }
  const msRaw = APPROX_MS_RE.exec(html)?.groups?.ms;
  if (msRaw !== undefined) {
    const totalSec = Math.round(Number(msRaw) / 1000);
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return hours > 0
      ? `${String(hours)}h ${String(mins)}m`
      : `${String(mins)}:${String(secs).padStart(2, "0")}`;
  }
  return null;
};

export const extractAuthorFromHtml = (html: string): string | null => {
  for (const match of html.matchAll(SPAN_BLOCK_RE)) {
    const rawAttrs = match.groups?.attrs;
    const inner = match.groups?.inner;
    if (rawAttrs === undefined || inner === undefined) {
      continue;
    }
    const spanAttrs = parseTagAttrs(rawAttrs);
    if (spanAttrs.get("itemprop")?.toLowerCase() !== "author") {
      continue;
    }
    for (const childAttrs of iterMetaOrLinkAttrs(inner, ["link", "meta"])) {
      if (childAttrs.get("itemprop")?.toLowerCase() === "name") {
        const content = trimmedOrNull(childAttrs.get("content"));
        if (content !== null) {
          return content;
        }
      }
    }
  }
  for (const attrs of iterMetaOrLinkAttrs(html, ["link", "meta"])) {
    const itemprop = attrs.get("itemprop")?.toLowerCase();
    const name = attrs.get("name")?.toLowerCase();
    if (itemprop === "author" || name === "author") {
      const content = trimmedOrNull(attrs.get("content"));
      if (content !== null) {
        return content;
      }
    }
  }
  return null;
};

const CURRENCY_SYMBOL: Readonly<Record<string, string>> = {
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  USD: "$",
};

const formatCurrencyPrice = (
  amount: string,
  currency: string | null
): string => {
  const symbol =
    currency === null ? "" : (CURRENCY_SYMBOL[currency] ?? currency);
  if (symbol === "€") {
    return `${amount} €`;
  }
  return symbol === "" ? amount : `${symbol}${amount}`;
};

const findOfferInJsonLd = (
  node: unknown
): { readonly amount: string; readonly currency: string | null } | null => {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findOfferInJsonLd(item);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (!Predicate.isObject(node)) {
    return null;
  }
  if (node.price !== undefined && node.price !== null) {
    const rawPrice = Predicate.isNumber(node.price)
      ? String(node.price)
      : trimmedOrNull(node.price);
    if (rawPrice !== null) {
      return {
        amount: rawPrice,
        currency: trimmedOrNull(node.priceCurrency),
      };
    }
  }
  for (const key of ["offers", "mainEntity", "@graph"]) {
    if (node[key] !== undefined) {
      const found = findOfferInJsonLd(node[key]);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
};

export const extractPriceFromHtml = (html: string): string | null => {
  let metaAmount: string | null = null;
  let metaCurrency: string | null = null;
  for (const attrs of iterMetaOrLinkAttrs(html, ["meta"])) {
    const property = attrs.get("property")?.toLowerCase();
    const content = trimmedOrNull(attrs.get("content"));
    if (content === null) {
      continue;
    }
    if (
      metaAmount === null &&
      (property === "product:price:amount" || property === "og:price:amount")
    ) {
      metaAmount = content;
    } else if (
      metaCurrency === null &&
      (property === "product:price:currency" ||
        property === "og:price:currency")
    ) {
      metaCurrency = content;
    }
  }
  if (metaAmount !== null) {
    return formatCurrencyPrice(metaAmount, metaCurrency);
  }
  for (const match of html.matchAll(SCRIPT_BLOCK_RE)) {
    const rawAttrs = match.groups?.attrs;
    const rawJson = match.groups?.bodyText;
    if (rawAttrs === undefined || rawJson === undefined) {
      continue;
    }
    const scriptType = parseTagAttrs(rawAttrs).get("type")?.toLowerCase();
    if (scriptType !== "application/ld+json") {
      continue;
    }
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const offer = findOfferInJsonLd(parsed);
      if (offer !== null) {
        return formatCurrencyPrice(offer.amount, offer.currency);
      }
    } catch {
      // Ignore malformed JSON-LD scripts.
    }
  }
  return null;
};

// --- X/Twitter extractor ---

const TRAILING_TCO_RE = /\s*https:\/\/t\.co\/[A-Za-z0-9]+$/u;
const HTML_TAG_RE = /<[^>]+>/gu;
const OEMBED_P_RE = /<p[^>]*>(?<bodyHtml>[\s\S]*?)<\/p>/iu;
const HANDLE_FROM_URL_RE = /\/(?<handle>[A-Za-z0-9_]+)\/?$/u;

const mediaFromTweetJson = (
  data: Readonly<Record<string, unknown>>
): string[] => {
  const photos = Array.isArray(data.photos) ? data.photos : [];
  const urls: string[] = [];
  for (const item of photos) {
    const url = Predicate.isObject(item) ? trimmedOrNull(item.url) : null;
    if (url !== null) {
      urls.push(url);
    }
    if (urls.length >= MAX_TWEET_MEDIA) {
      return urls;
    }
  }
  const details = Array.isArray(data.mediaDetails) ? data.mediaDetails : [];
  for (const item of details) {
    const url = Predicate.isObject(item)
      ? trimmedOrNull(item.media_url_https)
      : null;
    if (url !== null && !urls.includes(url)) {
      urls.push(url);
    }
    if (urls.length >= MAX_TWEET_MEDIA) {
      return urls;
    }
  }
  return urls;
};

interface TweetRichResult {
  readonly image: string | null;
  readonly rich: RichPageMetadata;
  readonly title: string | null;
}

const parseSyndicationTweet = (
  syndication: Readonly<Record<string, unknown>>
): TweetRichResult | null => {
  const user = Predicate.isObject(syndication.user) ? syndication.user : null;
  const authorName = trimmedOrNull(user?.name);
  const screenName = trimmedOrNull(user?.screen_name);
  const mediaImages = mediaFromTweetJson(syndication);
  const rawText = trimmedOrNull(syndication.text);
  const body =
    rawText !== null && mediaImages.length > 0
      ? rawText.replace(TRAILING_TCO_RE, "")
      : rawText;
  const cleanedText = body === null ? null : decodeEntities(body).trim();
  if (cleanedText === null && authorName === null) {
    return null;
  }
  return {
    image: mediaImages[0] ?? null,
    rich: {
      ...emptyRich(),
      authorAvatar: trimmedOrNull(user?.profile_image_url_https),
      authorHandle: screenName === null ? null : `@${screenName}`,
      authorName,
      mediaImages,
      text: cleanedText,
    },
    title: cleanedText ?? authorName,
  };
};

const parseOembedTweet = (
  oembed: Readonly<Record<string, unknown>>
): TweetRichResult => {
  const authorName = trimmedOrNull(oembed.author_name);
  const authorUrl = trimmedOrNull(oembed.author_url);
  const handle =
    authorUrl === null
      ? null
      : (HANDLE_FROM_URL_RE.exec(authorUrl)?.groups?.handle ?? null);
  const htmlBody = trimmedOrNull(oembed.html);
  const paragraph =
    htmlBody === null
      ? null
      : (OEMBED_P_RE.exec(htmlBody)?.groups?.bodyHtml ?? null);
  const cleaned =
    paragraph === null
      ? null
      : decodeEntities(paragraph.replaceAll(HTML_TAG_RE, " "))
          .replaceAll(/\s+/gu, " ")
          .replace(TRAILING_TCO_RE, "")
          .trim();
  const text = cleaned === "" ? null : cleaned;
  return {
    image: null,
    rich: {
      ...emptyRich(),
      authorHandle: handle === null ? null : `@${handle}`,
      authorName,
      text,
    },
    title: text ?? authorName,
  };
};

export const fetchTweetRich = async (
  pageUrl: string,
  fetchJson: JsonFetch = defaultFetchJson
): Promise<TweetRichResult | null> => {
  const statusId = twitterStatusIdOf(pageUrl);
  if (statusId === null) {
    return null;
  }
  const syndication = await fetchJson(
    `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(statusId)}&token=x`
  );
  if (Predicate.isObject(syndication)) {
    const parsed = parseSyndicationTweet(syndication);
    if (parsed !== null) {
      return parsed;
    }
  }
  const oembed = await fetchJson(
    `https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(pageUrl)}`
  );
  return Predicate.isObject(oembed) ? parseOembedTweet(oembed) : null;
};

// --- GitHub extractor ---

export const fetchGitHubRich = async (
  pageUrl: string,
  fetchJson: JsonFetch = defaultFetchJson
): Promise<{
  readonly description: string | null;
  readonly rich: RichPageMetadata;
} | null> => {
  const repo = githubRepoOf(pageUrl);
  if (repo === null) {
    return null;
  }
  const data = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`,
    {
      Accept: "application/vnd.github+json",
    }
  );
  if (!Predicate.isObject(data)) {
    return null;
  }
  const description = trimmedOrNull(data.description);
  const language = trimmedOrNull(data.language);
  const stars = finiteNumberOrNull(data.stargazers_count);
  const forks = finiteNumberOrNull(data.forks_count);
  return {
    description,
    rich: {
      ...emptyRich(),
      forks,
      language,
      stars,
      text: description,
    },
  };
};

// --- Music & YouTube extractors ---

const SPOTIFY_DESC_RE =
  /^(?<kind>Song|Album|Single|EP|Podcast|Episode)\s*·\s*(?<artist>[^·]+)/iu;

const GENERIC_MUSIC_TITLE_RE =
  /^(?:spotify(?:\s*[-–—]\s*web player|\s+web player)?|apple music|soundcloud|bandcamp|youtube music)$/iu;

export const isGenericMusicTitle = (
  title: string | null | undefined
): boolean => {
  const trimmed = title?.trim() ?? "";
  return trimmed === "" || GENERIC_MUSIC_TITLE_RE.test(trimmed);
};

const musicRichFromMeta = (
  meta: PageMetadata,
  html: string | null
): RichPageMetadata | null => {
  const desc = meta.description ?? "";
  const matched = SPOTIFY_DESC_RE.exec(desc);
  const duration = html === null ? null : extractDurationFromHtml(html);
  const authorName =
    trimmedOrNull(matched?.groups?.artist) ??
    (html === null ? null : extractAuthorFromHtml(html));
  const kind = trimmedOrNull(matched?.groups?.kind);
  const label = [kind, duration].filter(Boolean).join(" · ");
  if (authorName === null && label === "") {
    return null;
  }
  return {
    ...emptyRich(),
    authorName,
    duration: label === "" ? null : label,
  };
};

const enrichMusicMetadata = async (input: {
  readonly base: PageMetadata;
  readonly fetchJson: JsonFetch;
  readonly html: string | null;
  readonly oembedUrl: string | null;
}): Promise<PageMetadata> => {
  const { base, fetchJson, html, oembedUrl } = input;
  const htmlRich = musicRichFromMeta(base, html);
  const rawOembed = oembedUrl === null ? null : await fetchJson(oembedUrl);
  const oembed = Predicate.isObject(rawOembed) ? rawOembed : null;
  const oembedTitle = trimmedOrNull(oembed?.title);
  const oembedAuthor = trimmedOrNull(oembed?.author_name);
  const oembedThumb = trimmedOrNull(oembed?.thumbnail_url);

  const nextTitle =
    oembedTitle !== null && !isGenericMusicTitle(oembedTitle)
      ? oembedTitle
      : base.title;
  const authorName = htmlRich?.authorName ?? oembedAuthor;
  const duration = htmlRich?.duration ?? null;
  const rich: RichPageMetadata | null =
    authorName !== null || duration !== null
      ? {
          ...emptyRich(),
          authorName,
          duration,
        }
      : (base.rich ?? null);

  return {
    ...base,
    image: base.image ?? oembedThumb,
    ...(rich === null ? {} : { rich }),
    title: nextTitle,
  };
};

const enrichYouTubeMetadata = async (
  pageUrl: string,
  html: string | null,
  fetchJson: JsonFetch
): Promise<RichPageMetadata | null> => {
  const duration = html === null ? null : extractDurationFromHtml(html);
  let authorName = html === null ? null : extractAuthorFromHtml(html);
  if (authorName === null) {
    const oembed = await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(pageUrl)}&format=json`
    );
    authorName = Predicate.isObject(oembed)
      ? trimmedOrNull(oembed.author_name)
      : null;
  }
  const rich: RichPageMetadata = {
    ...emptyRich(),
    authorName,
    duration,
  };
  return hasAnyRichValue(rich) ? rich : null;
};

/**
 * Enriches extracted PageMetadata with site-specific structured data.
 * Runs external JSON calls only for X/Twitter status URLs, GitHub repos, and
 * YouTube channel attribution when HTML lacked it.
 */
export const enrichPageMetadata = async (input: {
  readonly base: PageMetadata;
  readonly fetchJson?: JsonFetch;
  readonly html: string | null;
  readonly pageUrl: string;
}): Promise<PageMetadata> => {
  const { base, fetchJson = defaultFetchJson, html, pageUrl } = input;
  const site = detectSite(pageUrl);

  if (twitterStatusIdOf(pageUrl) !== null) {
    const tweet = await fetchTweetRich(pageUrl, fetchJson);
    if (tweet !== null) {
      return {
        description: tweet.rich.text ?? base.description,
        image: tweet.image ?? base.image,
        logo: base.logo,
        rich: tweet.rich,
        title: tweet.title ?? base.title,
      };
    }
  }

  if (githubRepoOf(pageUrl) !== null) {
    const repo = await fetchGitHubRich(pageUrl, fetchJson);
    if (repo !== null) {
      return {
        description: repo.description ?? base.description,
        image: base.image,
        logo: base.logo,
        rich: repo.rich,
        title: base.title,
      };
    }
  }

  if (site.variant === "youtube") {
    const rich = await enrichYouTubeMetadata(pageUrl, html, fetchJson);
    return rich === null ? base : { ...base, rich };
  }

  if (site.variant === "music") {
    return enrichMusicMetadata({
      base,
      fetchJson,
      html,
      oembedUrl: site.oembedUrl,
    });
  }

  const price = html === null ? null : extractPriceFromHtml(html);
  return price === null ? base : { ...base, rich: { ...emptyRich(), price } };
};
