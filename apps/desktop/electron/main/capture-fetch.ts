// Fetch + validation of one remote image (main process). Content-Type is
// untrusted: the sniffed magic bytes decide the stored mime. Every failure
// mode is returned as a value, never thrown.
import type { ImageMime } from "@bookmark/server-core/capture-store";

import { electronFetch } from "./net-fetch";
import { isWebUrl, PAGE_USER_AGENT } from "./page-metadata";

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

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === "AbortError";

const concatChunks = (chunks: Uint8Array[], total: number): Uint8Array => {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
};

/** Reads the body up to byteCap; null once the cap would be exceeded. */
const readCapped = async (
  body: ReadableStream<Uint8Array>,
  byteCap: number
): Promise<Uint8Array | null> => {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  // Sequential reads — each chunk continues the body.
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) {
      return concatChunks(chunks, total);
    }
    if (value === undefined) {
      continue;
    }
    total += value.length;
    if (total > byteCap) {
      // The body is discarded; cancel releases the socket without rejecting.
      void reader.cancel();
      return null;
    }
    chunks.push(value);
  }
};

/** Fetches one remote image; rejection reasons are values (see ImageFetchFailure). */
export const fetchImageBytes = async (
  remoteUrl: string,
  byteCap: number
): Promise<ImageFetchResult> => {
  if (!isWebUrl(remoteUrl)) {
    return { _tag: "rejected-url" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, IMAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await electronFetch(remoteUrl, {
      headers: {
        Accept: IMAGE_ACCEPT_HEADER,
        "User-Agent": PAGE_USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!response.ok || response.body === null) {
      return { _tag: "unreachable" };
    }
    const declaredLength = response.headers.get("content-length");
    const declared =
      declaredLength === null ? Number.NaN : Math.trunc(Number(declaredLength));
    if (declared > byteCap) {
      await response.body.cancel();
      return { _tag: "oversized" };
    }
    const bytes = await readCapped(response.body, byteCap);
    if (bytes === null) {
      return { _tag: "oversized" };
    }
    const mime = sniffImageMime(bytes);
    return mime === null ? { _tag: "not-image" } : { _tag: "ok", bytes, mime };
  } catch (error) {
    return isAbortError(error) ? { _tag: "timeout" } : { _tag: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
};

/** Narrow thumbnail_url out of an oEmbed JSON body (string, http/https). */
const thumbnailUrlOf = (data: unknown): string | null => {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  if (!("thumbnail_url" in data)) {
    return null;
  }
  const thumbnail: unknown = data.thumbnail_url;
  return typeof thumbnail === "string" && isWebUrl(thumbnail)
    ? thumbnail
    : null;
};

/** Spotify-style keyless oEmbed lookup; null on any failure. */
export const fetchOembedThumbnail = async (
  oembedUrl: string
): Promise<string | null> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, OEMBED_TIMEOUT_MS);
  try {
    const response = await electronFetch(oembedUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": PAGE_USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    return thumbnailUrlOf(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};
