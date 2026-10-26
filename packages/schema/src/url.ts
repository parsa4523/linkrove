// URL normalization for dedupe/grouping. Pure, deterministic, no I/O.
const DEFAULT_PORTS: Record<string, number> = {
  "ftp:": 21,
  "http:": 80,
  "https:": 443,
};

const TRACKING_PARAM_RE =
  /^(?<tracking>utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid|igshid|ref_src|ref_url)$/iu;

const safeParseUrl = (raw: string): URL | undefined => {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
};

/**
 * Normalizes a URL for dedupe/grouping: lowercase scheme+host, strip default
 * ports + trailing slash on root paths, drop tracking params, sort params.
 * Unparseable strings are lowercased + trimmed as-is.
 */
export const normalizeUrl = (raw: string): string => {
  const trimmed = raw.trim();
  const url = safeParseUrl(trimmed);
  if (url === undefined) {
    return trimmed.toLowerCase();
  }
  url.protocol = url.protocol.toLowerCase();
  if (url.hostname !== "") {
    url.hostname = url.hostname.toLowerCase();
  }
  const { protocol } = url;
  const defaultPort = DEFAULT_PORTS[protocol];
  if (defaultPort !== undefined && url.port === String(defaultPort)) {
    url.port = "";
  }
  if (url.pathname === "/" && url.search === "" && url.hash === "") {
    url.pathname = "";
  }
  const params = [...url.searchParams];
  const kept = params.filter(([key]) => !TRACKING_PARAM_RE.test(key));
  kept.sort(([a], [b]) => {
    if (a < b) {
      return -1;
    }
    if (a > b) {
      return 1;
    }
    return 0;
  });
  url.search = "";
  for (const [key, value] of kept) {
    url.searchParams.append(key, value);
  }
  return url.toString();
};
