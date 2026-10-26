import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type { SensorOp } from "@bookmark/extension-protocol";

import type { SensorBatchMessage } from "./wire-types.ts";

export interface ChangedEvent {
  externalId: string;
  title: string;
  url: string | null;
}

export interface CreatedEvent {
  externalId: string;
  index: number;
  parentExternalId: string | null;
  title: string;
  url: string | null;
}

export interface DebounceScheduler {
  delay: (delayMs: number, fire: () => void) => void;
}

export interface MovedEvent {
  externalId: string;
  index: number;
  parentExternalId: string | null;
}

export interface RemovedEvent {
  externalId: string;
}

export interface SensorDeps {
  /** Returns the paired client id, or null while unpaired (batches are dropped). */
  browserClientId: () => string | null;
  debounceMs: number;
  newBatchId: () => string;
  nowIso: () => string;
  onBatch: (batch: SensorBatchMessage) => void;
  scheduler: DebounceScheduler;
}

export interface SensorCore {
  changed: (event: ChangedEvent) => void;
  created: (event: CreatedEvent) => void;
  /** Builds and emits at most one batch; returns the emitted batches. */
  flush: () => SensorBatchMessage[];
  moved: (event: MovedEvent) => void;
  removed: (event: RemovedEvent) => void;
}

type CreatedOp = Extract<SensorOp, { _tag: "created" }>;
type MovedOp = Extract<SensorOp, { _tag: "moved" }>;
type RemovedOp = Extract<SensorOp, { _tag: "removed" }>;
type UpdatedOp = Extract<SensorOp, { _tag: "updated" }>;

interface PendingEntry {
  created: CreatedOp | null;
  moved: MovedOp | null;
  order: number;
  removed: RemovedOp | null;
  updated: UpdatedOp | null;
}

const coalesceEntry = (entry: PendingEntry): SensorOp[] => {
  if (entry.removed !== null) {
    // created+removed inside one window cancel out to nothing.
    if (entry.created !== null) {
      return [];
    }
    return [entry.removed];
  }
  const { created } = entry;
  if (created !== null) {
    const { moved } = entry;
    const { updated } = entry;
    const merged: CreatedOp = {
      _tag: "created",
      externalId: created.externalId,
      happenedAt:
        updated?.happenedAt ?? moved?.happenedAt ?? created.happenedAt,
      index: moved?.index ?? created.index,
      parentExternalId: moved?.parentExternalId ?? created.parentExternalId,
      title: updated?.title ?? created.title,
      url: updated?.url ?? created.url,
    };
    return [merged];
  }
  const ops: SensorOp[] = [];
  if (entry.updated !== null) {
    ops.push(entry.updated);
  }
  if (entry.moved !== null) {
    ops.push(entry.moved);
  }
  return ops;
};

/**
 * Browser-agnostic sensor core: records raw bookmark events, coalesces them
 * during a debounce window (per-id create/update/move collapse, create+remove
 * cancellation) and emits one SensorBatch per flush.
 */
export const createSensorCore = (deps: SensorDeps): SensorCore => {
  let armed = false;
  let nextOrder = 0;
  const pending = new Map<string, PendingEntry>();

  const entryFor = (externalId: string): PendingEntry => {
    const existing = pending.get(externalId);
    if (existing !== undefined) {
      return existing;
    }
    const entry: PendingEntry = {
      created: null,
      moved: null,
      order: nextOrder,
      removed: null,
      updated: null,
    };
    nextOrder += 1;
    pending.set(externalId, entry);
    return entry;
  };

  const flush = (): SensorBatchMessage[] => {
    armed = false;
    const ordered = [...pending.entries()].toSorted(
      (left, right) => left[1].order - right[1].order
    );
    pending.clear();
    nextOrder = 0;

    const browserClientId = deps.browserClientId();
    if (ordered.length === 0 || browserClientId === null) {
      return [];
    }

    const ops: SensorOp[] = [];
    for (const [, entry] of ordered) {
      for (const op of coalesceEntry(entry)) {
        ops.push(op);
      }
    }
    if (ops.length === 0) {
      return [];
    }

    const batch: SensorBatchMessage = {
      _tag: "sensorBatch",
      batchId: deps.newBatchId(),
      browserClientId,
      ops,
      v: PROTOCOL_VERSION,
    };
    deps.onBatch(batch);
    return [batch];
  };

  const arm = (): void => {
    if (armed) {
      return;
    }
    armed = true;
    deps.scheduler.delay(deps.debounceMs, () => {
      flush();
    });
  };

  return {
    changed: (event: ChangedEvent): void => {
      entryFor(event.externalId).updated = {
        _tag: "updated",
        externalId: event.externalId,
        happenedAt: deps.nowIso(),
        title: event.title,
        url: event.url,
      };
      arm();
    },
    created: (event: CreatedEvent): void => {
      entryFor(event.externalId).created = {
        _tag: "created",
        externalId: event.externalId,
        happenedAt: deps.nowIso(),
        index: event.index,
        parentExternalId: event.parentExternalId,
        title: event.title,
        url: event.url,
      };
      arm();
    },
    flush,
    moved: (event: MovedEvent): void => {
      entryFor(event.externalId).moved = {
        _tag: "moved",
        externalId: event.externalId,
        happenedAt: deps.nowIso(),
        index: event.index,
        parentExternalId: event.parentExternalId,
      };
      arm();
    },
    removed: (event: RemovedEvent): void => {
      entryFor(event.externalId).removed = {
        _tag: "removed",
        externalId: event.externalId,
        happenedAt: deps.nowIso(),
      };
      arm();
    },
  };
};
