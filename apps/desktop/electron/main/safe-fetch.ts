// Unified SSRF-safe, byte-capped HTTP fetcher for Electron main.
// Validates URL scheme + hostname + DNS resolution against private/internal
// IP ranges on the initial request and every manual redirect hop, enforces
// byte caps while streaming, and always cancels unread response bodies.
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

import { electronFetch } from "./net-fetch";

export const DEFAULT_MAX_REDIRECTS = 5;
export const DEFAULT_JSON_BYTE_CAP = 512 * 1024;

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

export type DnsLookup = (
  hostname: string
) => Promise<readonly ResolvedAddress[]>;

export type SafeFetchFailure =
  | { readonly _tag: "oversized" }
  | { readonly _tag: "rejected-url" }
  | { readonly _tag: "timeout" }
  | { readonly _tag: "unreachable" };

export type SafeFetchBytesResult =
  | {
      readonly _tag: "ok";
      readonly bytes: Uint8Array;
      readonly contentType: string;
      readonly finalUrl: string;
    }
  | SafeFetchFailure;

export type FetchFn = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export interface SafeFetchOptions {
  readonly byteCap?: number;
  readonly fetchImpl?: FetchFn;
  readonly headers?: Readonly<Record<string, string>>;
  readonly lookup?: DnsLookup;
  readonly maxRedirects?: number;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly truncateAtCap?: boolean;
}

type Ipv4Octets = readonly [number, number, number, number];

const defaultDnsLookup: DnsLookup = (hostname) =>
  dnsLookup(hostname, { all: true });

const HTTP_SCHEME_PREFIX_RE = /^https?:\/\//iu;

/** Parses an http(s) URL with a non-empty hostname; null otherwise. */
export const parseWebUrl = (raw: string): URL | null => {
  if (!HTTP_SCHEME_PREFIX_RE.test(raw)) {
    return null;
  }
  try {
    const parsed = new URL(raw);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.hostname === ""
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

/** Whether the URL is a valid http(s) URL with a non-empty hostname. */
export const isWebUrl = (raw: string): boolean => parseWebUrl(raw) !== null;

const stripBracketsAndZone = (raw: string): string => {
  let host = raw.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  const zoneIndex = host.indexOf("%");
  if (zoneIndex !== -1) {
    host = host.slice(0, zoneIndex);
  }
  return host;
};

const parseIpv4Octets = (ip: string): Ipv4Octets | null => {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) {
      return null;
    }
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      return null;
    }
    octets.push(value);
  }
  const [a, b, c, d] = octets;
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined
  ) {
    return null;
  }
  return [a, b, c, d];
};

const isPrivateIpv4 = (a: number, b: number): boolean =>
  a === 0 ||
  a === 10 ||
  a === 127 ||
  (a === 100 && b >= 64 && b <= 127) ||
  (a === 169 && b === 254) ||
  (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168);

const isReservedIpv4 = (a: number, b: number, c: number): boolean =>
  a >= 224 ||
  (a === 192 && b === 0 && (c === 0 || c === 2)) ||
  (a === 198 && b === 51 && c === 100) ||
  (a === 203 && b === 0 && c === 113);

const isBlockedIpv4Octets = (octets: Ipv4Octets): boolean => {
  const [a, b, c] = octets;
  return isPrivateIpv4(a, b) || isReservedIpv4(a, b, c);
};

const parseIpv6Half = (half: string): number[] | null => {
  if (half === "") {
    return [];
  }
  const tokens = half.split(":");
  const groups: number[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined || token === "") {
      return null;
    }
    if (token.includes(".")) {
      if (index !== tokens.length - 1) {
        return null;
      }
      const ipv4 = parseIpv4Octets(token);
      if (ipv4 === null) {
        return null;
      }
      groups.push(ipv4[0] * 256 + ipv4[1], ipv4[2] * 256 + ipv4[3]);
    } else {
      if (!/^[0-9a-f]{1,4}$/u.test(token)) {
        return null;
      }
      groups.push(Number.parseInt(token, 16));
    }
  }
  return groups;
};

