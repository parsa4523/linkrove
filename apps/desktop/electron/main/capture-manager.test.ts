import { setTimeout as sleep } from "node:timers/promises";

import type {
  CaptureLookup,
  CaptureStoreService,
} from "@bookmark/server-core/capture-store";
import { Effect, Semaphore } from "effect";
import { describe, expect, it } from "vitest";

// CaptureManager tests: in-memory store fake + controllable fetch — store
// hits, failure TTLs, dedupe, semaphore, typed failure writes.
import { makeCaptureManager } from "./capture-manager";

const HASH = "c".repeat(64);
const URL_UNDER_TEST = "https://cdn.example.com/a.png";

interface FakeRow {
  readonly contentHash: string | null;
  readonly failedAt: number | null;
  readonly reason: string | null;
}

const makeFakeStore = () => {
  const rows = new Map<string, FakeRow>();
  const service: CaptureStoreService = {
    fail: (args) =>
      Effect.sync(() => {
        rows.set(args.remoteUrl, {
          contentHash: null,
          failedAt: args.nowMs,
          reason: args.reason,
        });
      }),
    get: (remoteUrl) =>
      Effect.sync(() => {
        const row = rows.get(remoteUrl);
        if (row === undefined) {
          return null;
        }
        if (row.contentHash !== null) {
          return {
            _tag: "captured",
            ref: `capture://b/${row.contentHash}.png`,
          } satisfies CaptureLookup;
        }
        if (row.reason !== null && row.failedAt !== null) {
          return {
            _tag: "failed",
            failedAt: row.failedAt,
            reason: row.reason,
          } satisfies CaptureLookup;
        }
        return null;
      }),
    getPageCover: () => Effect.sync(() => null),
    getSiteFavicon: () => Effect.sync(() => null),
    putPageCover: () => Effect.sync(() => {}),
    putSiteFavicon: () => Effect.sync(() => {}),
    save: (args) =>
      Effect.sync(() => {
        rows.set(args.remoteUrl, {
          contentHash: HASH,
          failedAt: null,
          reason: null,
        });
        return `capture://b/${HASH}.png`;
      }),
  };
  return { rows, service };
};

const OK_PNG = {
  _tag: "ok",
  bytes: Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48,
    0x44, 0x52, 0, 0, 0, 4, 0, 0, 0, 2, 8, 2, 0, 0, 0,
  ]),
  mime: "image/png",
} as const;

