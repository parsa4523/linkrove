import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type {
  SensorBatchMessage,
  SensorCreatedMessage,
} from "@bookmark/extension-protocol";
import { describe, expect, it } from "vitest";

import {
  chunkOps,
  computeTreeHash,
  createSensorCore,
  flattenBookmarkTree,
  resolveAncestorOps,
} from "./bookmarks-sensor.ts";
import type {
  BrowserBookmarkNode,
  DebounceScheduler,
} from "./bookmarks-sensor.ts";

interface ScheduledTask {
  cancelled: boolean;
  delayMs: number;
  fire: () => void;
  runAt: number;
}

interface FakeScheduler extends DebounceScheduler {
  activeCount: () => number;
  advanceBy: (ms: number) => void;
}

const createFakeScheduler = (): FakeScheduler => {
  let now = 0;
  const tasks: ScheduledTask[] = [];

  return {
    activeCount: (): number => tasks.filter((task) => !task.cancelled).length,
    advanceBy: (ms: number): void => {
      const target = now + ms;
      while (true) {
        const due = tasks
          .filter((task) => !task.cancelled && task.runAt <= target)
          .toSorted((left, right) => left.runAt - right.runAt);
        const [next] = due;
        if (next === undefined) {
          break;
        }
        next.cancelled = true;
        now = next.runAt;
        next.fire();
      }
      now = target;
    },
    schedule: (delayMs: number, fire: () => void) => {
      const task: ScheduledTask = {
        cancelled: false,
        delayMs,
        fire,
        runAt: now + delayMs,
      };
      tasks.push(task);
      return () => {
        task.cancelled = true;
      };
    },
  };
};

const makeCollectionOp = (
  id: string,
  parentExternalId: string | null,
  title = id
): SensorCreatedMessage => ({
  _tag: "created",
  externalId: id,
  happenedAt: "2026-01-01T00:00:00.000Z",
  index: 0,
  parentExternalId,
  title,
  url: null,
});

const makeBookmarkOp = (
  id: string,
  parentExternalId: string | null,
  index = 0
): SensorCreatedMessage => ({
  _tag: "created",
  externalId: id,
  happenedAt: "2026-01-01T00:00:00.000Z",
  index,
  parentExternalId,
  title: `Bookmark ${id}`,
  url: `https://${id}.example`,
});

