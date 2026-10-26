import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import { describe, expect, it } from "vitest";

import { createSensorCore } from "./bookmarks-sensor.ts";
import type { DebounceScheduler, SensorDeps } from "./bookmarks-sensor.ts";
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
      const fire = fires.shift();
      fire?.();
    },
    pendingCount: (): number => fires.length,
  };
};

interface Harness {
  batches: SensorBatchMessage[];
  core: ReturnType<typeof createSensorCore>;
  scheduler: FakeScheduler;
}

const createHarness = (clientId: string | null = "client-1"): Harness => {
  const batches: SensorBatchMessage[] = [];
  const scheduler = createFakeScheduler();
  let batchCounter = 0;
  const deps: SensorDeps = {
    browserClientId: () => clientId,
    debounceMs: 500,
    newBatchId: (): string => {
      batchCounter += 1;
      return `batch-${String(batchCounter)}`;
    },
    nowIso: (): string => "2026-01-01T00:00:00.000Z",
    onBatch: (batch): void => {
      batches.push(batch);
    },
    scheduler,
  };
  return { batches, core: createSensorCore(deps), scheduler };
};

describe("createSensorCore debounce coalescing", () => {
  it("arms the debounce timer once for a burst of events", () => {
    const { core, scheduler } = createHarness();

    core.created({
      externalId: "1",
      index: 0,
      parentExternalId: "1",
      title: "a",
      url: "https://a",
    });
    core.created({
      externalId: "2",
      index: 1,
      parentExternalId: "1",
      title: "b",
      url: "https://b",
    });
    core.changed({ externalId: "1", title: "a2", url: "https://a" });
    core.moved({ externalId: "2", index: 2, parentExternalId: "1" });

    expect(scheduler.pendingCount()).toBe(1);
  });

  it("emits one batch with per-id coalesced ops after the window", () => {
    const { batches, core, scheduler } = createHarness();

    core.created({
      externalId: "1",
      index: 0,
      parentExternalId: "1",
      title: "a",
      url: "https://a",
    });
    core.changed({ externalId: "1", title: "a2", url: "https://a" });
    core.created({
      externalId: "2",
      index: 1,
      parentExternalId: "1",
      title: "b",
      url: "https://b",
    });
    core.moved({ externalId: "2", index: 3, parentExternalId: "2" });
    scheduler.fire();

    expect(batches).toHaveLength(1);
    const [batch] = batches;
    if (batch === undefined) {
      throw new Error("expected a batch");
    }
    expect(batch.batchId).toBe("batch-1");
    expect(batch.browserClientId).toBe("client-1");
    expect(batch.v).toBe(PROTOCOL_VERSION);
    expect(batch.ops.map((op) => op._tag)).toEqual(["created", "created"]);
    const [first, second] = batch.ops;
    if (first?._tag !== "created") {
      throw new Error("expected created op");
    }
    expect(first.externalId).toBe("1");
    expect(first.title).toBe("a2");
    if (second?._tag !== "created") {
      throw new Error("expected created op");
    }
    expect(second.index).toBe(3);
    expect(second.parentExternalId).toBe("2");
  });

  it("cancels created-then-removed inside one window", () => {
    const { batches, core } = createHarness();

    core.created({
      externalId: "1",
      index: 0,
      parentExternalId: "1",
      title: "a",
      url: "https://a",
    });
    core.removed({ externalId: "1" });
    const emitted = core.flush();

    expect(batches).toHaveLength(0);
    expect(emitted).toHaveLength(0);
  });

  it("emits standalone removals", () => {
    const { batches, core, scheduler } = createHarness();

    core.removed({ externalId: "9" });
    scheduler.fire();

    expect(batches).toHaveLength(1);
    const [batch] = batches;
    if (batch === undefined) {
      throw new Error("expected a batch");
    }
    expect(batch.ops.map((op) => op._tag)).toEqual(["removed"]);
    const [only] = batch.ops;
    if (only?._tag !== "removed") {
      throw new Error("expected removed op");
    }
    expect(only.externalId).toBe("9");
  });

  it("merges a follow-up move into the created op", () => {
    const { batches, core, scheduler } = createHarness();

    core.created({
      externalId: "1",
      index: 0,
      parentExternalId: "1",
      title: "a",
      url: "https://a",
    });
    core.moved({ externalId: "1", index: 4, parentExternalId: "2" });
    scheduler.fire();

    expect(batches).toHaveLength(1);
    const [batch] = batches;
    if (batch === undefined) {
      throw new Error("expected a batch");
    }
    expect(batch.ops.map((op) => op._tag)).toEqual(["created"]);
    const [only] = batch.ops;
    if (only?._tag !== "created") {
      throw new Error("expected created op");
    }
    expect(only.index).toBe(4);
    expect(only.parentExternalId).toBe("2");
  });

  it("emits update-then-move in order for pre-existing nodes", () => {
    const { batches, core, scheduler } = createHarness();

    core.changed({ externalId: "1", title: "new", url: null });
    core.moved({ externalId: "1", index: 2, parentExternalId: null });
    scheduler.fire();

    expect(batches).toHaveLength(1);
    const [batch] = batches;
    if (batch === undefined) {
      throw new Error("expected a batch");
    }
    expect(batch.ops.map((op) => op._tag)).toEqual(["updated", "moved"]);
  });

  it("drops pending events while unpaired and emits nothing", () => {
    const { batches, core, scheduler } = createHarness(null);

    core.created({
      externalId: "1",
      index: 0,
      parentExternalId: "1",
      title: "a",
      url: "https://a",
    });
    core.removed({ externalId: "2" });
    scheduler.fire();

    expect(batches).toHaveLength(0);
  });

  it("preserves first-appearance order across ids", () => {
    const { batches, core, scheduler } = createHarness();

    core.changed({ externalId: "z", title: "z", url: null });
    core.changed({ externalId: "a", title: "a", url: null });
    scheduler.fire();

    expect(batches).toHaveLength(1);
    const [batch] = batches;
    if (batch === undefined) {
      throw new Error("expected a batch");
    }
    expect(
      batch.ops.map((op) => (op._tag === "removed" ? "" : op.externalId))
    ).toEqual(["z", "a"]);
  });
});
