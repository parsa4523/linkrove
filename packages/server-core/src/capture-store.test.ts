// Files + rows against a temp dir and an in-memory relay db.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import Database from "better-sqlite3";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import {
  blobResponse,
  blobResponseAsync,
  captureRefFor,
  makeCaptureStore,
  parseCaptureRef,
} from "./capture-store.ts";
import { makeSqlClient, makeSqliteCore } from "./sql.ts";

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

const makeStore = () => {
  const capturesDir = mkdtempSync(path.join(tmpdir(), "capture-store-"));
  const db = new Database(":memory:");
  const core = makeSqliteCore(db);
  core.init();
  const sql = makeSqlClient(core);
  const store = makeCaptureStore({ capturesDir, sql });
  return { capturesDir, store };
};

const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
  Effect.runPromise(effect);

let cleanupDir: string | null = null;

afterEach(() => {
  if (cleanupDir !== null) {
    rmSync(cleanupDir, { force: true, recursive: true });
  }
});

describe("parseCaptureRef", () => {
  it("accepts the pinned capture://b/ shape", () => {
    const hash = "a".repeat(64);
    const parsed = parseCaptureRef(`capture://b/${hash}.png`);
    expect(parsed).toEqual({ ext: "png", hash });
  });

  it("rejects malformed refs before any path join", () => {
    const hash = "a".repeat(64);
    expect(parseCaptureRef(`capture://b/${hash}`)).toBeNull();
    expect(parseCaptureRef(`capture://b/${hash}.png.txt`)).toBeNull();
    expect(parseCaptureRef(`capture://b/${hash}.txt`)).toBeNull();
    expect(parseCaptureRef(`capture://b/../etc/passwd`)).toBeNull();
    expect(parseCaptureRef(`https://b/${hash}.png`)).toBeNull();
    expect(parseCaptureRef(`capture://x/${hash}.png`)).toBeNull();
    expect(parseCaptureRef(`capture://b/${"zz".repeat(32)}.png`)).toBeNull();
  });
});

describe("captureRefFor", () => {
  it("mints refs for known mimes and rejects unknown ones", () => {
    const hash = "b".repeat(64);
    expect(captureRefFor(hash, "image/png")).toBe(`capture://b/${hash}.png`);
    expect(captureRefFor(hash, "image/jpeg")).toBe(`capture://b/${hash}.jpeg`);
    expect(captureRefFor(hash, "image/x-icon")).toBe(`capture://b/${hash}.ico`);
    expect(captureRefFor(hash, "image/svg+xml")).toBe(
      `capture://b/${hash}.svg`
    );
    expect(captureRefFor(hash, "image/avif")).toBeNull();
  });
});

describe("makeCaptureStore", () => {
  const NOW = 1_700_000_000_000;

  const savePng = (
    store: ReturnType<typeof makeCaptureStore>,
    remoteUrl: string,
    bytes: Uint8Array = PNG_BYTES
  ): Promise<string> =>
    run(
      store.save({
        bytes,
        kind: "cover",
        mime: "image/png",
        nowMs: NOW,
        remoteUrl,
      })
    );

  it("save writes bytes then rows and returns a ref", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const ref = await savePng(store, "https://cdn.example.com/a.png");
    expect(ref).toMatch(/^capture:\/\/b\/[0-9a-f]{64}\.png$/u);
    const lookup = await run(store.get("https://cdn.example.com/a.png"));
    expect(lookup).toEqual({ _tag: "captured", ref });
  });

  it("dedupes identical bytes from two remote URLs", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const refA = await savePng(store, "https://a.example.com/x.png");
    const refB = await savePng(store, "https://b.example.com/y.png");
    expect(refA).toBe(refB);
  });

  it("fail writes a typed failure row", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    await run(
      store.fail({
        kind: "cover",
        nowMs: NOW,
        reason: "unreachable",
        remoteUrl: "https://down.example.com/x.png",
      })
    );
    const lookup = await run(store.get("https://down.example.com/x.png"));
    expect(lookup).toEqual({
      _tag: "failed",
      failedAt: NOW,
      reason: "unreachable",
    });
  });

  it("a later save flips a failure row to captured", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const url = "https://flaky.example.com/z.png";
    await run(
      store.fail({
        kind: "cover",
        nowMs: NOW,
        reason: "timeout",
        remoteUrl: url,
      })
    );
    const ref = await savePng(store, url);
    const lookup = await run(store.get(url));
    expect(lookup).toEqual({ _tag: "captured", ref });
  });

  it("reads a row as absent when its blob file vanished", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const url = "https://vanish.example.com/w.png";
    const ref = await savePng(store, url);
    const filePath = path.join(
      capturesDir,
      "b",
      ref.slice("capture://b/".length, "capture://b/".length + 2),
      ref.slice("capture://b/".length)
    );
    rmSync(filePath);
    const lookup = await run(store.get(url));
    expect(lookup).toBeNull();
  });

  it("page_cover roundtrips with source narrowing", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const ref = await savePng(store, "https://cdn.example.com/cover.png");
    const hash = ref.slice("capture://b/".length, -".png".length);
    await run(
      store.putPageCover({
        contentHash: hash,
        nowMs: NOW,
        pageUrl: "https://example.com/post",
        remoteUrl: "https://cdn.example.com/cover.png",
        source: "opengraph",
      })
    );
    const hit = await run(store.getPageCover("https://example.com/post"));
    expect(hit).toEqual({
      pageUrl: "https://example.com/post",
      ref,
      source: "opengraph",
    });
  });

  it("getPageCover reads as absent when the blob file is gone", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const ref = await savePng(store, "https://cdn.example.com/c2.png");
    const filePath = path.join(
      capturesDir,
      "b",
      ref.slice("capture://b/".length, "capture://b/".length + 2),
      ref.slice("capture://b/".length)
    );
    rmSync(filePath);
    const hash = ref.slice("capture://b/".length, -".png".length);
    await run(
      store.putPageCover({
        contentHash: hash,
        nowMs: NOW,
        pageUrl: "https://example.com/gone",
        remoteUrl: "https://cdn.example.com/c2.png",
        source: "youtube",
      })
    );
    const hit = await run(store.getPageCover("https://example.com/gone"));
    expect(hit).toBeNull();
  });

  it("site_favicon roundtrips and reads absent when blob vanished", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const ref = await run(
      store.save({
        bytes: PNG_BYTES,
        kind: "icon",
        mime: "image/png",
        nowMs: NOW,
        remoteUrl: "https://example.com/favicon.png",
      })
    );
    const hash = ref.slice("capture://b/".length, -".png".length);
    await run(
      store.putSiteFavicon({
        contentHash: hash,
        host: "example.com",
        nowMs: NOW,
        remoteUrl: "https://example.com/favicon.png",
        tier: 1,
      })
    );
    expect(await run(store.getSiteFavicon("example.com"))).toEqual({
      host: "example.com",
      ref,
      remoteUrl: "https://example.com/favicon.png",
      tier: 1,
    });
    const filePath = path.join(
      capturesDir,
      "b",
      ref.slice("capture://b/".length, "capture://b/".length + 2),
      ref.slice("capture://b/".length)
    );
    rmSync(filePath);
    expect(await run(store.getSiteFavicon("example.com"))).toBeNull();
  });
});

