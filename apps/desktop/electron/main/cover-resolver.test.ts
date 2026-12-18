import { setTimeout as sleep } from "node:timers/promises";

import type { PageMetadata } from "@linkrove/extension-protocol";
// CoverResolver tests: fakes for store/manager/metadata; the oEmbed leg
// stubs global fetch. Verifies page_cover-first, candidate precedence
// (youtube thumb → spotify oembed → og:image), pinning, and typed misses.
import type {
  CaptureLookup,
  CaptureStoreService,
  PageCoverHit,
} from "@linkrove/server-core/capture-store";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CaptureManager, CaptureRequest } from "./capture-manager";
import { makeCoverResolver } from "./cover-resolver";
import type { ScreenshotResult } from "./screenshot";

vi.mock("node:dns/promises", () => ({
  lookup: () => Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
}));

const PAGE_URL = "https://example.com/watch?v=dQw4w9WgXcQ";
const THUMB_URL = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
const OG_IMAGE_URL = "https://cdn.example.com/og.png";
const COVER_REF = `capture://b/${"d".repeat(64)}.png`;
const NOW = 1_700_000_000_000;

const okShot = (): ScreenshotResult => ({
  _tag: "ok",
  bytes: new Uint8Array([1, 2, 3]),
  height: 630,
  mime: "image/jpeg",
  width: 1200,
});

const makeFakes = () => {
  const captures: CaptureRequest[] = [];
  const fails: { kind: string; reason: string; remoteUrl: string }[] = [];
  const shots: string[] = [];
  const manager: CaptureManager = {
    capture: (request) => {
      captures.push(request);
      return Promise.resolve({
        height: 400,
        ref: COVER_REF,
        width: 800,
      });
    },
    fail: (args) => {
      fails.push(args);
      return Promise.resolve();
    },
  };
  return { captures, fails, manager, shots };
};

const makeFakeStore = () => {
  const pins: {
    contentHash: string;
    pageUrl: string;
    remoteUrl: string;
    source: string;
  }[] = [];
  const pageCovers = new Map<string, PageCoverHit>();
  const rows = new Map<string, CaptureLookup>();
  const service: CaptureStoreService = {
    fail: () => Effect.sync(() => {}),
    get: (remoteUrl) => Effect.sync(() => rows.get(remoteUrl) ?? null),
    getPageCover: (pageUrl) =>
      Effect.sync(() => pageCovers.get(pageUrl) ?? null),
    getSiteFavicon: () => Effect.sync(() => null),
    putPageCover: (args) =>
      Effect.sync(() => {
        pageCovers.set(args.pageUrl, {
          pageUrl: args.pageUrl,
          ref: COVER_REF,
          source: args.source,
        });
        pins.push({
          contentHash: args.contentHash,
          pageUrl: args.pageUrl,
          remoteUrl: args.remoteUrl,
          source: args.source,
        });
      }),
    putSiteFavicon: () => Effect.sync(() => {}),
    save: () => Effect.sync(() => COVER_REF),
  };
  return { pageCovers, pins, rows, service };
};

