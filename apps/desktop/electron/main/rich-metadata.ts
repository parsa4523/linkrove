// Zero-dependency site-specific metadata extractors for alive bookmark cards:
// X/Twitter (syndication + oEmbed fallback), GitHub REST repo stats, YouTube
// duration + channel, Spotify/Apple Music metadata, and shopping price tags.
// Runs in Electron main only; cached in SQLite (`page_metadata.rich_json`).
import type {
  PageMetadata,
  RichPageMetadata,
} from "@bookmark/extension-protocol";

import { detectSite } from "../../src/lib/site-detect";
import { electronFetch } from "./net-fetch";

const RICH_FETCH_TIMEOUT_MS = 4000;
const MAX_TWEET_MEDIA = 2;

export type JsonFetch = (
  url: string,
  headers?: Readonly<Record<string, string>>
) => Promise<unknown>;

const defaultFetchJson: JsonFetch = async (url, headers = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, RICH_FETCH_TIMEOUT_MS);
  try {
    const response = await electronFetch(url, {
      headers: {
        "User-Agent": "Bookmark-Desktop/1.0",
        ...headers,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const emptyRich = (): RichPageMetadata => ({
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

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asString = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const TWEET_URL_RE = /^\/(?:i\/web|[a-zA-Z0-9_]+)\/status\/(?<id>\d+)(?:\/|$)/u;

export const twitterStatusIdOf = (rawUrl: string): string | null => {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, "");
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

const ISO_DURATION_RE =
  /^PT(?:(?<hours>\d+)H)?(?:(?<minutes>\d+)M)?(?:(?<seconds>\d+)S)?$/u;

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

const META_DURATION_RE =
  /<meta\b[^>]*?(?:itemprop|property)=["'](?:duration|music:duration)["'][^>]*?content=["'](?<val>[^"']+)["']/iu;
const APPROX_MS_RE = /"approxDurationMs"\s*:\s*"(?<ms>\d+)"/u;

export const extractDurationFromHtml = (html: string): string | null => {
  const metaVal = META_DURATION_RE.exec(html)?.groups?.val;
  if (metaVal !== undefined) {
    if (/^\d+$/u.test(metaVal.trim())) {
      const totalSec = Math.round(Number(metaVal.trim()));
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      return `${String(mins)}:${String(secs).padStart(2, "0")}`;
    }
    return formatIsoDuration(metaVal);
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

const AUTHOR_LINK_RE =
  /<(?:link|meta)\b[^>]*?(?:itemprop|name)=["']author["'][^>]*?content=["'](?<val>[^"']+)["']/iu;
const ITEMPROP_NAME_RE =
  /<span\b[^>]*?itemprop=["']author["'][^>]*>[\s\S]{0,240}?itemprop=["']name["'][^>]*?content=["'](?<val>[^"']+)["']/iu;

export const extractAuthorFromHtml = (html: string): string | null => {
  const val =
    ITEMPROP_NAME_RE.exec(html)?.groups?.val ??
    AUTHOR_LINK_RE.exec(html)?.groups?.val;
  return asString(val);
};

const PRICE_AMOUNT_RE =
  /<meta\b[^>]*?property=["'](?:product:price:amount|og:price:amount)["'][^>]*?content=["'](?<amount>[^"']+)["']/iu;
const PRICE_CURRENCY_RE =
  /<meta\b[^>]*?property=["'](?:product:price:currency|og:price:currency)["'][^>]*?content=["'](?<currency>[^"']+)["']/iu;
const JSON_LD_RE =
  /<script\b[^>]*?type=["']application\/ld\+json["'][^>]*>(?<json>[\s\S]*?)<\/script>/giu;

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
  const obj = asRecord(node);
  if (obj === null) {
    return null;
  }
  if (obj.price !== undefined && obj.price !== null) {
    const rawPrice =
      typeof obj.price === "number" ? String(obj.price) : asString(obj.price);
    if (rawPrice !== null) {
      return {
        amount: rawPrice,
        currency: asString(obj.priceCurrency),
      };
    }
  }
  for (const key of ["offers", "mainEntity", "@graph"]) {
    if (obj[key] !== undefined) {
      const found = findOfferInJsonLd(obj[key]);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
};

export const extractPriceFromHtml = (html: string): string | null => {
  const metaAmount = asString(PRICE_AMOUNT_RE.exec(html)?.groups?.amount);
  if (metaAmount !== null) {
    const metaCurrency = asString(
      PRICE_CURRENCY_RE.exec(html)?.groups?.currency
    );
    return formatCurrencyPrice(metaAmount, metaCurrency);
  }
  for (const match of html.matchAll(JSON_LD_RE)) {
    const rawJson = match.groups?.json;
    if (rawJson === undefined) {
      continue;
    }
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const offer = findOfferInJsonLd(parsed);
      if (offer !== null) {
        return formatCurrencyPrice(offer.amount, offer.currency);
      }
    } catch {
      // Ignore malformed JSON-LD scripts
    }
  }
  return null;
};

const TRAILING_TCO_RE = /\s*https:\/\/t\.co\/[A-Za-z0-9]+$/u;
const HTML_TAG_RE = /<[^>]+>/gu;
const OEMBED_P_RE = /<p[^>]*>(?<bodyHtml>[\s\S]*?)<\/p>/iu;
const HANDLE_FROM_URL_RE = /\/(?<handle>[A-Za-z0-9_]+)\/?$/u;

const decodeEntities = (text: string): string =>
  text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");

const mediaFromTweetJson = (data: Record<string, unknown>): string[] => {
  const photos = Array.isArray(data.photos) ? data.photos : [];
  const urls: string[] = [];
  for (const item of photos) {
    const url = asString(asRecord(item)?.url);
    if (url !== null) {
      urls.push(url);
    }
    if (urls.length >= MAX_TWEET_MEDIA) {
      return urls;
    }
  }
  const details = Array.isArray(data.mediaDetails) ? data.mediaDetails : [];
  for (const item of details) {
    const url = asString(asRecord(item)?.media_url_https);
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
  syndication: Record<string, unknown>
): TweetRichResult | null => {
  const user = asRecord(syndication.user);
  const authorName = asString(user?.name);
  const screenName = asString(user?.screen_name);
  const mediaImages = mediaFromTweetJson(syndication);
  const rawText = asString(syndication.text);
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
      authorAvatar: asString(user?.profile_image_url_https),
      authorHandle: screenName === null ? null : `@${screenName}`,
      authorName,
      mediaImages,
      text: cleanedText,
    },
    title: cleanedText ?? authorName,
  };
};

const parseOembedTweet = (oembed: Record<string, unknown>): TweetRichResult => {
  const authorName = asString(oembed.author_name);
  const authorUrl = asString(oembed.author_url);
  const handle =
    authorUrl === null
      ? null
      : (HANDLE_FROM_URL_RE.exec(authorUrl)?.groups?.handle ?? null);
  const htmlBody = asString(oembed.html);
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
  const syndication = asRecord(
    await fetchJson(
      `https://cdn.syndication.twimg.com/tweet-result?id=${statusId}&token=x`
    )
  );
  if (syndication !== null) {
    const parsed = parseSyndicationTweet(syndication);
    if (parsed !== null) {
      return parsed;
    }
  }
  const oembed = asRecord(
    await fetchJson(
      `https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(pageUrl)}`
    )
  );
  return oembed === null ? null : parseOembedTweet(oembed);
};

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
  const data = asRecord(
    await fetchJson(`https://api.github.com/repos/${repo.owner}/${repo.repo}`, {
      Accept: "application/vnd.github+json",
    })
  );
  if (data === null) {
    return null;
  }
  const description = asString(data.description);
  const language = asString(data.language);
  const stars = asNumber(data.stargazers_count);
  const forks = asNumber(data.forks_count);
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
    asString(matched?.groups?.artist) ??
    (html === null ? null : extractAuthorFromHtml(html));
  const kind = asString(matched?.groups?.kind);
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
  const oembed =
    oembedUrl === null ? null : asRecord(await fetchJson(oembedUrl));
  const oembedTitle = asString(oembed?.title);
  const oembedAuthor = asString(oembed?.author_name);
  const oembedThumb = asString(oembed?.thumbnail_url);

  const nextTitle =
    oembedTitle !== null &&
    !isGenericMusicTitle(oembedTitle) &&
    (isGenericMusicTitle(base.title) || oembedUrl !== null)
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

const hasAnyRichValue = (rich: RichPageMetadata): boolean =>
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

const enrichYouTubeMetadata = async (
  pageUrl: string,
  html: string | null,
  fetchJson: JsonFetch
): Promise<RichPageMetadata | null> => {
  const duration = html === null ? null : extractDurationFromHtml(html);
  let authorName = html === null ? null : extractAuthorFromHtml(html);
  if (authorName === null) {
    const oembed = asRecord(
      await fetchJson(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(pageUrl)}&format=json`
      )
    );
    authorName = asString(oembed?.author_name);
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
