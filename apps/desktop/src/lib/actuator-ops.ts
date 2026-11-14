// Pure actuator-op builders: turn canonical node rows + mapping rows into
// wire ops for one target source. Store-free and unit-testable; the desktop
// actuator (actuator.ts) supplies store state and sends the resulting batch.
import type { ActuatorOp } from "@bookmark/extension-protocol";
import {
  contentHashKey,
  remoteStateHashKey,
} from "@bookmark/extension-protocol";
import type { MappingRow } from "@bookmark/ingest/diff";
import { newId } from "@bookmark/schema/ids";

/** Minimal node row the builders need (subset of the `nodes` table). */
export interface NodeRow {
  readonly deletedAt: Date | null;
  readonly id: string;
  readonly kind: string;
  readonly orderKey: string;
  readonly parentId: string | null;
  readonly title: string;
  readonly url: string | null;
}

/** One op awaiting its OpAck, kept until the extension confirms or fails. */
export interface PushPending {
  readonly batchId: string;
  /**
   * Content-hash recorded in the in-memory echo ledger at send time
   * (contentHashKey for creates, remoteStateHashKey for updates/moves);
   * null (removes) records nothing.
   */
  readonly echoHash: string | null;
  /** Remote-state hash the ack should commit into the mapping row. */
  readonly hash: string | null;
  readonly kind: "create" | "move" | "remove" | "update";
  readonly nodeId: string;
  readonly opId: string;
}

export interface NodePushPlan {
  readonly ops: ActuatorOp[];
  readonly pendings: PushPending[];
}

export interface BuildNodePushOpsInput {
  readonly batchId: string;
  /** Live rows of the canonical store (trashed rows are absent). */
  readonly liveRows: readonly NodeRow[];
  readonly mappings: readonly MappingRow[];
  readonly nodeIds: readonly string[];
  /** `${browser}:${profile}:` of the push target source. */
  readonly prefix: string;
}

const mappingByNodeId = (
  mappings: readonly MappingRow[],
  prefix: string
): Map<string, MappingRow> => {
  const byNode = new Map<string, MappingRow>();
  for (const row of mappings) {
    if (!row.id.startsWith(prefix) || row.removedAt !== null) {
      continue;
    }
    if (!byNode.has(row.nodeId)) {
      byNode.set(row.nodeId, row);
    }
  }
  return byNode;
};

/** External id of a node's mapping under one target source, if mapped. */
export const externalIdOf = (
  byNode: Map<string, MappingRow>,
  prefix: string,
  nodeId: string | null
): string | null => {
  if (nodeId === null) {
    return null;
  }
  const row = byNode.get(nodeId);
  return row === undefined ? null : row.id.slice(prefix.length);
};

const nodeOp = (
  args: {
    readonly batchId: string;
    readonly byNode: Map<string, MappingRow>;
    readonly liveRowsById: Map<string, NodeRow>;
    readonly mintedCollections: Map<string, string>;
    readonly ops: ActuatorOp[];
    readonly pendings: PushPending[];
    readonly prefix: string;
  },
  nodeId: string
): void => {
  const row = args.liveRowsById.get(nodeId);
  const mapping = args.byNode.get(nodeId);
  const opId = newId("op");
  if (mapping === undefined) {
    if (row === undefined) {
      // Trashed/unknown and never mapped: the browser never saw it.
      return;
    }
    if (row.kind === "separator") {
      // Separators have no browser representation; the diff keeps them
      // desktop-local.
      return;
    }
    // Unmapped ancestors first, so their acks map the chain top-down.
    const { parentId } = row;
    if (parentId !== null && !args.mintedCollections.has(parentId)) {
      const ancestor = args.liveRowsById.get(parentId);
      if (ancestor !== undefined && ancestor.kind === "collection") {
        nodeOp(args, parentId);
      }
    }
    if (
      args.byNode.get(nodeId) !== undefined ||
      args.mintedCollections.has(nodeId)
    ) {
      // The recursive ancestor call already emitted an op for this node.
      return;
    }
    // Creates append (index null); the parent must be mapped already, else
    // the op lands at the bookmark bar and a later reconcile relocates it.
    const parentExternalId = externalIdOf(
      args.byNode,
      args.prefix,
      row.parentId
    );
    const hash = remoteStateHashKey(row.title, row.url, parentExternalId);
    args.mintedCollections.set(nodeId, opId);
    args.ops.push({
      _tag: "create",
      index: null,
      opId,
      parentExternalId,
      title: row.title,
      url: row.url,
    });
    args.pendings.push({
      batchId: args.batchId,
      echoHash: contentHashKey(row.title, row.url),
      hash,
      kind: "create",
      nodeId,
      opId,
    });
    return;
  }
  if (row === undefined) {
    // Mapped but absent from live rows: the desktop trashed it — remove.
    args.ops.push({
      _tag: "remove",
      externalId: mapping.id.slice(args.prefix.length),
      opId,
    });
    args.pendings.push({
      batchId: args.batchId,
      echoHash: null,
      hash: mapping.lastPushedHash,
      kind: "remove",
      nodeId,
      opId,
    });
    return;
  }
  if (row.kind === "separator") {
    return;
  }
  // Mapped + live: push whatever diverges from the last known remote state.
  const parentExternalId = externalIdOf(args.byNode, args.prefix, row.parentId);
  const desiredHash = remoteStateHashKey(row.title, row.url, parentExternalId);
  if (mapping.lastPushedHash === desiredHash) {
    return;
  }
  const updateOpId = newId("update");
  args.ops.push({
    _tag: "update",
    externalId: mapping.id.slice(args.prefix.length),
    opId: updateOpId,
    title: row.title,
    url: row.url,
  });
  args.pendings.push({
    batchId: args.batchId,
    echoHash: desiredHash,
    hash: desiredHash,
    kind: "update",
    nodeId,
    opId: updateOpId,
  });
  // Position-only divergence cannot be expressed for root-parent rows (the
  // wire cannot say "move to root"); moves to a mapped parent carry no index
  // (append into the target collection).
  if (row.parentId !== null && parentExternalId !== null) {
    const moveOpId = newId("move");
    args.ops.push({
      _tag: "move",
      externalId: mapping.id.slice(args.prefix.length),
      index: null,
      opId: moveOpId,
      parentExternalId,
    });
    args.pendings.push({
      batchId: args.batchId,
      echoHash: desiredHash,
      hash: desiredHash,
      kind: "move",
      nodeId,
      opId: moveOpId,
    });
  }
};

