// Fetch + validation of one remote image (main process). Content-Type is
// untrusted: the sniffed magic bytes decide the stored mime. Every failure
// mode is returned as a value, never thrown.
import type { ImageMime } from "@bookmark/server-core/capture-store";
import { Predicate } from "effect";

import { PAGE_USER_AGENT } from "./page-metadata";
import { isWebUrl, safeFetchBytes, safeFetchJson } from "./safe-fetch";
import type { DnsLookup } from "./safe-fetch";

const IMAGE_FETCH_TIMEOUT_MS = 10_000;
const OEMBED_TIMEOUT_MS = 5000;

export type ImageFetchFailure =
  | { readonly _tag: "not-image" }
  | { readonly _tag: "oversized" }
  | { readonly _tag: "rejected-url" }
  | { readonly _tag: "timeout" }
  | { readonly _tag: "unreachable" };

export type ImageFetchResult =
  | {
      readonly _tag: "ok";
      readonly bytes: Uint8Array;
      readonly mime: ImageMime;
    }
  | ImageFetchFailure;

/** null = "any byte" (WEBP's RIFF length field). */
type MagicPattern = readonly (number | null)[];

interface MagicProbe {
  readonly mime: ImageMime;
  readonly pattern: MagicPattern;
}

const WEBP_PATTERN: MagicPattern = [
  0x52,
  0x49,
  0x46,
  0x46,
  null,
  null,
  null,
  null,
  0x57,
  0x45,
  0x42,
  0x50,
];

const MAGIC_PROBES: readonly MagicProbe[] = [
  // ICO leads with 00 00 (the DDG favicon service serves it for most sites).
  { mime: "image/x-icon", pattern: [0x00, 0x00, 0x01, 0x00] },
  { mime: "image/gif", pattern: [0x47, 0x49, 0x46, 0x38] },
  { mime: "image/jpeg", pattern: [0xff, 0xd8, 0xff] },
  { mime: "image/png", pattern: [0x89, 0x50, 0x4e, 0x47] },
  { mime: "image/webp", pattern: WEBP_PATTERN },
];

const SVG_SNIFF_BYTES = 1024;
const XML_PROLOG_RE = /^(?:\uFEFF)?(?:\s|<!--[\s\S]*?-->|<\?xml[^>]*\?>)*/iu;
const SVG_START_RE = /^<svg(?:[\s>/]|$)/iu;

/** Accept header derived from the sniff table — CDNs obey it, so avif (no
 * sniffer case) is never served. */
const IMAGE_ACCEPT_HEADER = [
  ...new Set([...MAGIC_PROBES.map((p) => p.mime), "image/svg+xml"]),
].join(",");

const isSvgBytes = (bytes: Uint8Array): boolean => {
  if (bytes.length === 0) {
    return false;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, SVG_SNIFF_BYTES));
  const trimmed = head.replace(XML_PROLOG_RE, "");
  return SVG_START_RE.test(trimmed);
};

/** Magic-byte sniff over the first bytes; null when nothing matches. */
export const sniffImageMime = (bytes: Uint8Array): ImageMime | null => {
  for (const probe of MAGIC_PROBES) {
    const matches = probe.pattern.every(
      (byte, index) => byte === null || bytes[index] === byte
    );
    if (matches) {
      return probe.mime;
    }
  }
  return isSvgBytes(bytes) ? "image/svg+xml" : null;
};

/** Fetches one remote image; rejection reasons are values (see ImageFetchFailure). */
export const fetchImageBytes = async (
  remoteUrl: string,
  byteCap: number,
  signal?: AbortSignal,
  options?: { readonly lookup?: DnsLookup }
): Promise<ImageFetchResult> => {
  const result = await safeFetchBytes(remoteUrl, {
    byteCap,
    headers: {
      Accept: IMAGE_ACCEPT_HEADER,
      "User-Agent": PAGE_USER_AGENT,
    },
    lookup: options?.lookup,
    signal,
    timeoutMs: IMAGE_FETCH_TIMEOUT_MS,
  });
  if (result._tag !== "ok") {
    return result;
  }
  const mime = sniffImageMime(result.bytes);
  return mime === null
    ? { _tag: "not-image" }
    : { _tag: "ok", bytes: result.bytes, mime };
};

/** Narrow thumbnail_url out of an oEmbed JSON body (string, http/https). */
const thumbnailUrlOf = (data: unknown): string | null => {
  if (!Predicate.isObject(data)) {
    return null;
  }
  const thumbnail = data.thumbnail_url;
  return Predicate.isString(thumbnail) && isWebUrl(thumbnail)
    ? thumbnail
    : null;
};

/** Spotify-style keyless oEmbed lookup; null on any failure. */
export const fetchOembedThumbnail = async (
  oembedUrl: string,
  options?: { readonly lookup?: DnsLookup }
): Promise<string | null> => {
  const data = await safeFetchJson(oembedUrl, {
    headers: {
      Accept: "application/json",
      "User-Agent": PAGE_USER_AGENT,
    },
    lookup: options?.lookup,
    timeoutMs: OEMBED_TIMEOUT_MS,
  });
  return thumbnailUrlOf(data);
};
