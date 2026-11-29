import { setTimeout as sleep } from "node:timers/promises";

import type { PageMetadata } from "@bookmark/extension-protocol";
import type {
  CaptureStoreService,
  SiteFaviconHit,
} from "@bookmark/server-core/capture-store";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import type { CaptureManager, CaptureRequest } from "./capture-manager";
import { makeFaviconResolver } from "./favicon-resolver";

const ICON_REF = `capture://b/${"e".repeat(64)}.svg`;
const NOW = 1_700_000_000_000;

const makeFakeStore = () => {
  const favicons = new Map<string, SiteFaviconHit>();
  const pins: { contentHash: string; host: string; remoteUrl: string }[] = [];
  const service: CaptureStoreService = {
    fail: () => Effect.sync(() => {}),
    get: () => Effect.sync(() => null),
    getPageCover: () => Effect.sync(() => null),
    getSiteFavicon: (host) => Effect.sync(() => favicons.get(host) ?? null),
    putPageCover: () => Effect.sync(() => {}),
    putSiteFavicon: (args) =>
      Effect.sync(() => {
        favicons.set(args.host, {
          host: args.host,
          ref: ICON_REF,
          remoteUrl: args.remoteUrl,
        });
        pins.push({
          contentHash: args.contentHash,
          host: args.host,
          remoteUrl: args.remoteUrl,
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
          return Promise.resolve({ height: 16, ref: ICON_REF, width: 16 });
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

  it("serves a site_favicon hit without fetching", async () => {
    const { favicons, pins, service } = makeFakeStore();
    favicons.set("github.com", {
      host: "github.com",
      ref: ICON_REF,
      remoteUrl: "https://github.com/favicon.svg",
    });
    const captures: CaptureRequest[] = [];
    const resolver = makeFaviconResolver({
      log: () => {},
      manager: {
        capture: (request) => {
          captures.push(request);
          return Promise.resolve({ height: 16, ref: ICON_REF, width: 16 });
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

  it("falls back through metadata logo → origin /favicon.ico → ddg and pins winner", async () => {
    const { pins, service } = makeFakeStore();
    const attempted: string[] = [];
    const manager: CaptureManager = {
      capture: (request) => {
        attempted.push(request.remoteUrl);
        if (
          request.remoteUrl ===
          "https://icons.duckduckgo.com/ip3/sub.example.com.ico"
        ) {
          return Promise.resolve({ height: 16, ref: ICON_REF, width: 16 });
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
      "https://sub.example.com/favicon.ico",
      "https://icons.duckduckgo.com/ip3/sub.example.com.ico",
    ]);
    expect(pins).toEqual([
      {
        contentHash: "e".repeat(64),
        host: "sub.example.com",
        remoteUrl: "https://icons.duckduckgo.com/ip3/sub.example.com.ico",
      },
    ]);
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
          return { height: 16, ref: ICON_REF, width: 16 };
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
});