/**
 * Builds the create/update/move/remove ops for pushing the given nodes
 * toward one target source. Unmapped live rows become create ops (unmapped
 * ancestor collections emitted first); mapped rows whose remote-state hash
 * diverges become update (+ move) ops; mapped rows missing from the live
 * rows become remove ops.
 */
export const buildNodePushOps = (
  input: BuildNodePushOpsInput
): NodePushPlan => {
  const byNode = mappingByNodeId(input.mappings, input.prefix);
  const liveRowsById = new Map(input.liveRows.map((row) => [row.id, row]));
  const args = {
    batchId: input.batchId,
    byNode,
    liveRowsById,
    mintedCollections: new Map<string, string>(),
    ops: [] as ActuatorOp[],
    pendings: [] as PushPending[],
    prefix: input.prefix,
  };
  for (const nodeId of input.nodeIds) {
    nodeOp(args, nodeId);
  }
  return { ops: args.ops, pendings: args.pendings };
};

export interface BuildReorderOpsInput {
  readonly batchId: string;
  /** Live rows of the canonical store, ordered (bookmarks.tree()). */
  readonly liveRows: readonly NodeRow[];
  readonly mappings: readonly MappingRow[];
  readonly prefix: string;
  /** Collection whose children get resequenced; null = roots. */
  readonly targetCollectionId: string | null;
}

/**
 * Builds sequential move ops for every mapped live child of the collection at
 * its canonical index — self-correcting against browser-side drift, since
 * the whole collection is resequenced from the canonical order.
 */
export const buildReorderOps = (input: BuildReorderOpsInput): NodePushPlan => {
  const byNode = mappingByNodeId(input.mappings, input.prefix);
  const collectionExternalId =
    input.targetCollectionId === null
      ? null
      : externalIdOf(byNode, input.prefix, input.targetCollectionId);
  if (input.targetCollectionId !== null && collectionExternalId === null) {
    // Target collection itself unmapped: nothing to resequence against yet.
    return { ops: [], pendings: [] };
  }
  const children = input.liveRows
    .filter((row) => row.parentId === input.targetCollectionId)
    .toSorted((a, b) => (a.orderKey < b.orderKey ? -1 : 1));
  const ops: ActuatorOp[] = [];
  const pendings: PushPending[] = [];
  for (const [index, row] of children.entries()) {
    const mapping = byNode.get(row.id);
    if (mapping === undefined || row.kind === "separator") {
      continue;
    }
    const opId = newId("op");
    ops.push({
      _tag: "move",
      externalId: mapping.id.slice(input.prefix.length),
      index,
      opId,
      parentExternalId: collectionExternalId,
    });
    const hash = remoteStateHashKey(row.title, row.url, collectionExternalId);
    pendings.push({
      batchId: input.batchId,
      echoHash: hash,
      hash,
      kind: "move",
      nodeId: row.id,
      opId,
    });
  }
  return { ops, pendings };
};
