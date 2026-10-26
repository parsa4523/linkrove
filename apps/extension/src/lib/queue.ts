import type { SensorBatchMessage } from "./wire-types.ts";

/** Ceilings for the offline queue. */
export interface QueueLimits {
  maxBatches: number;
  maxOps: number;
}

export interface QueueSnapshot {
  batches: SensorBatchMessage[];
  degraded: boolean;
  droppedBatches: number;
}

/** Minimal key/value storage contract (storage.local shaped). */
export interface QueueStorage {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void>;
}

export const DEFAULT_QUEUE_LIMITS: QueueLimits = {
  maxBatches: 200,
  maxOps: 2000,
};

export const createQueueSnapshot = (): QueueSnapshot => ({
  batches: [],
  degraded: false,
  droppedBatches: 0,
});

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSensorBatch = (value: unknown): value is SensorBatchMessage => {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.batchId === "string" &&
    typeof value.browserClientId === "string" &&
    Array.isArray(value.ops)
  );
};

const totalOps = (batches: SensorBatchMessage[]): number =>
  batches.reduce((sum, batch) => sum + batch.ops.length, 0);

const parseSnapshot = (raw: unknown): QueueSnapshot => {
  if (!isRecord(raw)) {
    return createQueueSnapshot();
  }
  const batches = Array.isArray(raw.batches)
    ? raw.batches.filter(isSensorBatch)
    : [];
  const degraded = raw.degraded === true;
  const droppedBatches =
    typeof raw.droppedBatches === "number" ? raw.droppedBatches : 0;
  return { batches, degraded, droppedBatches };
};

/**
 * Pure enqueue with drop-oldest bounding: keeps the newest batch even when it
 * alone exceeds the op ceiling, flagging the queue degraded on any drop.
 */
export const enqueueBatch = (
  queue: QueueSnapshot,
  batch: SensorBatchMessage,
  limits: QueueLimits
): QueueSnapshot => {
  let batches = [...queue.batches, batch];
  let { droppedBatches } = queue;

  const overLimit = (): boolean =>
    batches.length > limits.maxBatches || totalOps(batches) > limits.maxOps;

  while (batches.length > 1 && overLimit()) {
    batches = batches.slice(1);
    droppedBatches += 1;
  }

  const degraded = queue.degraded || droppedBatches > queue.droppedBatches;
  return { batches, degraded, droppedBatches };
};

/**
 * Bounded queue of sensor batches persisted to storage.local. Batches stay
 * queued until they are acknowledged by the gateway, so a reconnect with a gap
 * can replay everything the server is missing.
 */
export class BatchQueue {
  private readonly limits: QueueLimits;
  private snapshot: QueueSnapshot;
  private readonly storage: QueueStorage;
  private readonly storageKey: string;

  constructor(args: {
    limits: QueueLimits;
    storage: QueueStorage;
    storageKey: string;
  }) {
    this.limits = args.limits;
    this.snapshot = createQueueSnapshot();
    this.storage = args.storage;
    this.storageKey = args.storageKey;
  }

  get state(): QueueSnapshot {
    return this.snapshot;
  }

  async load(): Promise<void> {
    const raw: unknown = await this.storage.get(this.storageKey);
    this.snapshot = parseSnapshot(raw);
  }

  peekOldest(): SensorBatchMessage | null {
    return this.snapshot.batches[0] ?? null;
  }

  async enqueue(batch: SensorBatchMessage): Promise<void> {
    this.snapshot = enqueueBatch(this.snapshot, batch, this.limits);
    await this.persist();
  }

  async removeBatch(batchId: string): Promise<SensorBatchMessage | null> {
    const found = this.snapshot.batches.find(
      (batch) => batch.batchId === batchId
    );
    if (found === undefined) {
      return null;
    }
    this.snapshot = {
      ...this.snapshot,
      batches: this.snapshot.batches.filter(
        (batch) => batch.batchId !== batchId
      ),
    };
    await this.persist();
    return found;
  }

  async takeOldest(): Promise<SensorBatchMessage | null> {
    const oldest = this.peekOldest();
    if (oldest === null) {
      return null;
    }
    this.snapshot = {
      ...this.snapshot,
      batches: this.snapshot.batches.slice(1),
    };
    await this.persist();
    return oldest;
  }

  private async persist(): Promise<void> {
    await this.storage.set(this.storageKey, {
      batches: this.snapshot.batches,
      degraded: this.snapshot.degraded,
      droppedBatches: this.snapshot.droppedBatches,
    });
  }
}
