// Actuator (phase-3 scaffold): pushes locally-authored bookmark changes toward
// paired browser sources. Echo suppression: every pushed create is recorded in
// the echo ledger immediately (contentHashKey + pushedAt), and once the
// extension acks with an externalId a mappingUpserted event is committed so
// the durable mapping row carries the same hash. Full two-way sync lands in
// phase 4 — the ingest path (diff-apply) is the phase-3 priority.
import { contentHashKey } from "@bookmark/extension-protocol";
import type { ActuatorOp } from "@bookmark/extension-protocol";
import type { MappingRow } from "@bookmark/ingest/diff";
import { makeMappingId, newId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import {
  bookmarks as bookmarkQueries,
  mappings as mappingQueries,
} from "@bookmark/schema/queries";

import type { AppStore } from "../livestore/store";
import type { OpAckMessage } from "./bridge";
import { bookmarkBridge } from "./bridge";
import { recordEcho } from "./echo-ledger";

export interface ActuatorTarget {
  browser: string;
  profile: string;
}

export interface PushOutcome {
  batchId: string | null;
  opCount: number;
}

interface PendingOp {
  batchId: string;
  hash: string;
  nodeId: string;
}

const batchTargets = new Map<string, ActuatorTarget>();
const pendingOps = new Map<string, PendingOp>();

/** External id of a node's mapping under one target source, if mapped. */
const parentExternalIdOf = (
  mappingRows: readonly MappingRow[],
  nodeId: string | null,
  prefix: string
): string | null => {
  if (nodeId === null) {
    return null;
  }
  const forNode = mappingRows.find(
    (row) => row.nodeId === nodeId && row.id.startsWith(prefix)
  );
  return forNode === undefined ? null : forNode.id.slice(prefix.length);
};

/**
 * Builds create ops for this machine's own bookmark rows toward `target` and
 * sends one actuator batch. Returns the number of ops pushed (0 = no-op).
 */
export const pushNodeUpserts = (
  store: AppStore,
  target: ActuatorTarget
): PushOutcome => {
  const { clientId } = store;
  const rows = store.query(bookmarkQueries.tree());
  const mappingRows: readonly MappingRow[] = store.query(mappingQueries.all());
  const prefix = `${target.browser}:${target.profile}:`;
  const localRows = rows.filter(
    (row) => row.originClientId === clientId && row.kind === "bookmark"
  );
  const batchId = newId("batch");
  const nextIndexByParent = new Map<string, number>();
  let opCount = 0;
  const ops: ActuatorOp[] = [];
  for (const row of localRows) {
    if (row.url === null) {
      continue;
    }
    const parentKey = row.parentId ?? "";
    const index = nextIndexByParent.get(parentKey) ?? 0;
    nextIndexByParent.set(parentKey, index + 1);
    const hash = contentHashKey(row.title, row.url);
    const opId = newId("op");
    ops.push({
      _tag: "create",
      index,
      opId,
      parentExternalId: parentExternalIdOf(mappingRows, row.parentId, prefix),
      title: row.title,
      url: row.url,
    });
    pendingOps.set(opId, { batchId, hash, nodeId: row.id });
    recordEcho({
      browser: target.browser,
      hash,
      profile: target.profile,
      pushedAt: new Date(),
    });
    opCount += 1;
  }
  if (opCount === 0) {
    return { batchId: null, opCount: 0 };
  }
  batchTargets.set(batchId, target);
  const send = async (): Promise<void> => {
    try {
      await bookmarkBridge().sendActuatorBatch({
        _tag: "actuatorBatch",
        batchId,
        ops,
        originClientId: clientId,
        v: 1,
      });
    } catch (error) {
      // Bridge unavailable (browser dev) or gateway send failed.
      console.error(
        `[bookmark-sync] actuator batch ${batchId} send failed:`,
        error
      );
    }
  };
  void send();
  return { batchId, opCount };
};

/**
 * Records an extension OpAck: commits mappingUpserted (with the pushed hash)
 * so later ingest runs of the same content are suppressed by the ledger.
 */
export const handleOpAck = (store: AppStore, ack: OpAckMessage): void => {
  const pending = pendingOps.get(ack.opId);
  if (pending === undefined) {
    return;
  }
  pendingOps.delete(ack.opId);
  if (!ack.ok || ack.externalId === null) {
    return;
  }
  const target = batchTargets.get(pending.batchId);
  if (target === undefined) {
    return;
  }
  const now = new Date();
  store.commit(
    events.mappingUpserted({
      lastPushedAt: now,
      lastPushedHash: pending.hash,
      lastSeenAt: now,
      mappingId: makeMappingId(target.browser, target.profile, ack.externalId),
      nodeId: pending.nodeId,
      removedAt: null,
    })
  );
};
