// URL normalization for dedupe/grouping. Pure, deterministic, no I/O.
const DEFAULT_PORTS: Record<string, number> = {
  "ftp:": 21,
  "http:": 80,
  "https:": 443,
  "ws:": 80,
  "wss:": 443,
};

// Only hierarchical network schemes carry standard authority + query params
// where tracking-param stripping and root-slash removal are safe. Opaque
// schemes (javascript:, data:, mailto:, etc.) must keep their payload verbatim.
const HIERARCHICAL_SCHEMES = new Set([
  "ftp:",
  "http:",
  "https:",
  "ws:",
  "wss:",
]);

const TRACKING_PARAM_RE =
  /^(?<tracking>utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid|igshid|ref_src|ref_url)$/iu;

const safeParseUrl = (raw: string): URL | undefined => {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
};

const compareParams = (
  [aKey, aValue]: readonly [string, string],
  [bKey, bValue]: readonly [string, string]
): number => {
  if (aKey < bKey) {
    return -1;
  }
  if (aKey > bKey) {
    return 1;
  }
  if (aValue < bValue) {
    return -1;
  }
  if (aValue > bValue) {
    return 1;
  }
  return 0;
};

/**
 * Normalizes a URL for dedupe/grouping: lowercase scheme+host, strip default
 * ports + bare trailing slash on root paths, drop tracking params, sort params
 * by (key, value). Opaque schemes (javascript:, data:, mailto:) keep their
 * payload untouched; unparseable strings are lowercased + trimmed as-is.
 */
export const normalizeUrl = (raw: string): string => {
  const trimmed = raw.trim();
  const url = safeParseUrl(trimmed);
  if (url === undefined) {
    return trimmed.toLowerCase();
  }
  url.protocol = url.protocol.toLowerCase();
  const { protocol } = url;
  if (!HIERARCHICAL_SCHEMES.has(protocol)) {
    return `${protocol}${trimmed.slice(protocol.length)}`;
  }
  if (url.hostname !== "") {
    url.hostname = url.hostname.toLowerCase();
  }
  const defaultPort = DEFAULT_PORTS[protocol];
  if (defaultPort !== undefined && url.port === String(defaultPort)) {
    url.port = "";
  }
  const kept = [...url.searchParams].filter(
    ([key]) => !TRACKING_PARAM_RE.test(key)
  );
  kept.sort(compareParams);
  url.search = "";
  for (const [key, value] of kept) {
    url.searchParams.append(key, value);
  }
  const serialized = url.toString();
  if (
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === "" &&
    serialized.endsWith("/")
  ) {
    return serialized.slice(0, -1);
  }
  return serialized;
};
