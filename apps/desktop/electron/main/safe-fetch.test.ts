// SSRF blocklist, manual redirect validation, byte-cap streaming, reader
// cancellation, and timeout/signal tests for safe-fetch. Fully offline via
// injected `lookup` and `fetchImpl`.
import { describe, expect, it } from "vitest";

import {
  assertSafeWebUrl,
  isBlockedHostnameSync,
  isBlockedIp,
  isWebUrl,
  safeFetchBytes,
  safeFetchJson,
  safeFetchText,
} from "./safe-fetch";
import type { DnsLookup } from "./safe-fetch";

const publicLookup: DnsLookup = () =>
  Promise.resolve([{ address: "93.184.216.34", family: 4 }]);

const rebindLookup: DnsLookup = () =>
  Promise.resolve([
    { address: "93.184.216.34", family: 4 },
    { address: "127.0.0.1", family: 4 },
  ]);

const failingLookup: DnsLookup = () => Promise.reject(new Error("ENOTFOUND"));

const redirectInternalLookup: DnsLookup = (host) => {
  if (host === "internal.example.com") {
    return Promise.resolve([{ address: "169.254.169.254", family: 4 }]);
  }
  return Promise.resolve([{ address: "93.184.216.34", family: 4 }]);
};

const streamFromChunks = (
  chunks: readonly Uint8Array[],
  onCancel?: () => void
): ReadableStream<Uint8Array> => {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    cancel() {
      onCancel?.();
    },
    pull(controller) {
      const next = chunks[index];
      index += 1;
      if (next === undefined) {
        controller.close();
        return;
      }
      controller.enqueue(next);
    },
  });
};

describe("isWebUrl", () => {
  it("accepts valid http and https URLs with a hostname", () => {
    expect(isWebUrl("https://example.com/a")).toBe(true);
    expect(isWebUrl("http://example.com:8080/b")).toBe(true);
  });

  it("rejects malformed or non-http(s) URLs", () => {
    expect(isWebUrl("https:not-a-host")).toBe(false);
    expect(isWebUrl("http://")).toBe(false);
    expect(isWebUrl("file:///etc/passwd")).toBe(false);
    expect(isWebUrl(["javascript", "alert(1)"].join(":"))).toBe(false);
    expect(isWebUrl("data:text/html,hi")).toBe(false);
    expect(isWebUrl("capture://b/abc.png")).toBe(false);
    expect(isWebUrl("")).toBe(false);
  });
});

