import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import { describe, expect, it } from "vitest";

import {
  chunkOps,
  computeTreeHash,
  createSensorCore,
  flattenBookmarkTree,
} from "./bookmarks-sensor.ts";
import type {
  BrowserBookmarkNodeLike,
  DebounceScheduler,
} from "./bookmarks-sensor.ts";
import type { SensorBatchMessage } from "./wire-types.ts";

interface FakeScheduler extends DebounceScheduler {
  fire: () => void;
  pendingCount: () => number;
}

const createFakeScheduler = (): FakeScheduler => {
  const fires: (() => void)[] = [];
  return {
    delay: (_delayMs: number, fire: () => void): void => {
      fires.push(fire);
    },
    fire: (): void => {
      const next = fires.shift();
      next?.();
    },
    pendingCount: (): number => fires.length,
  };
};

describe("flattenBookmarkTree", () => {
  it("skips synthetic root and separators, keeping pre-order parent-before-child", () => {
    const tree: BrowserBookmarkNodeLike[] = [
      {
        children: [
          {
            children: [
              { id: "sep", parentId: "1", type: "separator" },
              {
                children: [
                  {
                    id: "b1",
                    index: 0,
                    parentId: "f1",
                    title: "Docs",
                    url: "https://docs.example",
                  },
                ],
                id: "f1",
                index: 1,
                parentId: "1",
                title: "Work",
              },
            ],
            id: "1",
            index: 0,
            parentId: "0",
            title: "Bookmarks Bar",
          },
        ],
        id: "0",
        title: "",
      },
    ];

    const ops = flattenBookmarkTree(tree, "2026-01-01T00:00:00.000Z");
    expect(
      ops.map((op) => [op.externalId, op.parentExternalId, op.url])
    ).toEqual([
      ["1", null, null],
      ["f1", "1", null],
      ["b1", "f1", "https://docs.example"],
    ]);
  });
});

describe("computeTreeHash & chunkOps", () => {
  it("computes deterministic hashes ignoring happenedAt and chunks evenly", async () => {
    const tree: BrowserBookmarkNodeLike[] = [
      {
        children: [
          {
            children: [
              {
                id: "b1",
                index: 0,
                parentId: "1",
                title: "One",
                url: "https://one.example",
              },
              {
                id: "b2",
                index: 1,
                parentId: "1",
                title: "Two",
                url: "https://two.example",
              },
            ],
            id: "1",
            index: 0,
            parentId: "0",
            title: "Bar",
          },
        ],
        id: "0",
      },
    ];
    const opsA = flattenBookmarkTree(tree, "2026-01-01T00:00:00.000Z");
    const opsB = flattenBookmarkTree(tree, "2026-01-02T00:00:00.000Z");
    expect(await computeTreeHash(opsA)).toBe(await computeTreeHash(opsB));
    expect(chunkOps(opsA, 2).map((chunk) => chunk.length)).toEqual([2, 1]);
  });
});

describe("createSensorCore", () => {
  it("deduplicates repeated ancestor folders and emits one batch after debounce", () => {
    const batches: SensorBatchMessage[] = [];
    const scheduler = createFakeScheduler();
    const core = createSensorCore({
      browser: () => "chrome",
      browserClientId: () => "client-1",
      debounceMs: 400,
      newBatchId: () => "batch-1",
      onBatch: (batch) => {
        batches.push(batch);
      },
      scheduler,
    });

    core.pushCreated([
      {
        _tag: "created",
        externalId: "f1",
        happenedAt: "2026-01-01T00:00:00.000Z",
        index: 0,
        parentExternalId: null,
        title: "Work",
        url: null,
      },
      {
        _tag: "created",
        externalId: "b1",
        happenedAt: "2026-01-01T00:00:00.000Z",
        index: 0,
        parentExternalId: "f1",
        title: "One",
        url: "https://one.example",
      },
    ]);
    core.pushCreated([
      {
        _tag: "created",
        externalId: "f1",
        happenedAt: "2026-01-01T00:00:00.000Z",
        index: 0,
        parentExternalId: null,
        title: "Work",
        url: null,
      },
      {
        _tag: "created",
        externalId: "b2",
        happenedAt: "2026-01-01T00:00:00.000Z",
        index: 1,
        parentExternalId: "f1",
        title: "Two",
        url: "https://two.example",
      },
    ]);

    expect(scheduler.pendingCount()).toBe(1);
    scheduler.fire();

    expect(batches).toHaveLength(1);
    expect(batches[0]?.v).toBe(PROTOCOL_VERSION);
    expect(batches[0]?.ops.map((op) => op.externalId)).toEqual([
      "f1",
      "b1",
      "b2",
    ]);
  });
});