const expandIpv6Groups = (raw: string): readonly number[] | null => {
  const cleaned = stripBracketsAndZone(raw);
  if (cleaned === "") {
    return null;
  }
  const doubleColonParts = cleaned.split("::");
  if (doubleColonParts.length > 2) {
    return null;
  }
  if (doubleColonParts.length === 1) {
    const groups = parseIpv6Half(doubleColonParts[0] ?? "");
    return groups !== null && groups.length === 8 ? groups : null;
  }
  const left = parseIpv6Half(doubleColonParts[0] ?? "");
  const right = parseIpv6Half(doubleColonParts[1] ?? "");
  if (left === null || right === null) {
    return null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [
    ...left,
    ...Array.from<number>({ length: missing }).fill(0),
    ...right,
  ];
};

const octetsFromTwoGroups = (hi: number, lo: number): Ipv4Octets => [
  Math.floor(hi / 256),
  hi % 256,
  Math.floor(lo / 256),
  lo % 256,
];

const hasZeroRange = (
  groups: readonly number[],
  start: number,
  end: number
): boolean => groups.slice(start, end).every((value) => value === 0);

const embeddedIpv4InIpv6 = (groups: readonly number[]): Ipv4Octets | null => {
  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;
  const g5 = groups[5] ?? 0;
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;
  const zeroTop5 = hasZeroRange(groups, 0, 5);
  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96 (excluding :: and ::1)
  if (zeroTop5 && (g5 === 0xff_ff || (g5 === 0 && (g6 !== 0 || g7 > 1)))) {
    return octetsFromTwoGroups(g6, g7);
  }
  // NAT64 well-known prefix 64:ff9b::/96
  if (g0 === 0x00_64 && g1 === 0xff_9b && hasZeroRange(groups, 2, 6)) {
    return octetsFromTwoGroups(g6, g7);
  }
  // 6to4 2002::/16
  if (g0 === 0x20_02) {
    return octetsFromTwoGroups(g1, groups[2] ?? 0);
  }
  return null;
};

const isBlockedIpv6Range = (groups: readonly number[]): boolean => {
  const [g0 = 0, g1 = 0] = groups;
  const isZeroPrefix7 = groups.slice(0, 7).every((g) => g === 0);
  const lastGroup = groups[7] ?? 0;
  // Unspecified :: and loopback ::1
  if (isZeroPrefix7 && (lastGroup === 0 || lastGroup === 1)) {
    return true;
  }
  // ULA fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast ff00::/8
  if (g0 >= 0xfc_00) {
    return true;
  }
  // Documentation 2001:db8::/32
  return g0 === 0x20_01 && g1 === 0x0d_b8;
};

const isBlockedIpv6 = (raw: string): boolean => {
  const groups = expandIpv6Groups(raw);
  if (groups === null || groups.length !== 8) {
    return true;
  }
  if (isBlockedIpv6Range(groups)) {
    return true;
  }
  const embedded = embeddedIpv4InIpv6(groups);
  return embedded !== null && isBlockedIpv4Octets(embedded);
};

/** True when an IPv4 or IPv6 address falls in a blocked private/internal range. */
export const isBlockedIp = (rawIp: string): boolean => {
  const normalized = stripBracketsAndZone(rawIp);
  const version = isIP(normalized);
  if (version === 4) {
    const octets = parseIpv4Octets(normalized);
    return octets === null || isBlockedIpv4Octets(octets);
  }
  if (version === 6) {
    return isBlockedIpv6(normalized);
  }
  return true;
};

const BLOCKED_EXACT_HOSTS = new Set([
  "0",
  "instance-data",
  "localhost",
  "metadata",
  "metadata.google.internal",
]);

const BLOCKED_HOST_SUFFIXES = [".internal", ".local", ".localhost"] as const;

/** Synchronous hostname/IP-literal check (usable in webRequest hooks). */
export const isBlockedHostnameSync = (rawHostname: string): boolean => {
  const stripped = stripBracketsAndZone(rawHostname).replace(/\.+$/u, "");
  if (stripped === "") {
    return true;
  }
  if (BLOCKED_EXACT_HOSTS.has(stripped)) {
    return true;
  }
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => stripped.endsWith(suffix))) {
    return true;
  }
  if (isIP(stripped) !== 0) {
    return isBlockedIp(stripped);
  }
  return false;
};

