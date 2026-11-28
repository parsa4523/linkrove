// Actuator: pushes canonical store state toward paired browser sources.
// Echo suppression: every pushed op records an echo-ledger hash at send time
// (contentHashKey for creates, remoteStateHashKey for updates/moves) so the
// ingest diff can drop the extension's apply-echo; acks commit the mapping
// row (keyed by the literal correlation key) so the durable mapping carries
// the same remote-state hash. Unacked batches are kept and re-sent when an
// extension reconnects; reconcileBrowsers is the durable safety net.
import type { MappingRow } from "@bookmark/ingest/diff";
import { makeMappingKey, mintMappingId } from "@bookmark/schema/ids";
import {
  bookmarks as bookmarkQueries,
  mappings as mappingQueries,
} from "@bookmark/schema/queries";
import { mappingUpsert, nowIso } from "@bookmark/schema/writes";

import { applyLibraryWrites } from "../evolu/apply";
import { collectionsAllIncludingTrashed } from "../evolu/queries";
import type { AppEvolu } from "../evolu/store";
import { buildNodePushOps } from "./actuator-ops";
import type { NodePushPlan, NodeRow, PushPending } from "./actuator-ops";
import type { ActuatorBatchMessage, OpAckMessage } from "./bridge";
import { bookmarkBridge } from "./bridge";
import { recordEcho } from "./echo-ledger";
import { asNodeId, ingestMappingsOf, liveNodesOf } from "./library";

export interface ActuatorTarget {
  browser: string;
  profile: string;
}

export interface PushOutcome {
  batchId: string | null;
  opCount: number;
}

interface SentBatch {
  readonly frame: ActuatorBatchMessage;
  readonly remaining: Set<string>;
  readonly sentAt: number;
  readonly target: ActuatorTarget;
}

const sentBatches = new Map<string, SentBatch>();
const pendingOps = new Map<string, PushPending>();

/** Unacked batches older than this stop re-sending on reconnects (their ops
 * are stale; reconcileBrowsers re-derives whatever still differs). */
const SENT_BATCH_TTL_MS = 10 * 60 * 1000;

/** Follow-up reconciles are deduplicated per target and short-delayed so a
 * whole batch of create acks converges into one re-push. */
const RECONCILE_DELAY_MS = 250;
const followUpTimers = new Map<string, ReturnType<typeof setTimeout>>();

const targetKey = (target: ActuatorTarget): string =>
  `${target.browser}:${target.profile}`;

const prefixOf = (target: ActuatorTarget): string =>
  `${target.browser}:${target.profile}:`;

const sendBatch = (
  target: ActuatorTarget,
  plan: NodePushPlan,
  clientId: string
): PushOutcome => {
  if (plan.ops.length === 0) {
    return { batchId: null, opCount: 0 };
  }
  const batchId = plan.pendings[0]?.batchId ?? crypto.randomUUID();
  const now = new Date();
  for (const pending of plan.pendings) {
    pendingOps.set(pending.opId, pending);
    if (pending.echoHash !== null) {
      recordEcho({
        browser: target.browser,
        hash: pending.echoHash,
        profile: target.profile,
        pushedAt: now,
      });
    }
  }
  const frame: ActuatorBatchMessage = {
    _tag: "actuatorBatch",
    batchId,
    ops: plan.ops,
    originClientId: clientId,
    v: 1,
  };
  sentBatches.set(batchId, {
    frame,
    remaining: new Set(plan.pendings.map((pending) => pending.opId)),
    sentAt: now.getTime(),
    target,
  });
  const send = async (): Promise<void> => {
    try {
      await bookmarkBridge().sendActuatorBatch(frame);
    } catch (error) {
      // Bridge unavailable (browser dev) or gateway send failed; the batch
      // stays in `sentBatches` and is re-sent on the next extension connect.
      console.error(
        `[bookmark-sync] actuator batch ${batchId} send failed:`,
        error
      );
    }
  };
  void send();
  return { batchId, opCount: plan.ops.length };
};

/** Live canonical rows (bookmark + collection merged) for one query pass. */
const liveNodes = async (evolu: AppEvolu): Promise<NodeRow[]> => {
  const [bookmarkRows, collectionRows] = await Promise.all([
    evolu.loadQuery(bookmarkQueries.allIncludingTrashed()),
    evolu.loadQuery(collectionsAllIncludingTrashed()),
  ]);
  return liveNodesOf(bookmarkRows, collectionRows);
};

const mappingsOf = async (evolu: AppEvolu): Promise<MappingRow[]> => {
  const rows = await evolu.loadQuery(mappingQueries.all());
  return ingestMappingsOf(rows);
};

/**
 * Pushes the given nodes toward one target source: creates for unmapped
 * nodes, updates/moves for mapped nodes whose remote-state hash diverges,
 * removes for mapped nodes that are no longer live (trash).
 */