describe("isBlockedIp", () => {
  it("blocks private, loopback, metadata, CGNAT, and reserved IPv4 ranges", () => {
    const blocked = [
      "0.0.0.0",
      "0.1.2.3",
      "10.0.0.1",
      "10.255.255.255",
      "100.64.0.1",
      "100.100.100.100",
      "100.127.255.254",
      "127.0.0.1",
      "127.255.255.254",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.0.1",
      "192.168.1.100",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ];
    for (const ip of blocked) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it("blocks loopback, link-local, ULA, and IPv4-mapped private IPv6 ranges", () => {
    const blocked = [
      "::",
      "::1",
      "[::1]",
      "fe80::1",
      "fe80::1%en0",
      "fc00::1",
      "fd12:3456::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:192.168.1.1",
      "::ffff:7f00:1",
      "64:ff9b::127.0.0.1",
      "2002:7f00:0001::",
    ];
    for (const ip of blocked) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });

  it("allows public IPv4 and IPv6 addresses", () => {
    const allowed = [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "2606:2800:220:1:248:1893:25c8:1946",
      "::ffff:93.184.216.34",
    ];
    for (const ip of allowed) {
      expect(isBlockedIp(ip), ip).toBe(false);
    }
  });
});

describe("isBlockedHostnameSync & assertSafeWebUrl", () => {
  it("blocks localhost, .local, metadata hostnames, and IP literals synchronously", () => {
    expect(isBlockedHostnameSync("localhost")).toBe(true);
    expect(isBlockedHostnameSync("sub.localhost")).toBe(true);
    expect(isBlockedHostnameSync("printer.local")).toBe(true);
    expect(isBlockedHostnameSync("metadata.google.internal")).toBe(true);
    expect(isBlockedHostnameSync("127.0.0.1")).toBe(true);
    expect(isBlockedHostnameSync("[::1]")).toBe(true);
    expect(isBlockedHostnameSync("example.com")).toBe(false);
  });

  it("rejects domains whose DNS resolves to any private IP", async () => {
    const result = await assertSafeWebUrl("https://evil.example.com/", {
      lookup: rebindLookup,
    });
    expect(result._tag).toBe("rejected-url");
  });

  it("returns unreachable when DNS fails to resolve", async () => {
    const result = await assertSafeWebUrl("https://missing.example.com/", {
      lookup: failingLookup,
    });
    expect(result._tag).toBe("unreachable");
  });
});

describe("safeFetchBytes / safeFetchText / safeFetchJson", () => {
  it("follows valid redirects up to maxRedirects and blocks redirects to private IPs", async () => {
    const seen: string[] = [];
    const fetchImpl: typeof fetch = (input) => {
      const url = String(input);
      seen.push(url);
      if (url === "https://start.example.com/1") {
        return Promise.resolve(
          new Response(null, {
            headers: { location: "https://internal.example.com/latest" },
            status: 302,
          })
        );
      }
      return Promise.resolve(new Response("secret", { status: 200 }));
    };

    const blocked = await safeFetchBytes("https://start.example.com/1", {
      fetchImpl,
      lookup: redirectInternalLookup,
    });
    expect(blocked._tag).toBe("rejected-url");
    expect(seen).toEqual(["https://start.example.com/1"]);
  });

  it("follows safe redirects and caps redirect hops", async () => {
    let hops = 0;
    const fetchImpl: typeof fetch = () => {
      hops += 1;
      return Promise.resolve(
        new Response(null, {
          headers: { location: `https://loop.example.com/${String(hops)}` },
          status: 302,
        })
      );
    };
    const result = await safeFetchBytes("https://loop.example.com/0", {
      fetchImpl,
      lookup: publicLookup,
      maxRedirects: 2,
    });
    expect(result._tag).toBe("unreachable");
    expect(hops).toBe(3);
  });

  it("enforces byteCap while streaming and cancels the reader on overflow", async () => {
    let cancelled = false;
    const body = streamFromChunks(
      [
        new Uint8Array(6).fill(1),
        new Uint8Array(6).fill(2),
        new Uint8Array(6).fill(3),
      ],
      () => {
        cancelled = true;
      }
    );
    const result = await safeFetchBytes("https://cdn.example.com/big.bin", {
      byteCap: 10,
      fetchImpl: () => Promise.resolve(new Response(body, { status: 200 })),
      lookup: publicLookup,
    });
    expect(result._tag).toBe("oversized");
    expect(cancelled).toBe(true);
  });

  it("supports truncateAtCap for safeFetchText and cancels unread stream", async () => {
    let cancelled = false;
    const body = streamFromChunks(
      [
        new TextEncoder().encode("hello "),
        new TextEncoder().encode("world 123456"),
        new TextEncoder().encode(" trailing"),
      ],
      () => {
        cancelled = true;
      }
    );
    const text = await safeFetchText("https://example.com/page", {
      byteCap: 11,
      fetchImpl: () => Promise.resolve(new Response(body, { status: 200 })),
      lookup: publicLookup,
      truncateAtCap: true,
    });
    expect(text).toBe("hello world");
    expect(cancelled).toBe(true);
  });

  it("honors external AbortSignal", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await safeFetchBytes("https://example.com/slow", {
      fetchImpl: () => Promise.resolve(new Response("ok")),
      lookup: publicLookup,
      signal: controller.signal,
    });
    expect(result._tag).toBe("timeout");
  });

  it("parses valid JSON and returns null on malformed JSON", async () => {
    const ok = await safeFetchJson("https://api.example.com/item", {
      fetchImpl: () => Promise.resolve(Response.json({ count: 3 })),
      lookup: publicLookup,
    });
    expect(ok).toEqual({ count: 3 });

    const bad = await safeFetchJson("https://api.example.com/bad", {
      fetchImpl: () => Promise.resolve(new Response("{not-json")),
      lookup: publicLookup,
    });
    expect(bad).toBeNull();
  });
});
