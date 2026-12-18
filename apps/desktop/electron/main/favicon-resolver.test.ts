import { setTimeout as sleep } from "node:timers/promises";

import type { PageMetadata } from "@linkrove/extension-protocol";
import type {
  CaptureStoreService,
  SiteFaviconHit,
} from "@linkrove/server-core/capture-store";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import type { CaptureManager, CaptureRequest } from "./capture-manager";
import { FAVICON_QUALITY_TIER, makeFaviconResolver } from "./favicon-resolver";

const ICON_REF = `capture://b/${"e".repeat(64)}.svg`;
const LOW_RES_REF = `capture://b/${"1".repeat(64)}.ico`;
const HIGH_RES_REF = `capture://b/${"2".repeat(64)}.png`;
const NOW = 1_700_000_000_000;

const makeFakeStore = () => {
  const favicons = new Map<string, SiteFaviconHit>();
  const pins: {
    contentHash: string;
    host: string;
    remoteUrl: string;
    tier: number;
  }[] = [];
  const service: CaptureStoreService = {
    fail: () => Effect.sync(() => {}),
    get: () => Effect.sync(() => null),
    getPageCover: () => Effect.sync(() => null),
    getSiteFavicon: (host) => Effect.sync(() => favicons.get(host) ?? null),
    putPageCover: () => Effect.sync(() => {}),
    putSiteFavicon: (args) =>
      Effect.sync(() => {
        const tier = args.tier ?? 0;
        favicons.set(args.host, {
          host: args.host,
          ref: ICON_REF,
          remoteUrl: args.remoteUrl,
          tier,
        });
        pins.push({
          contentHash: args.contentHash,
          host: args.host,
          remoteUrl: args.remoteUrl,
          tier,
        });
      }),
    save: () => Effect.sync(() => ICON_REF),
  };
  return { favicons, pins, service };
};