describe("blobResponse", () => {
  it("serves stored bytes with the sniffed content-type", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const ref = await run(
      store.save({
        bytes: PNG_BYTES,
        kind: "icon",
        mime: "image/png",
        nowMs: 0,
        remoteUrl: "https://icons.example.com/x.png",
      })
    );
    const response = blobResponse(ref, capturesDir);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable"
    );
    const body = new Uint8Array(await response.arrayBuffer());
    expect([...body]).toEqual([...PNG_BYTES]);
  });

  it("serves ico refs with the x-icon content type", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const icoBytes = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x02, 0x00]);
    const ref = await run(
      store.save({
        bytes: icoBytes,
        kind: "icon",
        mime: "image/x-icon",
        nowMs: 0,
        remoteUrl: "https://icons.example.com/x.ico",
      })
    );
    expect(ref.endsWith(".ico")).toBe(true);
    const response = blobResponse(ref, capturesDir);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/x-icon");
  });

  it("serves svg refs with svg content type and sandbox csp", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const svgBytes = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8"/></svg>'
    );
    const ref = await run(
      store.save({
        bytes: svgBytes,
        kind: "icon",
        mime: "image/svg+xml",
        nowMs: 0,
        remoteUrl: "https://icons.example.com/x.svg",
      })
    );
    expect(ref.endsWith(".svg")).toBe(true);
    const response = blobResponse(ref, capturesDir);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'; style-src 'unsafe-inline'"
    );
    const asyncResponse = await blobResponseAsync(ref, capturesDir);
    expect(asyncResponse.status).toBe(200);
    expect(asyncResponse.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'; style-src 'unsafe-inline'"
    );
  });

  it("404s on malformed refs and missing files", async () => {
    const { capturesDir, store } = makeStore();
    cleanupDir = capturesDir;
    const ref = await run(
      store.save({
        bytes: PNG_BYTES,
        kind: "icon",
        mime: "image/png",
        nowMs: 0,
        remoteUrl: "https://icons.example.com/y.png",
      })
    );
    expect(blobResponse("capture://b/nope.png", capturesDir).status).toBe(404);
    const missingAsyncRes = await blobResponseAsync(
      "capture://b/nope.png",
      capturesDir
    );
    expect(missingAsyncRes.status).toBe(404);
    const filePath = path.join(
      capturesDir,
      "b",
      ref.slice("capture://b/".length, "capture://b/".length + 2),
      ref.slice("capture://b/".length)
    );
    rmSync(filePath);
    expect(blobResponse(ref, capturesDir).status).toBe(404);
    const vanishedAsyncRes = await blobResponseAsync(ref, capturesDir);
    expect(vanishedAsyncRes.status).toBe(404);
  });
});
