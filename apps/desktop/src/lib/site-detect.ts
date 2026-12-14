// Pure URL → card-variant classification for the masonry card grid. No
// React, no I/O — deterministic heuristics for which card design renders
// for a bookmark URL. Remote resources (thumbnails, favicons, oEmbed cover
// art) are resolved as URLs the renderer loads lazily.
const HASH_SEED = 5381;
const HASH_MULTIPLIER = 33;
const HUE_MAX = 360;

/** djb2 hash of the seed, folded into a stable hue in [0, 360). */
export const hueOf = (seed: string): number => {
  let hash = HASH_SEED;
  for (const char of seed) {
    hash = Math.imul(hash, HASH_MULTIPLIER) + (char.codePointAt(0) ?? 0);
  }
  return ((hash % HUE_MAX) + HUE_MAX) % HUE_MAX;
};

export type SiteVariant =
  | "article"
  | "code"
  | "docs"
  | "image"
  | "music"
  | "shopping"
  | "social"
  | "video"
  | "youtube";

/** Everything a card needs to render one bookmark URL. */
export interface SiteInfo {
  readonly brand: string | null;
  readonly domain: string;
  readonly faviconUrl: string | null;
  readonly hue: number;
  readonly oembedUrl: string | null;
  readonly repoPath: string | null;
  readonly thumbnailUrl: string | null;
  readonly variant: SiteVariant;
}

interface SiteRule {
  readonly brand: string | null;
  readonly suffix: string;
  readonly variant: SiteVariant;
}

/** Ordered — more specific suffixes must come first (music.youtube.com before
 * youtube.com, since suffix matching would otherwise swallow it). */
const SITE_RULES: readonly SiteRule[] = [
  { brand: "YouTube Music", suffix: "music.youtube.com", variant: "music" },
  { brand: "YouTube", suffix: "youtu.be", variant: "youtube" },
  { brand: "YouTube", suffix: "youtube.com", variant: "youtube" },
  { brand: "Spotify", suffix: "spotify.com", variant: "music" },
  { brand: "Apple Music", suffix: "music.apple.com", variant: "music" },
  { brand: "SoundCloud", suffix: "soundcloud.com", variant: "music" },
  { brand: "Bandcamp", suffix: "bandcamp.com", variant: "music" },
  { brand: "Vimeo", suffix: "vimeo.com", variant: "video" },
  { brand: "Twitch", suffix: "twitch.tv", variant: "video" },
  { brand: "TED", suffix: "ted.com", variant: "video" },
  { brand: "Loom", suffix: "loom.com", variant: "video" },
  { brand: "Dailymotion", suffix: "dailymotion.com", variant: "video" },
  { brand: "bilibili", suffix: "bilibili.com", variant: "video" },
  { brand: "X", suffix: "x.com", variant: "social" },
  { brand: "Twitter", suffix: "twitter.com", variant: "social" },
  { brand: "Reddit", suffix: "reddit.com", variant: "social" },
  { brand: "Hacker News", suffix: "news.ycombinator.com", variant: "social" },
  { brand: "Bluesky", suffix: "bsky.app", variant: "social" },
  { brand: "Mastodon", suffix: "mastodon.social", variant: "social" },
  { brand: "Threads", suffix: "threads.net", variant: "social" },
  { brand: "LinkedIn", suffix: "linkedin.com", variant: "social" },
  { brand: "TikTok", suffix: "tiktok.com", variant: "social" },
  { brand: "GitHub", suffix: "github.com", variant: "code" },
  { brand: "GitLab", suffix: "gitlab.com", variant: "code" },
  { brand: "Codeberg", suffix: "codeberg.org", variant: "code" },
  { brand: "Bitbucket", suffix: "bitbucket.org", variant: "code" },
  { brand: "Stack Overflow", suffix: "stackoverflow.com", variant: "code" },
  { brand: "Stack Exchange", suffix: "stackexchange.com", variant: "code" },
  { brand: "npm", suffix: "npmjs.com", variant: "code" },
  { brand: "MDN", suffix: "developer.mozilla.org", variant: "docs" },
  { brand: "Wikipedia", suffix: "wikipedia.org", variant: "docs" },
  { brand: "Read the Docs", suffix: "readthedocs.io", variant: "docs" },
  { brand: "Microsoft Learn", suffix: "learn.microsoft.com", variant: "docs" },
  { brand: "docs.rs", suffix: "docs.rs", variant: "docs" },
  { brand: "Amazon", suffix: "amazon.com", variant: "shopping" },
  { brand: "Amazon", suffix: "amazon.de", variant: "shopping" },
  { brand: "Amazon", suffix: "amazon.co.uk", variant: "shopping" },
  { brand: "eBay", suffix: "ebay.com", variant: "shopping" },
  { brand: "Etsy", suffix: "etsy.com", variant: "shopping" },
  { brand: "AliExpress", suffix: "aliexpress.com", variant: "shopping" },
  { brand: "Walmart", suffix: "walmart.com", variant: "shopping" },
  { brand: "IKEA", suffix: "ikea.com", variant: "shopping" },
  { brand: "Unsplash", suffix: "unsplash.com", variant: "image" },
  { brand: "Flickr", suffix: "flickr.com", variant: "image" },
  { brand: "Imgur", suffix: "imgur.com", variant: "image" },
  { brand: "Pexels", suffix: "pexels.com", variant: "image" },
  { brand: "Dribbble", suffix: "dribbble.com", variant: "image" },
  { brand: "Behance", suffix: "behance.net", variant: "image" },
  { brand: "DeviantArt", suffix: "deviantart.com", variant: "image" },
  { brand: "Pixiv", suffix: "pixiv.net", variant: "image" },
  { brand: "Pinterest", suffix: "pinterest.com", variant: "image" },
];