export const pushNodes = async (
  evolu: AppEvolu,
  target: ActuatorTarget,
  nodeIds: readonly string[]
): Promise<PushOutcome> => {
  if (nodeIds.length === 0) {
    return { batchId: null, opCount: 0 };
  }
  const batchId = crypto.randomUUID();
  const plan = buildNodePushOps({
    batchId,
    liveRows: await liveNodes(evolu),
    mappings: await mappingsOf(evolu),
    nodeIds: [...nodeIds],
    prefix: prefixOf(target),
  });
  return sendBatch(target, plan, evolu.appOwner.id);
};

/**
 * Full reconciliation toward one target: creates for every unmapped live
 * row, updates/moves wherever the canonical remote-state hash diverges from
 * the mapping's stored hash. The durable safety net for lost pushes, ack
 * failures, and offline edits.
 */
export const reconcileBrowsers = async (
  evolu: AppEvolu,
  target: ActuatorTarget
): Promise<PushOutcome> => {
  const liveRows = await liveNodes(evolu);
  const batchId = crypto.randomUUID();
  const plan = buildNodePushOps({
    batchId,
    liveRows,
    mappings: await mappingsOf(evolu),
    nodeIds: liveRows.map((row) => row.id),
    prefix: prefixOf(target),
  });
  return sendBatch(target, plan, evolu.appOwner.id);
};

/** Re-sends every batch whose ops have not all been acked (reconnect path).
 * Batches past the TTL are dropped instead — the next full reconcile
 * re-derives whatever still differs, so unbounded retry queues cannot
 * accumulate across repeated offline sessions. */
export const flushUnackedBatches = (): void => {
  const now = Date.now();
  for (const [batchId, batch] of sentBatches) {
    if (now - batch.sentAt > SENT_BATCH_TTL_MS) {
      sentBatches.delete(batchId);
      continue;
    }
    const send = async (): Promise<void> => {
      try {
        await bookmarkBridge().sendActuatorBatch(batch.frame);
      } catch (error) {
        console.error(
          `[bookmark-sync] actuator batch ${batch.frame.batchId} re-send failed:`,
          error
        );
      }
    };
    void send();
  }
};

/** Test hook: clears all module-level push state. */
export const resetActuatorState = (): void => {
  sentBatches.clear();
  pendingOps.clear();
  for (const timer of followUpTimers.values()) {
    clearTimeout(timer);
  }
  followUpTimers.clear();
};

/**
 * Schedules one deferred reconcile for the target — after a create ack
 * mapped a new collection, its children (pushed at the bookmark bar) need one
 * follow-up pass to relocate. No-ops once hashes converge.
 */
const scheduleReconcile = (evolu: AppEvolu, target: ActuatorTarget): void => {
  const key = targetKey(target);
  const existing = followUpTimers.get(key);
  if (existing !== undefined) {
    clearTimeout(existing);
  }
  const timer = setTimeout(() => {
    followUpTimers.delete(key);
    void reconcileBrowsers(evolu, target);
  }, RECONCILE_DELAY_MS);
  followUpTimers.set(key, timer);
};

/**
 * Records an extension OpAck: upserts the mapping row (with the pushed
 * remote-state hash) so later ingest runs recognize the pushed state as a
 * stale echo; create acks additionally schedule a follow-up reconcile. The
 * upsert keys off the deterministic hash of the correlation key, so it
 * creates the row on a create ack and patches fields on later ones.
 */
export const handleOpAck = (evolu: AppEvolu, ack: OpAckMessage): void => {
  const pending = pendingOps.get(ack.opId);
  if (pending === undefined) {
    return;
  }
  pendingOps.delete(ack.opId);
  const batch = sentBatches.get(pending.batchId);
  const target = batch?.target;
  if (batch !== undefined) {
    batch.remaining.delete(ack.opId);
    if (batch.remaining.size === 0) {
      sentBatches.delete(pending.batchId);
    }
  }
  if (target === undefined) {
    return;
  }
  if (!ack.ok || ack.externalId === null) {
    // Failed or ambiguous (noop/duplicate) ack: the pending hash is not
    // committed, so reconcileBrowsers re-attempts the push later.
    return;
  }
  const key = makeMappingKey(target.browser, target.profile, ack.externalId);
  applyLibraryWrites(evolu, [
    mappingUpsert(mintMappingId(key), {
      key,
      lastPushedAt: nowIso(),
      lastPushedHash: pending.hash,
      lastSeenAt: nowIso(),
      nodeId: asNodeId(pending.nodeId),
      ...(pending.kind === "remove"
        ? { removedAt: nowIso() }
        : { removedAt: null }),
    }),
  ]);
  if (pending.kind === "create") {
    // A newly mapped collection/node may have landed at the bookmark bar with
    // children attached — one follow-up pass fixes positions.
    scheduleReconcile(evolu, target);
  }
};