describe("makeCaptureManager", () => {
  const NOW = 1_700_000_000_000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  it("returns the store ref without fetching on a hit", async () => {
    const { rows, service } = makeFakeStore();
    rows.set(URL_UNDER_TEST, {
      contentHash: HASH,
      failedAt: null,
      reason: null,
    });
    let fetches = 0;
    const manager = makeCaptureManager({
      fetchBytes: () => {
        fetches += 1;
        return Promise.resolve(OK_PNG);
      },
      log: () => {},
      now: () => NOW,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });
    const ref = await manager.capture({
      byteCap: 1024,
      kind: "cover",
      remoteUrl: URL_UNDER_TEST,
    });
    expect(ref).toEqual({
      height: null,
      ref: `capture://b/${HASH}.png`,
      width: null,
    });
    expect(fetches).toBe(0);
  });

  it("suppresses refetch while a failure row is fresh", async () => {
    const { rows, service } = makeFakeStore();
    rows.set(URL_UNDER_TEST, {
      contentHash: null,
      failedAt: NOW,
      reason: "unreachable",
    });
    let fetches = 0;
    const manager = makeCaptureManager({
      fetchBytes: () => {
        fetches += 1;
        return Promise.resolve(OK_PNG);
      },
      log: () => {},
      now: () => NOW + DAY_MS - 1,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });
    const ref = await manager.capture({
      byteCap: 1024,
      kind: "cover",
      remoteUrl: URL_UNDER_TEST,
    });
    expect(ref).toBeNull();
    expect(fetches).toBe(0);
  });

  it("refetches after the failure TTL expires", async () => {
    const { rows, service } = makeFakeStore();
    rows.set(URL_UNDER_TEST, {
      contentHash: null,
      failedAt: NOW,
      reason: "unreachable",
    });
    let fetches = 0;
    const manager = makeCaptureManager({
      fetchBytes: () => {
        fetches += 1;
        return Promise.resolve(OK_PNG);
      },
      log: () => {},
      now: () => NOW + DAY_MS,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });
    const ref = await manager.capture({
      byteCap: 1024,
      kind: "cover",
      remoteUrl: URL_UNDER_TEST,
    });
    expect(ref).toEqual({
      height: 2,
      ref: `capture://b/${HASH}.png`,
      width: 4,
    });
    expect(fetches).toBe(1);
  });

  it("writes a typed failure row when the fetch is not an image", async () => {
    const { rows, service } = makeFakeStore();
    const manager = makeCaptureManager({
      fetchBytes: () => Promise.resolve({ _tag: "not-image" }),
      log: () => {},
      now: () => NOW,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });
    const ref = await manager.capture({
      byteCap: 1024,
      kind: "cover",
      remoteUrl: URL_UNDER_TEST,
    });
    expect(ref).toBeNull();
    expect(rows.get(URL_UNDER_TEST)?.reason).toBe("not-image");
  });

  it("dedupes concurrent captures of one URL into one fetch", async () => {
    const { service } = makeFakeStore();
    let fetches = 0;
    const manager = makeCaptureManager({
      fetchBytes: async () => {
        fetches += 1;
        await sleep(5);
        return OK_PNG;
      },
      log: () => {},
      now: () => NOW,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });
    const [a, b] = await Promise.all([
      manager.capture({
        byteCap: 1024,
        kind: "cover",
        remoteUrl: URL_UNDER_TEST,
      }),
      manager.capture({
        byteCap: 1024,
        kind: "cover",
        remoteUrl: URL_UNDER_TEST,
      }),
    ]);
    expect(a).toBe(b);
    expect(fetches).toBe(1);
  });

  it("separates concurrent icon and cover captures of one URL", async () => {
    const { service } = makeFakeStore();
    const seen: number[] = [];
    const manager = makeCaptureManager({
      fetchBytes: async (_url, byteCap) => {
        seen.push(byteCap);
        await sleep(5);
        return OK_PNG;
      },
      log: () => {},
      now: () => NOW,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });
    const [icon, cover] = await Promise.all([
      manager.capture({
        byteCap: 1024 * 1024,
        kind: "icon",
        remoteUrl: URL_UNDER_TEST,
      }),
      manager.capture({
        byteCap: 2 * 1024 * 1024,
        kind: "cover",
        remoteUrl: URL_UNDER_TEST,
      }),
    ]);
    expect(seen).toEqual([1024 * 1024, 2 * 1024 * 1024]);
    expect(icon).not.toBeNull();
    expect(cover).not.toBeNull();
    expect(icon).not.toBe(cover);
  });

  it("caps concurrent fetches at the semaphore permit count", async () => {
    const { service } = makeFakeStore();
    let inFetch = 0;
    let peak = 0;
    const manager = makeCaptureManager({
      fetchBytes: async () => {
        inFetch += 1;
        peak = Math.max(peak, inFetch);
        await sleep(5);
        inFetch -= 1;
        return OK_PNG;
      },
      log: () => {},
      now: () => NOW,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(2),
      store: service,
    });
    await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        manager.capture({
          byteCap: 1024,
          kind: "cover",
          remoteUrl: `https://cdn.example.com/${String(index)}.png`,
        })
      )
    );
    expect(peak).toBe(2);
  });

  it("rejects non-web urls with no fetch and no row", async () => {
    const { rows, service } = makeFakeStore();
    let fetches = 0;
    const manager = makeCaptureManager({
      fetchBytes: () => {
        fetches += 1;
        return Promise.resolve(OK_PNG);
      },
      log: () => {},
      now: () => NOW,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });
    const ref = await manager.capture({
      byteCap: 1024,
      kind: "icon",
      remoteUrl: "data:image/png;base64,xx",
    });
    expect(ref).toBeNull();
    expect(fetches).toBe(0);
    expect(rows.size).toBe(0);
  });

  it("does not let an icon oversized failure poison a cover request for the same URL", async () => {
    const { service } = makeFakeStore();
    let calls = 0;
    const manager = makeCaptureManager({
      fetchBytes: (_url, byteCap) => {
        calls += 1;
        return Promise.resolve(
          byteCap <= 1024 * 1024 ? { _tag: "oversized" } : OK_PNG
        );
      },
      log: () => {},
      now: () => NOW,
      run: Effect.runPromise,
      semaphore: Semaphore.makeUnsafe(4),
      store: service,
    });

    const iconResult = await manager.capture({
      byteCap: 1024 * 1024,
      kind: "icon",
      remoteUrl: URL_UNDER_TEST,
    });
    expect(iconResult).toBeNull();

    const coverResult = await manager.capture({
      byteCap: 2 * 1024 * 1024,
      kind: "cover",
      remoteUrl: URL_UNDER_TEST,
    });
    expect(coverResult).toEqual({
      height: 2,
      ref: `capture://b/${HASH}.png`,
      width: 4,
    });
    expect(calls).toBe(2);
  });
});