describe("makeFaviconResolver", () => {
  it("returns null for an empty host", async () => {
    const { service } = makeFakeStore();
    const captures: CaptureRequest[] = [];
    const resolver = makeFaviconResolver({
      log: () => {},
      manager: {
        capture: (request) => {
          captures.push(request);
          return Promise.resolve({ height: 32, ref: ICON_REF, width: 32 });
        },
        fail: () => Promise.resolve(),
      },
      metadata: () => Promise.resolve(null),
      now: () => NOW,
      run: Effect.runPromise,
      store: service,
    });
    await expect(resolver.resolveFavicon({ host: "  " })).resolves.toBeNull();
    expect(captures).toHaveLength(0);
  });

  it("serves a current-tier site_favicon hit without fetching", async () => {
    const { favicons, pins, service } = makeFakeStore();
    favicons.set("github.com", {
      host: "github.com",
      ref: ICON_REF,
      remoteUrl: "https://github.com/favicon.svg",
      tier: FAVICON_QUALITY_TIER,
    });
    const captures: CaptureRequest[] = [];
    const resolver = makeFaviconResolver({
      log: () => {},
      manager: {
        capture: (request) => {
          captures.push(request);
          return Promise.resolve({ height: 32, ref: ICON_REF, width: 32 });
        },
        fail: () => Promise.resolve(),
      },
      metadata: () => Promise.resolve(null),
      now: () => NOW,
      run: Effect.runPromise,
      store: service,
    });
    await expect(
      resolver.resolveFavicon({
        host: "www.github.com",
        pageUrl: "https://github.com/effect-ts/effect",
      })
    ).resolves.toBe(ICON_REF);
    expect(captures).toHaveLength(0);
    expect(pins).toHaveLength(0);
  });

  it("upgrades a tiny 16x16 logo hit when apple-touch-icon.png is available", async () => {
    const { pins, service } = makeFakeStore();
    const attempted: string[] = [];
    const manager: CaptureManager = {
      capture: (request) => {
        attempted.push(request.remoteUrl);
        if (request.remoteUrl === "https://sub.example.com/favicon-16.ico") {
          return Promise.resolve({ height: 16, ref: LOW_RES_REF, width: 16 });
        }
        if (
          request.remoteUrl === "https://sub.example.com/apple-touch-icon.png"
        ) {
          return Promise.resolve({
            height: 180,
            ref: HIGH_RES_REF,
            width: 180,
          });
        }
        return Promise.resolve(null);
      },
      fail: () => Promise.resolve(),
    };
    const meta: PageMetadata = {
      description: null,
      image: null,
      logo: "https://sub.example.com/favicon-16.ico",
      title: null,
    };
    const resolver = makeFaviconResolver({
      log: () => {},
      manager,
      metadata: () => Promise.resolve(meta),
      now: () => NOW,
      run: Effect.runPromise,
      store: service,
    });
    const ref = await resolver.resolveFavicon({
      host: "sub.example.com",
      pageUrl: "https://sub.example.com/docs/intro",
    });
    expect(ref).toBe(HIGH_RES_REF);
    expect(attempted).toEqual([
      "https://sub.example.com/favicon-16.ico",
      "https://sub.example.com/apple-touch-icon.png",
    ]);
    expect(pins).toEqual([
      {
        contentHash: "2".repeat(64),
        host: "sub.example.com",
        remoteUrl: "https://sub.example.com/apple-touch-icon.png",
        tier: FAVICON_QUALITY_TIER,
      },
    ]);
  });

  it("falls back through high-res probes to ddg and pins winner", async () => {
    const { pins, service } = makeFakeStore();
    const attempted: string[] = [];
    const manager: CaptureManager = {
      capture: (request) => {
        attempted.push(request.remoteUrl);
        if (
          request.remoteUrl ===
          "https://icons.duckduckgo.com/ip3/sub.example.com.ico"
        ) {
          return Promise.resolve({ height: 32, ref: ICON_REF, width: 32 });
        }
        return Promise.resolve(null);
      },
      fail: () => Promise.resolve(),
    };
    const meta: PageMetadata = {
      description: null,
      image: null,
      logo: "https://cdn.example.com/broken.png",
      title: null,
    };
    const resolver = makeFaviconResolver({
      log: () => {},
      manager,
      metadata: () => Promise.resolve(meta),
      now: () => NOW,
      run: Effect.runPromise,
      store: service,
    });
    const ref = await resolver.resolveFavicon({
      host: "sub.example.com",
      pageUrl: "https://sub.example.com/docs/intro",
    });
    expect(ref).toBe(ICON_REF);
    expect(attempted).toEqual([
      "https://cdn.example.com/broken.png",
      "https://sub.example.com/apple-touch-icon.png",
      "https://sub.example.com/favicon.svg",
      "https://sub.example.com/favicon.png",
      "https://sub.example.com/favicon.ico",
      "https://icons.duckduckgo.com/ip3/sub.example.com.ico",
    ]);
    expect(pins[0]?.remoteUrl).toBe(
      "https://icons.duckduckgo.com/ip3/sub.example.com.ico"
    );
  });

  it("dedupes concurrent asks for the same host", async () => {
    const { service } = makeFakeStore();
    let captureCalls = 0;
    const resolver = makeFaviconResolver({
      log: () => {},
      manager: {
        capture: async () => {
          captureCalls += 1;
          await sleep(10);
          return { height: 64, ref: ICON_REF, width: 64 };
        },
        fail: () => Promise.resolve(),
      },
      metadata: () => Promise.resolve(null),
      now: () => NOW,
      run: Effect.runPromise,
      store: service,
    });
    const [a, b] = await Promise.all([
      resolver.resolveFavicon({
        host: "example.com",
        pageUrl: "https://example.com/1",
      }),
      resolver.resolveFavicon({
        host: "www.example.com",
        pageUrl: "https://example.com/2",
      }),
    ]);
    expect(a).toBe(ICON_REF);
    expect(b).toBe(ICON_REF);
    expect(captureCalls).toBe(1);
  });

  it("rejects malformed, path-injected, port, or private hosts without fetching", async () => {
    const { service } = makeFakeStore();
    const captures: CaptureRequest[] = [];
    const resolver = makeFaviconResolver({
      log: () => {},
      manager: {
        capture: (request) => {
          captures.push(request);
          return Promise.resolve({ height: 32, ref: ICON_REF, width: 32 });
        },
        fail: () => Promise.resolve(),
      },
      metadata: () => Promise.resolve(null),
      now: () => NOW,
      run: Effect.runPromise,
      store: service,
    });

    for (const badHost of [
      "evil.com/path",
      "evil.com:8080",
      "evil.com?x=1",
      "../etc/passwd",
      "localhost",
      "127.0.0.1",
      "internal.local",
    ]) {
      // oxlint-disable-next-line no-await-in-loop
      await expect(
        resolver.resolveFavicon({ host: badHost })
      ).resolves.toBeNull();
    }
    expect(captures).toHaveLength(0);
  });

  it("does not let a cached .ico with null dims short-circuit a higher-tier crisp icon", async () => {
    const { service } = makeFakeStore();
    const attempted: string[] = [];
    const resolver = makeFaviconResolver({
      log: () => {},
      manager: {
        capture: (request) => {
          attempted.push(request.remoteUrl);
          if (request.remoteUrl === "https://site.example.com/favicon.ico") {
            return Promise.resolve({
              height: null,
              ref: LOW_RES_REF,
              width: null,
            });
          }
          if (
            request.remoteUrl ===
            "https://site.example.com/apple-touch-icon.png"
          ) {
            return Promise.resolve({
              height: 180,
              ref: HIGH_RES_REF,
              width: 180,
            });
          }
          return Promise.resolve(null);
        },
        fail: () => Promise.resolve(),
      },
      metadata: () => Promise.resolve(null),
      now: () => NOW,
      run: Effect.runPromise,
      store: service,
    });

    const ref = await resolver.resolveFavicon({
      host: "site.example.com",
      logoUrl: "https://site.example.com/favicon.ico",
      pageUrl: "https://site.example.com/",
    });
    expect(ref).toBe(HIGH_RES_REF);
    expect(attempted).toEqual([
      "https://site.example.com/favicon.ico",
      "https://site.example.com/apple-touch-icon.png",
    ]);
  });
});