const makeResolver = (
  store: CaptureStoreService,
  manager: CaptureManager,
  metadata: (pageUrl: string) => Promise<PageMetadata | null> = () =>
    Promise.resolve(null),
  screenshot: (pageUrl: string) => Promise<ScreenshotResult> = () =>
    Promise.resolve({ _tag: "unreachable" })
) =>
  makeCoverResolver({
    log: () => {},
    manager,
    metadata,
    now: () => NOW,
    run: Effect.runPromise,
    screenshot,
    store,
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("makeCoverResolver", () => {
  it("returns null for non-web page urls", async () => {
    const { captures, manager } = makeFakes();
    const { service } = makeFakeStore();
    const resolver = makeResolver(service, manager);
    const result = await resolver.resolveCover("data:text/html,hi");
    expect(result).toBeNull();
    expect(captures).toHaveLength(0);
  });

  it("serves a page_cover hit without any capture work", async () => {
    const { captures, manager } = makeFakes();
    const { pageCovers, pins, service } = makeFakeStore();
    pageCovers.set(PAGE_URL, {
      pageUrl: PAGE_URL,
      ref: COVER_REF,
      source: "youtube",
    });
    const resolver = makeResolver(service, manager);
    const result = await resolver.resolveCover(PAGE_URL);
    expect(result).toEqual({
      height: null,
      ref: COVER_REF,
      source: "youtube",
      width: null,
    });
    expect(captures).toHaveLength(0);
    expect(pins).toHaveLength(0);
  });

  it("youtube pages capture the derived thumb and pin page_cover", async () => {
    const YT_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const { captures, manager } = makeFakes();
    const { pins, service } = makeFakeStore();
    const resolver = makeResolver(service, manager);
    const result = await resolver.resolveCover(YT_URL);
    expect(captures[0]?.remoteUrl).toBe(THUMB_URL);
    expect(pins[0]).toEqual({
      contentHash: "d".repeat(64),
      pageUrl: YT_URL,
      remoteUrl: THUMB_URL,
      source: "youtube",
    });
    expect(result).toEqual({
      height: 400,
      ref: COVER_REF,
      source: "youtube",
      width: 800,
    });
  });

  it("spotify pages resolve the oembed thumbnail and pin source spotify", async () => {
    const SPOTIFY_URL = "https://open.spotify.com/track/xyz";
    const OE_URL = "https://open.spotify.com/oembed?url=xyz";
    vi.stubGlobal("fetch", (): Response =>
      Response.json({ thumbnail_url: OG_IMAGE_URL })
    );
    const { captures, manager } = makeFakes();
    const { pins, service } = makeFakeStore();
    const resolver = makeResolver(service, manager);
    const result = await resolver.resolveCover(SPOTIFY_URL);
    expect(captures[0]?.remoteUrl).toBe(OG_IMAGE_URL);
    expect(pins[0]?.source).toBe("spotify");
    expect(result).toEqual({
      height: 400,
      ref: COVER_REF,
      source: "spotify",
      width: 800,
    });
    void OE_URL;
  });

  it("oembed misses record no-source and fall through to metadata", async () => {
    vi.stubGlobal("fetch", (): Response => Response.json({ title: "Track" }));
    const SPOTIFY_URL = "https://open.spotify.com/track/noimg";
    const { captures, fails, manager } = makeFakes();
    const { service } = makeFakeStore();
    const metadataCalls: string[] = [];
    const resolver = makeResolver(service, manager, (pageUrl) => {
      metadataCalls.push(pageUrl);
      return Promise.resolve({
        description: null,
        image: OG_IMAGE_URL,
        logo: null,
        title: null,
      });
    });
    const result = await resolver.resolveCover(SPOTIFY_URL);
    expect(fails[0]?.reason).toBe("no-source");
    expect(captures[0]?.remoteUrl).toBe(OG_IMAGE_URL);
    expect(result).toEqual({
      height: 400,
      ref: COVER_REF,
      source: "opengraph",
      width: 800,
    });
  });

  it("returns null when every candidate misses", async () => {
    const { manager } = makeFakes();
    const { service } = makeFakeStore();
    const resolver = makeResolver(service, manager);
    const result = await resolver.resolveCover("https://plain.example.com/p");
    expect(result).toBeNull();
  });

  it("opengraph wins without calling the screenshot fn", async () => {
    const PLAIN_URL = "https://plain.example.com/p";
    const { manager, shots } = makeFakes();
    const { pins, service } = makeFakeStore();
    const resolver = makeResolver(
      service,
      manager,
      () =>
        Promise.resolve({
          description: null,
          image: OG_IMAGE_URL,
          logo: null,
          title: null,
        }),
      (pageUrl) => {
        shots.push(pageUrl);
        return Promise.resolve(okShot());
      }
    );
    const result = await resolver.resolveCover(PLAIN_URL);
    expect(result).toEqual({
      height: 400,
      ref: COVER_REF,
      source: "opengraph",
      width: 800,
    });
    expect(pins[0]?.source).toBe("opengraph");
    expect(shots).toHaveLength(0);
  });

  it("falls back to the screenshot fn when no metadata image exists", async () => {
    const PLAIN_URL = "https://plain.example.com/p";
    const { captures, fails, manager, shots } = makeFakes();
    const { pageCovers, pins, service } = makeFakeStore();
    const resolver = makeResolver(
      service,
      manager,
      () =>
        Promise.resolve({
          description: null,
          image: null,
          logo: null,
          title: null,
        }),
      (pageUrl) => {
        shots.push(pageUrl);
        return Promise.resolve(okShot());
      }
    );
    const result = await resolver.resolveCover(PLAIN_URL);
    expect(result).toEqual({
      height: 630,
      ref: COVER_REF,
      source: "screenshot",
      width: 1200,
    });
    expect(captures).toHaveLength(0);
    expect(fails).toHaveLength(0);
    expect(pins[0]).toEqual({
      contentHash: "d".repeat(64),
      pageUrl: PLAIN_URL,
      remoteUrl: PLAIN_URL,
      source: "screenshot",
    });
    expect(pageCovers.get(PLAIN_URL)?.source).toBe("screenshot");
  });

  it("a fresh screenshot failure row suppresses the leg", async () => {
    const PLAIN_URL = "https://plain.example.com/p";
    const { manager, shots } = makeFakes();
    const { rows, service } = makeFakeStore();
    rows.set(PLAIN_URL, { _tag: "failed", failedAt: NOW, reason: "timeout" });
    const resolver = makeResolver(
      service,
      manager,
      () => Promise.resolve(null),
      (pageUrl) => {
        shots.push(pageUrl);
        return Promise.resolve(okShot());
      }
    );
    const result = await resolver.resolveCover(PLAIN_URL);
    expect(result).toBeNull();
    expect(shots).toHaveLength(0);
  });

  it("a stored capture for the page url is served without reshooting", async () => {
    const PLAIN_URL = "https://plain.example.com/p";
    const { manager, shots } = makeFakes();
    const { rows, service } = makeFakeStore();
    rows.set(PLAIN_URL, { _tag: "captured", ref: COVER_REF });
    const resolver = makeResolver(
      service,
      manager,
      () => Promise.resolve(null),
      (pageUrl) => {
        shots.push(pageUrl);
        return Promise.resolve(okShot());
      }
    );
    const result = await resolver.resolveCover(PLAIN_URL);
    expect(result).toEqual({
      height: null,
      ref: COVER_REF,
      source: "screenshot",
      width: null,
    });
    expect(shots).toHaveLength(0);
  });

  it("skips screenshot fallback for tweet status URLs", async () => {
    const TWEET_URL = "https://x.com/vinoth/status/123456";
    const { manager, shots } = makeFakes();
    const { service } = makeFakeStore();
    const resolver = makeResolver(
      service,
      manager,
      () => Promise.resolve(null),
      (pageUrl) => {
        shots.push(pageUrl);
        return Promise.resolve(okShot());
      }
    );
    const result = await resolver.resolveCover(TWEET_URL);
    expect(result).toBeNull();
    expect(shots).toHaveLength(0);
  });

  it("deduplicates concurrent resolveCover calls for the same pageUrl", async () => {
    const PLAIN_URL = "https://plain.example.com/dedupe";
    const { manager, shots } = makeFakes();
    const { service } = makeFakeStore();
    const resolver = makeResolver(
      service,
      manager,
      () => Promise.resolve(null),
      async (pageUrl) => {
        shots.push(pageUrl);
        await sleep(15);
        return okShot();
      }
    );
    const [a, b] = await Promise.all([
      resolver.resolveCover(PLAIN_URL),
      resolver.resolveCover(PLAIN_URL),
    ]);
    expect(a).toEqual(b);
    expect(shots).toHaveLength(1);
  });

  it("degrades to null instead of rejecting when store reads fail", async () => {
    const { manager } = makeFakes();
    const { service } = makeFakeStore();
    const failingStore: CaptureStoreService = {
      ...service,
      get: () => Effect.fail({ _tag: "CaptureStoreError" } as never),
      getPageCover: () => Effect.fail({ _tag: "CaptureStoreError" } as never),
      save: () => Effect.fail({ _tag: "CaptureStoreError" } as never),
    };
    const resolver = makeResolver(
      failingStore,
      manager,
      () => Promise.resolve(null),
      () => Promise.resolve(okShot())
    );
    await expect(
      resolver.resolveCover("https://plain.example.com/err")
    ).resolves.toBeNull();
  });
});