describe("flattenBookmarkTree", () => {
  it("skips synthetic root and separators, keeping pre-order parent-before-child", () => {
    const tree: BrowserBookmarkNode[] = [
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

describe("resolveAncestorOps", () => {
  it("stops at synthetic root nodes defined by parentId === undefined && url === undefined", async () => {
    const nodes = new Map<string, BrowserBookmarkNode>([
      ["custom-root", { id: "custom-root", title: "" }],
      ["bar", { id: "bar", index: 0, parentId: "custom-root", title: "Bar" }],
      ["sub", { id: "sub", index: 1, parentId: "bar", title: "Sub" }],
    ]);
    const getNodes = (id: string): Promise<readonly BrowserBookmarkNode[]> => {
      const found = nodes.get(id);
      return Promise.resolve(found === undefined ? [] : [found]);
    };

    const resolved = await resolveAncestorOps(
      "sub",
      "2026-01-01T00:00:00.000Z",
      getNodes
    );
    expect(resolved.parentExternalId).toBe("sub");
    expect(
      resolved.ancestors.map((op) => [op.externalId, op.parentExternalId])
    ).toEqual([
      ["bar", null],
      ["sub", "bar"],
    ]);

    const directUnderCustomRoot = await resolveAncestorOps(
      "custom-root",
      "2026-01-01T00:00:00.000Z",
      getNodes
    );
    expect(directUnderCustomRoot).toEqual({
      ancestors: [],
      parentExternalId: null,
    });
  });
});

describe("computeTreeHash & chunkOps", () => {
  it("computes deterministic hashes ignoring happenedAt", async () => {
    const tree: BrowserBookmarkNode[] = [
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
  });

  it("carries required ancestor collections into every chunk spanning a boundary", () => {
    const ops: SensorCreatedMessage[] = [
      makeCollectionOp("1", null, "Bookmarks Bar"),
      makeBookmarkOp("b1", "1", 0),
      makeBookmarkOp("b2", "1", 1),
    ];

    const chunks = chunkOps(ops, 2);
    expect(chunks.map((chunk) => chunk.map((op) => op.externalId))).toEqual([
      ["1", "b1"],
      ["1", "b2"],
    ]);
  });

  it("carries full nested ancestor chains in parent-before-child order across chunks", () => {
    const ops: SensorCreatedMessage[] = [
      makeCollectionOp("rootBar", null, "Bookmarks Bar"),
      makeCollectionOp("work", "rootBar", "Work"),
      makeCollectionOp("docs", "work", "Docs"),
      makeBookmarkOp("b1", "docs", 0),
      makeBookmarkOp("b2", "docs", 1),
      makeBookmarkOp("b3", "docs", 2),
      makeCollectionOp("personal", "rootBar", "Personal"),
      makeBookmarkOp("b4", "personal", 0),
    ];

    const chunks = chunkOps(ops, 4);
    expect(chunks.map((chunk) => chunk.map((op) => op.externalId))).toEqual([
      ["rootBar", "work", "docs", "b1"],
      ["rootBar", "work", "docs", "b2"],
      ["rootBar", "work", "docs", "b3"],
      ["rootBar", "personal", "b4"],
    ]);

    // Verify topological order inside every chunk: every parent appears before its child.
    for (const chunk of chunks) {
      const seen = new Set<string>();
      for (const op of chunk) {
        if (op.parentExternalId !== null) {
          expect(seen.has(op.parentExternalId)).toBe(true);
        }
        seen.add(op.externalId);
      }
    }
  });

  it("never splits a deeply nested bookmark from its ancestors even if depth exceeds chunkSize", () => {
    const ops: SensorCreatedMessage[] = [
      makeCollectionOp("c1", null),
      makeCollectionOp("c2", "c1"),
      makeCollectionOp("c3", "c2"),
      makeBookmarkOp("b1", "c3", 0),
      makeBookmarkOp("b2", "c3", 1),
    ];

    const chunks = chunkOps(ops, 2);
    expect(chunks.map((chunk) => chunk.map((op) => op.externalId))).toEqual([
      ["c1", "c2", "c3", "b1"],
      ["c1", "c2", "c3", "b2"],
    ]);
  });

  it("returns no chunks for collection-only trees without bookmarks", () => {
    const ops: SensorCreatedMessage[] = [
      makeCollectionOp("1", null),
      makeCollectionOp("2", "1"),
    ];
    expect(chunkOps(ops, 200)).toEqual([]);
  });
});

describe("createSensorCore", () => {
  it("uses true trailing debounce: resets timer on each event and deduplicates ancestors", () => {
    const batches: SensorBatchMessage[] = [];
    const scheduler = createFakeScheduler();
    let seq = 0;
    const core = createSensorCore({
      browser: () => "chrome",
      browserClientId: () => "client-1",
      debounceMs: 400,
      maxWaitMs: 2000,
      newBatchId: () => {
        seq += 1;
        return `batch-${String(seq)}`;
      },
      onBatch: (batch) => {
        batches.push(batch);
      },
      scheduler,
    });

    core.pushCreated([
      makeCollectionOp("f1", null, "Work"),
      makeBookmarkOp("b1", "f1", 0),
    ]);

    // Advance 300ms (< 400ms debounce): must not flush yet.
    scheduler.advanceBy(300);
    expect(batches).toHaveLength(0);

    // Push a second event: trailing debounce resets to 300 + 400 = 700ms.
    core.pushCreated([
      makeCollectionOp("f1", null, "Work"),
      makeBookmarkOp("b2", "f1", 1),
    ]);

    // Advance 200ms (total 500ms, past original 400ms): still must not flush!
    scheduler.advanceBy(200);
    expect(batches).toHaveLength(0);

    // Advance final 200ms (total 700ms): now trailing debounce fires once.
    scheduler.advanceBy(200);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.v).toBe(PROTOCOL_VERSION);
    expect(batches[0]?.ops.map((op) => op.externalId)).toEqual([
      "f1",
      "b1",
      "b2",
    ]);
    expect(scheduler.activeCount()).toBe(0);
  });

  it("flushes continuous bursts once maxWaitMs elapses", () => {
    const batches: SensorBatchMessage[] = [];
    const scheduler = createFakeScheduler();
    let seq = 0;
    const core = createSensorCore({
      browser: () => "chrome",
      browserClientId: () => "client-1",
      debounceMs: 400,
      maxWaitMs: 1000,
      newBatchId: () => {
        seq += 1;
        return `batch-${String(seq)}`;
      },
      onBatch: (batch) => {
        batches.push(batch);
      },
      scheduler,
    });

    // Push events every 300ms so trailing debounce alone would keep resetting forever.
    core.pushCreated([
      makeCollectionOp("f1", null),
      makeBookmarkOp("b1", "f1"),
    ]);
    scheduler.advanceBy(300);
    core.pushCreated([
      makeCollectionOp("f1", null),
      makeBookmarkOp("b2", "f1"),
    ]);
    scheduler.advanceBy(300);
    core.pushCreated([
      makeCollectionOp("f1", null),
      makeBookmarkOp("b3", "f1"),
    ]);
    scheduler.advanceBy(300);
    core.pushCreated([
      makeCollectionOp("f1", null),
      makeBookmarkOp("b4", "f1"),
    ]);
    expect(batches).toHaveLength(0);

    // Reaching 1000ms triggers maxWait flush.
    scheduler.advanceBy(100);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.ops.map((op) => op.externalId)).toEqual([
      "f1",
      "b1",
      "b2",
      "b3",
      "b4",
    ]);
    expect(scheduler.activeCount()).toBe(0);
  });

  it("chunks large live bursts with ancestors preserved in every emitted batch", () => {
    const batches: SensorBatchMessage[] = [];
    const scheduler = createFakeScheduler();
    let seq = 0;
    const core = createSensorCore({
      browser: () => "chrome",
      browserClientId: () => "client-1",
      chunkSize: 3,
      debounceMs: 400,
      maxWaitMs: 2000,
      newBatchId: () => {
        seq += 1;
        return `batch-${String(seq)}`;
      },
      onBatch: (batch) => {
        batches.push(batch);
      },
      scheduler,
    });

    core.pushCreated([
      makeCollectionOp("f1", null),
      makeBookmarkOp("b1", "f1", 0),
      makeBookmarkOp("b2", "f1", 1),
      makeBookmarkOp("b3", "f1", 2),
      makeBookmarkOp("b4", "f1", 3),
    ]);

    scheduler.advanceBy(400);
    expect(batches).toHaveLength(2);
    expect(batches[0]?.batchId).toBe("batch-1");
    expect(batches[0]?.ops.map((op) => op.externalId)).toEqual([
      "f1",
      "b1",
      "b2",
    ]);
    expect(batches[1]?.batchId).toBe("batch-2");
    expect(batches[1]?.ops.map((op) => op.externalId)).toEqual([
      "f1",
      "b3",
      "b4",
    ]);
  });
});
