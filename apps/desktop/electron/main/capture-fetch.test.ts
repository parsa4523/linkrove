// Network and DNS fully stubbed; sniffer, caps, abort and headers run against
// real Response objects. No live network.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchImageBytes,
  fetchOembedThumbnail,
  sniffImageMime,
} from "./capture-fetch";

vi.mock("node:dns/promises", () => ({
  lookup: () => Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
}));

const bytesOf = (...values: number[]): Uint8Array => Uint8Array.from(values);

const PNG_BYTES = bytesOf(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 1, 2, 3, 4);
const HTML_BYTES = bytesOf(
  ...Array.from("<!doctype html>", (char) => char.codePointAt(0) ?? 0)
);

interface RecordedRequest {
  readonly headers: Record<string, string>;
  readonly url: string;
}

/** Stubs global fetch to answer every URL with one streamed body. */
const stubFetchBytes = (
  chunks: Uint8Array[],
  options: {
    readonly headers?: Record<string, string>;
    readonly ok?: boolean;
    readonly reject?: Error;
  } = {}
): RecordedRequest[] => {
  const requests: RecordedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    (url: string | URL, init?: RequestInit): Response | Promise<Response> => {
      requests.push({
        headers: Object.fromEntries(new Headers(init?.headers)),
        url: String(url),
      });
      if (options.reject !== undefined) {
        return Promise.reject(options.reject);
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(chunk);
          }
          controller.close();
        },
      });
      return new Response(body, {
        headers: options.headers,
        status: options.ok === false ? 404 : 200,
      });
    }
  );
  return requests;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sniffImageMime", () => {
  it("detects ico, png, jpeg, gif and riff-webp magic bytes", () => {
    expect(sniffImageMime(bytesOf(0x00, 0x00, 0x01, 0x00, 0x02, 0x00))).toBe(
      "image/x-icon"
    );
    expect(sniffImageMime(PNG_BYTES)).toBe("image/png");
    expect(sniffImageMime(bytesOf(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageMime(bytesOf(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe(
      "image/gif"
    );
    expect(
      sniffImageMime(
        bytesOf(0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9, 0x57, 0x45, 0x42, 0x50)
      )
    ).toBe("image/webp");
    expect(
      sniffImageMime(
        new TextEncoder().encode(
          '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'
        )
      )
    ).toBe("image/svg+xml");
  });

  it("rejects html bytes even when an svg element appears inside html", () => {
    expect(sniffImageMime(HTML_BYTES) === null).toBe(true);
    expect(
      sniffImageMime(
        new TextEncoder().encode(
          "<!doctype html><html><body><svg/></body></html>"
        )
      ) === null
    ).toBe(true);
    expect(sniffImageMime(new Uint8Array(0)) === null).toBe(true);
  });
});

describe("fetchImageBytes", () => {
  const URL_UNDER_TEST = "https://cdn.example.com/cover.jpg";
  const BYTE_CAP = 16;

  it("returns ok with the sniffed mime for a real png", async () => {
    const requests = stubFetchBytes([PNG_BYTES]);
    const result = await fetchImageBytes(URL_UNDER_TEST, BYTE_CAP);
    expect(result).toEqual({
      _tag: "ok",
      bytes: PNG_BYTES,
      mime: "image/png",
    });
    expect(requests[0]?.url).toBe(URL_UNDER_TEST);
  });

  it("sends the spoofed UA and Accept-image header", async () => {
    const requests = stubFetchBytes([PNG_BYTES]);
    await fetchImageBytes(URL_UNDER_TEST, 16);
    expect(requests[0]?.headers["user-agent"]).toContain("Chrome/130");
    // The Accept list derives from the sniff table, so it names every mime
    // the store accepts and nothing else (avif is never invited).
    const accept = String(requests[0]?.headers["accept"]).split(",");
    expect(accept).toContain("image/png");
    expect(accept).toContain("image/x-icon");
    expect(accept.some((m) => m.includes("avif"))).toBe(false);
  });

  it("returns not-image for an html body served as image/jpeg", async () => {
    stubFetchBytes([HTML_BYTES], { headers: { "content-type": "image/jpeg" } });
    const result = await fetchImageBytes(URL_UNDER_TEST, BYTE_CAP);
    expect(result._tag).toBe("not-image");
  });

  it("returns oversized when content-length already exceeds the cap", async () => {
    stubFetchBytes([PNG_BYTES], { headers: { "content-length": "9999" } });
    const result = await fetchImageBytes(URL_UNDER_TEST, BYTE_CAP);
    expect(result._tag).toBe("oversized");
  });

  it("returns oversized when the streamed body exceeds the cap mid-flight", async () => {
    stubFetchBytes([PNG_BYTES, PNG_BYTES]);
    const result = await fetchImageBytes(URL_UNDER_TEST, BYTE_CAP);
    expect(result._tag).toBe("oversized");
  });

  it("returns unreachable on non-ok status and on network throw", async () => {
    stubFetchBytes([PNG_BYTES], { ok: false });
    const notOk = await fetchImageBytes(URL_UNDER_TEST, BYTE_CAP);
    expect(notOk._tag).toBe("unreachable");
    stubFetchBytes([], { reject: new Error("socket hangup") });
    const thrown = await fetchImageBytes(URL_UNDER_TEST, BYTE_CAP);
    expect(thrown._tag).toBe("unreachable");
  });

  it("returns timeout on an abort rejection", async () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    stubFetchBytes([], { reject: abort });
    const result = await fetchImageBytes(URL_UNDER_TEST, BYTE_CAP);
    expect(result._tag).toBe("timeout");
  });

  it("returns rejected-url for non-http(s) urls without calling fetch", async () => {
    const requests = stubFetchBytes([PNG_BYTES]);
    const result = await fetchImageBytes("ftp://example.com/x.png", BYTE_CAP);
    expect(result._tag).toBe("rejected-url");
    expect(requests).toHaveLength(0);
  });
});

describe("fetchOembedThumbnail", () => {
  const OEMBED_URL = "https://open.spotify.com/oembed?url=x";

  it("narrows a valid http thumbnail_url", async () => {
    vi.stubGlobal("fetch", (): Response =>
      Response.json({
        thumbnail_url: "https://i.scdn.co/image/abc",
        title: "Track",
      })
    );
    await expect(fetchOembedThumbnail(OEMBED_URL)).resolves.toBe(
      "https://i.scdn.co/image/abc"
    );
  });

  it("returns null when thumbnail_url is absent or not a web URL", async () => {
    vi.stubGlobal("fetch", (): Response => Response.json({ title: "Track" }));
    await expect(fetchOembedThumbnail(OEMBED_URL)).resolves.toBeNull();
    vi.stubGlobal("fetch", (): Response =>
      Response.json({ thumbnail_url: "data:image/png;base64,xx" })
    );
    await expect(fetchOembedThumbnail(OEMBED_URL)).resolves.toBeNull();
  });

  it("returns null on non-ok and on network failure", async () => {
    vi.stubGlobal(
      "fetch",
      (): Response => new Response("denied", { status: 403 })
    );
    await expect(fetchOembedThumbnail(OEMBED_URL)).resolves.toBeNull();
    vi.stubGlobal("fetch", (): Promise<Response> =>
      Promise.reject(new Error("down"))
    );
    await expect(fetchOembedThumbnail(OEMBED_URL)).resolves.toBeNull();
  });
});