export type SafeUrlCheckResult =
  | { readonly _tag: "ok"; readonly url: URL }
  | { readonly _tag: "rejected-url" }
  | { readonly _tag: "unreachable" };

/** Validates scheme, hostname, and DNS resolution against the SSRF blocklist. */
export const assertSafeWebUrl = async (
  rawUrl: string,
  options: { readonly lookup?: DnsLookup } = {}
): Promise<SafeUrlCheckResult> => {
  const url = parseWebUrl(rawUrl);
  if (url === null) {
    return { _tag: "rejected-url" };
  }
  const hostname = stripBracketsAndZone(url.hostname).replace(/\.+$/u, "");
  if (isBlockedHostnameSync(hostname)) {
    return { _tag: "rejected-url" };
  }
  if (isIP(hostname) !== 0) {
    return { _tag: "ok", url };
  }
  const lookup = options.lookup ?? defaultDnsLookup;
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await lookup(hostname);
  } catch {
    return { _tag: "unreachable" };
  }
  if (addresses.length === 0) {
    return { _tag: "unreachable" };
  }
  if (addresses.some((entry) => isBlockedIp(entry.address))) {
    return { _tag: "rejected-url" };
  }
  return { _tag: "ok", url };
};

const isAbortLikeError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === "AbortError" || error.name === "TimeoutError");

const isRedirectStatus = (status: number): boolean =>
  status === 301 ||
  status === 302 ||
  status === 303 ||
  status === 307 ||
  status === 308;

const cancelSilently = async (
  target: { readonly cancel: () => Promise<void> } | null | undefined
): Promise<void> => {
  if (target === null || target === undefined) {
    return;
  }
  try {
    await target.cancel();
  } catch {
    // Ignore stream cancellation errors during cleanup.
  }
};

const concatChunks = (
  chunks: readonly Uint8Array[],
  total: number
): Uint8Array => {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
};

const readBodyWithCap = async (
  body: ReadableStream<Uint8Array>,
  byteCap: number | undefined,
  truncateAtCap: boolean
): Promise<Uint8Array | null> => {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let completed = false;
  try {
    for (;;) {
      // Sequential streaming reads.
      // oxlint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) {
        completed = true;
        return concatChunks(chunks, total);
      }
      if (value === undefined || value.byteLength === 0) {
        continue;
      }
      if (byteCap !== undefined && total + value.byteLength > byteCap) {
        if (truncateAtCap) {
          const remaining = byteCap - total;
          if (remaining > 0) {
            chunks.push(value.subarray(0, remaining));
            total += remaining;
          }
          return concatChunks(chunks, total);
        }
        return null;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    if (!completed) {
      await cancelSilently(reader);
    }
  }
};

interface RequestAbortScope {
  readonly cleanup: () => void;
  readonly isTimedOut: () => boolean;
  readonly signal: AbortSignal;
}

const createAbortScope = (
  timeoutMs: number | undefined,
  externalSignal: AbortSignal | undefined
): RequestAbortScope => {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs !== undefined && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException("Request timed out", "TimeoutError"));
    }, timeoutMs);
  }
  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal !== undefined) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  return {
    cleanup: () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
    isTimedOut: () => timedOut,
    signal: controller.signal,
  };
};

const exceedsDeclaredLength = (
  response: Response,
  byteCap: number | undefined,
  truncateAtCap: boolean
): boolean => {
  if (byteCap === undefined || truncateAtCap) {
    return false;
  }
  const declaredLength = response.headers.get("content-length");
  if (declaredLength === null) {
    return false;
  }
  const declared = Math.trunc(Number(declaredLength));
  return Number.isFinite(declared) && declared > byteCap;
};

