// Pure actuator-op builders: turn canonical node rows + mapping rows into
// wire ops for one target source. Store-free and unit-testable; the desktop
// actuator (actuator.ts) supplies store state and sends the resulting batch.
import type { ActuatorOp } from "@bookmark/extension-protocol";
import {
  contentHashKey,
  remoteStateHashKey,
} from "@bookmark/extension-protocol";
import type { MappingRow } from "@bookmark/ingest/diff";

/** Minimal node row the builders need (bookmark or collection). */
export interface NodeRow {
  readonly deletedAt: Date | null;
  readonly id: string;
  readonly kind: "bookmark" | "collection";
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
    if (!row.key.startsWith(prefix) || row.removedAt !== null) {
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
  return row === undefined ? null : row.key.slice(prefix.length);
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
  const opId = crypto.randomUUID();
  if (mapping === undefined) {
    if (row === undefined) {
      // Trashed/unknown and never mapped: the browser never saw it.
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
      externalId: mapping.key.slice(args.prefix.length),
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
  // Mapped + live: push whatever diverges from the last known remote state.
  const parentExternalId = externalIdOf(args.byNode, args.prefix, row.parentId);
  const desiredHash = remoteStateHashKey(row.title, row.url, parentExternalId);
  if (mapping.lastPushedHash === desiredHash) {
    return;
  }
  const updateOpId = crypto.randomUUID();
  args.ops.push({
    _tag: "update",
    externalId: mapping.key.slice(args.prefix.length),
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
    const moveOpId = crypto.randomUUID();
    args.ops.push({
      _tag: "move",
      externalId: mapping.key.slice(args.prefix.length),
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
 * rows become remove ops. Creates and moves append (index null); ordering
 * is retired, so no op carries an explicit sibling index.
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