const parseUrl = (raw: string): URL | undefined => {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
};

/** Hostname for display: lowercase, no trailing dot, no leading www. */
export const displayDomain = (raw: string): string => {
  const url = parseUrl(raw);
  const host = (url?.hostname ?? raw).toLowerCase().replace(/^www\./u, "");
  return host;
};

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/u;
const SAFE_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/iu;

const validYouTubeId = (candidate: string): string | null =>
  YOUTUBE_VIDEO_ID_RE.test(candidate) ? candidate : null;

/** DuckDuckGo's favicon endpoint — a plain <img> target, no API key. */
export const faviconUrlFor = (host: string): string => {
  const normalized = host.trim().toLowerCase().replace(/\.$/u, "");
  if (!SAFE_HOSTNAME_RE.test(normalized)) {
    return "";
  }
  return `https://icons.duckduckgo.com/ip3/${normalized}.ico`;
};

/** Parses a YouTube video id out of watch/shorts/embed/live/youtu.be URLs. */
export const youTubeVideoId = (url: string): string | null => {
  const url2 = parseUrl(url);
  if (url2 === undefined) {
    return null;
  }
  const host = url2.hostname.toLowerCase();
  const path = url2.pathname;
  if (host === "youtu.be") {
    const id = path.slice(1).split("/")[0] ?? "";
    return validYouTubeId(id);
  }
  if (host !== "youtube.com" && !host.endsWith(".youtube.com")) {
    return null;
  }
  const v = url2.searchParams.get("v");
  if (v !== null) {
    return validYouTubeId(v);
  }
  for (const prefix of ["/shorts/", "/embed/", "/live/"]) {
    if (path.startsWith(prefix)) {
      const id = path.slice(prefix.length).split("/")[0] ?? "";
      return validYouTubeId(id);
    }
  }
  return null;
};

/** "owner/repo" for GitHub-style URLs with at least two path segments. */
export const githubRepoPath = (url: string): string | null => {
  const parsed = parseUrl(url);
  if (parsed === undefined) {
    return null;
  }
  const segments = parsed.pathname
    .split("/")
    .filter((segment) => segment !== "");
  if (segments.length < 2) {
    return null;
  }
  return `${segments[0]}/${segments[1]}`;
};

const ruleFor = (host: string): SiteRule | null => {
  for (const rule of SITE_RULES) {
    if (host === rule.suffix || host.endsWith(`.${rule.suffix}`)) {
      return rule;
    }
  }
  return null;
};

const SPOTIFY_SUFFIX = "spotify.com";

/** Spotify's keyless oEmbed endpoint — CORS-open, returns cover art. */
export const spotifyOembedUrlFor = (url: string): string =>
  `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`;

/**
 * Classifies a bookmark URL into the data a card needs: display domain,
 * favicon/thumbnail sources, brand label, and the card variant to render.
 * Unparseable or unknown hosts degrade gracefully to the article variant.
 */
export const detectSite = (raw: string): SiteInfo => {
  const parsed = parseUrl(raw);
  const host = displayDomain(raw);
  if (parsed === undefined || host === "") {
    return {
      brand: null,
      domain: raw,
      faviconUrl: null,
      hue: hueOf(raw),
      oembedUrl: null,
      repoPath: null,
      thumbnailUrl: null,
      variant: "article",
    };
  }
  const matched = ruleFor(host) ?? {
    brand: null,
    suffix: host,
    variant: host.startsWith("docs.")
      ? ("docs" as const)
      : ("article" as const),
  };
  const videoId = matched.variant === "youtube" ? youTubeVideoId(raw) : null;
  const faviconUrl = faviconUrlFor(host);
  return {
    brand: matched.brand,
    domain: host,
    faviconUrl: faviconUrl === "" ? null : faviconUrl,
    hue: hueOf(host),
    oembedUrl:
      matched.variant === "music" && host.endsWith(SPOTIFY_SUFFIX)
        ? spotifyOembedUrlFor(raw)
        : null,
    repoPath: matched.variant === "code" ? githubRepoPath(raw) : null,
    thumbnailUrl:
      videoId === null
        ? null
        : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    variant: matched.variant,
  };
};