const readOkResponse = async (
  response: Response,
  checkedUrl: URL,
  byteCap: number | undefined,
  truncateAtCap: boolean
): Promise<SafeFetchBytesResult> => {
  if (!response.ok || response.body === null) {
    await cancelSilently(response.body);
    return { _tag: "unreachable" };
  }
  if (exceedsDeclaredLength(response, byteCap, truncateAtCap)) {
    await cancelSilently(response.body);
    return { _tag: "oversized" };
  }
  const bytes = await readBodyWithCap(response.body, byteCap, truncateAtCap);
  if (bytes === null) {
    return { _tag: "oversized" };
  }
  const contentType = (
    response.headers.get("content-type")?.split(";")[0] ?? ""
  )
    .trim()
    .toLowerCase();
  return {
    _tag: "ok",
    bytes,
    contentType,
    finalUrl: response.url === "" ? checkedUrl.toString() : response.url,
  };
};

const followSafeRedirects = async (args: {
  readonly fetchImpl: FetchFn;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly lookup: DnsLookup | undefined;
  readonly maxRedirects: number;
  readonly rawUrl: string;
  readonly signal: AbortSignal;
}): Promise<
  | {
      readonly _tag: "response";
      readonly checkedUrl: URL;
      readonly response: Response;
    }
  | SafeFetchFailure
> => {
  const { fetchImpl, headers, lookup, maxRedirects, rawUrl, signal } = args;
  let currentUrl = rawUrl;
  let hop = 0;
  while (hop <= maxRedirects) {
    if (signal.aborted) {
      return { _tag: "timeout" };
    }
    // Redirect hops are inherently sequential.
    // oxlint-disable-next-line no-await-in-loop
    const checked = await assertSafeWebUrl(currentUrl, { lookup });
    if (checked._tag !== "ok") {
      return checked;
    }
    // oxlint-disable-next-line no-await-in-loop
    const response = await fetchImpl(checked.url.toString(), {
      headers,
      redirect: "manual",
      signal,
    });
    if (!isRedirectStatus(response.status)) {
      return { _tag: "response", checkedUrl: checked.url, response };
    }
    const location = response.headers.get("location");
    // oxlint-disable-next-line no-await-in-loop
    await cancelSilently(response.body);
    if (location === null || location === "" || hop === maxRedirects) {
      return { _tag: "unreachable" };
    }
    try {
      currentUrl = new URL(location, checked.url).toString();
    } catch {
      return { _tag: "rejected-url" };
    }
    hop += 1;
  }
  return { _tag: "unreachable" };
};

/**
 * Fetches bytes from a public web URL with DNS/IP SSRF blocking on every
 * redirect hop, timeout + external AbortSignal support, and streaming byte caps.
 */
export const safeFetchBytes = async (
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchBytesResult> => {
  const {
    byteCap,
    fetchImpl = electronFetch,
    headers,
    lookup,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    signal,
    timeoutMs,
    truncateAtCap = false,
  } = options;

  const abortScope = createAbortScope(timeoutMs, signal);
  try {
    const hopOutcome = await followSafeRedirects({
      fetchImpl,
      headers,
      lookup,
      maxRedirects,
      rawUrl,
      signal: abortScope.signal,
    });
    if (hopOutcome._tag !== "response") {
      return hopOutcome;
    }
    return await readOkResponse(
      hopOutcome.response,
      hopOutcome.checkedUrl,
      byteCap,
      truncateAtCap
    );
  } catch (error) {
    return abortScope.isTimedOut() ||
      abortScope.signal.aborted ||
      isAbortLikeError(error)
      ? { _tag: "timeout" }
      : { _tag: "unreachable" };
  } finally {
    abortScope.cleanup();
  }
};

/** Fetches UTF-8 text safely with byte cap (truncating when `truncateAtCap` is true). */
export const safeFetchText = async (
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<string | null> => {
  const result = await safeFetchBytes(rawUrl, options);
  if (result._tag !== "ok") {
    return null;
  }
  return new TextDecoder().decode(result.bytes);
};

/** Fetches JSON safely with SSRF checks and byte cap; returns null on any error. */
export const safeFetchJson = async (
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<unknown> => {
  const result = await safeFetchBytes(rawUrl, {
    byteCap: DEFAULT_JSON_BYTE_CAP,
    ...options,
    truncateAtCap: false,
  });
  if (result._tag !== "ok") {
    return null;
  }
  try {
    return JSON.parse(new TextDecoder().decode(result.bytes)) as unknown;
  } catch {
    return null;
  }
};
