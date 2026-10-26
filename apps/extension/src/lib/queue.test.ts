import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import { describe, expect, it } from "vitest";

import { createQueueSnapshot, enqueueBatch } from "./queue.ts";
import type { QueueLimits } from "./queue.ts";
import type { SensorBatchMessage } from "./wire-types.ts";

const makeBatch = (batchId: string, opCount: number): SensorBatchMessage => {
  const ops = Array.from({ length: opCount }, (_unused, opIndex) => ({
    _tag: "removed" as const,
    externalId: `n${String(opIndex)}`,
    happenedAt: "2026-01-01T00:00:00.000Z",
  }));
  return {
    _tag: "sensorBatch",
    batchId,
    browserClientId: "client-1",
    ops,
    v: PROTOCOL_VERSION,
  };
};

const enqueueMany = (
  queue: ReturnType<typeof createQueueSnapshot>,
  ids: string[],
  opCount: number,
  limits: QueueLimits
): ReturnType<typeof createQueueSnapshot> => {
  let current = queue;
  for (const id of ids) {
    current = enqueueBatch(current, makeBatch(id, opCount), limits);
  }
  return current;
};

describe("enqueueBatch bounds", () => {
  it("keeps the newest batches when the batch ceiling is exceeded", () => {
    const limits: QueueLimits = { maxBatches: 3, maxOps: 100 };
    const queue = enqueueMany(
      createQueueSnapshot(),
      ["b1", "b2", "b3", "b4", "b5"],
      1,
      limits
    );

    expect(queue.batches.map((batch) => batch.batchId)).toEqual([
      "b3",
      "b4",
      "b5",
    ]);
    expect(queue.degraded).toBe(true);
    expect(queue.droppedBatches).toBe(2);
  });

  it("drops oldest batches when the op ceiling is exceeded", () => {
    const limits: QueueLimits = { maxBatches: 10, maxOps: 4 };
    const queue = enqueueMany(
      createQueueSnapshot(),
      ["b1", "b2", "b3"],
      2,
      limits
    );

    expect(queue.batches.map((batch) => batch.batchId)).toEqual(["b2", "b3"]);
    expect(queue.degraded).toBe(true);
    expect(queue.droppedBatches).toBe(1);
  });

  it("stays clean while under capacity", () => {
    const limits: QueueLimits = { maxBatches: 5, maxOps: 10 };
    const queue = enqueueMany(createQueueSnapshot(), ["b1", "b2"], 2, limits);

    expect(queue.batches).toHaveLength(2);
    expect(queue.degraded).toBe(false);
    expect(queue.droppedBatches).toBe(0);
  });

  it("keeps the newest batch even when it alone exceeds the op ceiling", () => {
    const limits: QueueLimits = { maxBatches: 5, maxOps: 2 };
    const queue = enqueueMany(createQueueSnapshot(), ["b1"], 5, limits);

    expect(queue.batches.map((batch) => batch.batchId)).toEqual(["b1"]);
    expect(queue.degraded).toBe(false);
    expect(queue.droppedBatches).toBe(0);
  });

  it("never returns an empty queue while a newer batch exists", () => {
    const limits: QueueLimits = { maxBatches: 1, maxOps: 1 };
    const queue = enqueueMany(
      createQueueSnapshot(),
      ["b1", "b2", "b3"],
      1,
      limits
    );

    expect(queue.batches.map((batch) => batch.batchId)).toEqual(["b3"]);
    expect(queue.degraded).toBe(true);
    expect(queue.droppedBatches).toBe(2);
  });
});
