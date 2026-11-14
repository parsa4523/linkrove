import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type { ActuatorOp } from "@bookmark/extension-protocol";

import type { ActuatorBatchMessage, OpAckMessage } from "./wire-types.ts";

/** Chrome bookmark bar root, used when an actuator op has no parent. */
export const DEFAULT_PARENT_EXTERNAL_ID = "1";

export interface CreateDetails {
  index?: number;
  parentId: string;
  title: string;
  url?: string;
}

export interface BookmarksApi {
  create: (details: CreateDetails) => Promise<NodeRef>;
  get: (id: string) => Promise<NodeRef[]>;
  getTree: () => Promise<TreeNode[]>;
  move: (id: string, destination: MoveDestination) => Promise<NodeRef>;
  remove: (id: string) => Promise<void>;
  removeTree: (id: string) => Promise<void>;
  update: (id: string, changes: UpdateChanges) => Promise<NodeRef>;
}

export interface MoveDestination {
  index?: number;
  parentId?: string;
}

export interface NodeRef {
  id: string;
}

export interface TreeNode {
  children?: TreeNode[];
  id: string;
}

export interface UpdateChanges {
  title?: string;
  url?: string;
}

export interface ActuatorDeps {
  api: BookmarksApi;
  isOwnOrigin: (originClientId: string) => boolean;
  onAck: (ack: OpAckMessage) => void;
  onLog: (message: string) => void;
}

export interface Actuator {
  applyBatch: (batch: ActuatorBatchMessage) => Promise<void>;
  /** Drop the cached external-id map (call on any local bookmark change). */
  invalidate: () => void;
}

type CreateOp = Extract<ActuatorOp, { _tag: "create" }>;
type MoveOp = Extract<ActuatorOp, { _tag: "move" }>;
type RemoveOp = Extract<ActuatorOp, { _tag: "remove" }>;
type UpdateOp = Extract<ActuatorOp, { _tag: "update" }>;

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const ackSuccess = (
  batchId: string,
  opId: string,
  externalId: string | null,
  code: string | null
): OpAckMessage => ({
  _tag: "opAck",
  batchId,
  code,
  externalId,
  message: null,
  ok: true,
  opId,
  v: PROTOCOL_VERSION,
});

const ackFailure = (
  batchId: string,
  opId: string,
  message: string
): OpAckMessage => ({
  _tag: "opAck",
  batchId,
  code: "browserError",
  externalId: null,
  message,
  ok: false,
  opId,
  v: PROTOCOL_VERSION,
});

/** Cap of recently applied opIds, used to no-op duplicate deliveries. */
const RECENT_OP_IDS_MAX = 20;

export const createActuator = (deps: ActuatorDeps): Actuator => {
  const recentOpIds = new Set<string>();
  let treeIds: Set<string> | null = null;

  const invalidate = (): void => {
    treeIds = null;
  };

  const collectIds = (node: TreeNode, ids: Set<string>): void => {
    ids.add(node.id);
    for (const child of node.children ?? []) {
      collectIds(child, ids);
    }
  };

  const knownIds = async (): Promise<Set<string>> => {
    if (treeIds === null) {
      const tree = await deps.api.getTree();
      const ids = new Set<string>();
      for (const node of tree) {
        collectIds(node, ids);
      }
      treeIds = ids;
    }
    return treeIds;
  };

  const resolveExternalId = async (
    externalId: string
  ): Promise<string | null> => {
    const cached = await knownIds();
    if (cached.has(externalId)) {
      return externalId;
    }
    invalidate();
    const refreshed = await knownIds();
    if (refreshed.has(externalId)) {
      return externalId;
    }
    return null;
  };

  const rememberOpId = (opId: string): void => {
    recentOpIds.delete(opId);
    recentOpIds.add(opId);
    while (recentOpIds.size > RECENT_OP_IDS_MAX) {
      const oldest = recentOpIds.values().next();
      if (oldest.done === true) {
        break;
      }
      recentOpIds.delete(oldest.value);
    }
  };

  const applyCreate = async (
    batchId: string,
    op: CreateOp
  ): Promise<OpAckMessage> => {
    const parentExternalId = op.parentExternalId ?? DEFAULT_PARENT_EXTERNAL_ID;
    const parentId = await resolveExternalId(parentExternalId);
    if (parentId === null) {
      return ackFailure(
        batchId,
        op.opId,
        `parent ${parentExternalId} not found`
      );
    }
    const node = await deps.api.create({
      index: op.index ?? undefined,
      parentId,
      title: op.title,
      url: op.url ?? undefined,
    });
    invalidate();
    return ackSuccess(batchId, op.opId, node.id, null);
  };

  const applyUpdate = async (
    batchId: string,
    op: UpdateOp
  ): Promise<OpAckMessage> => {
    const id = await resolveExternalId(op.externalId);
    if (id === null) {
      return ackFailure(
        batchId,
        op.opId,
        `bookmark ${op.externalId} not found`
      );
    }
    if (op.title === null && op.url === null) {
      return ackSuccess(batchId, op.opId, op.externalId, "noop");
    }
    // Only send the fields the op carries; chrome no-ops equal values.
    await deps.api.update(id, {
      ...(op.title === null ? {} : { title: op.title }),
      ...(op.url === null ? {} : { url: op.url }),
    });
    return ackSuccess(batchId, op.opId, op.externalId, null);
  };

  const applyMove = async (
    batchId: string,
    op: MoveOp
  ): Promise<OpAckMessage> => {
    const id = await resolveExternalId(op.externalId);
    if (id === null) {
      return ackFailure(
        batchId,
        op.opId,
        `bookmark ${op.externalId} not found`
      );
    }
    const destination: MoveDestination = {};
    if (op.parentExternalId !== null) {
      const parentId = await resolveExternalId(op.parentExternalId);
      if (parentId === null) {
        return ackFailure(
          batchId,
          op.opId,
          `parent ${op.parentExternalId} not found`
        );
      }
      destination.parentId = parentId;
    }
    if (op.index !== null) {
      destination.index = op.index;
    }
    if (destination.parentId === undefined && destination.index === undefined) {
      return ackSuccess(batchId, op.opId, op.externalId, "noop");
    }
    await deps.api.move(id, destination);
    invalidate();
    return ackSuccess(batchId, op.opId, op.externalId, null);
  };

  const applyRemove = async (
    batchId: string,
    op: RemoveOp
  ): Promise<OpAckMessage> => {
    const id = await resolveExternalId(op.externalId);
    if (id === null) {
      return ackSuccess(batchId, op.opId, op.externalId, "alreadyGone");
    }
    try {
      await deps.api.remove(id);
    } catch {
      // remove() rejects on non-empty collections; fall back to the recursive form.
      await deps.api.removeTree(id);
    }
    invalidate();
    return ackSuccess(batchId, op.opId, op.externalId, null);
  };

  const applyOp = (batchId: string, op: ActuatorOp): Promise<OpAckMessage> => {
    switch (op._tag) {
      case "create": {
        return applyCreate(batchId, op);
      }
      case "move": {
        return applyMove(batchId, op);
      }
      case "remove": {
        return applyRemove(batchId, op);
      }
      case "update": {
        return applyUpdate(batchId, op);
      }
      default: {
        return Promise.resolve(
          ackFailure(batchId, "unknown", "unsupported actuator op")
        );
      }
    }
  };

  const applyBatch = async (batch: ActuatorBatchMessage): Promise<void> => {
    if (deps.isOwnOrigin(batch.originClientId)) {
      deps.onLog(`skipping own-origin batch ${batch.batchId}`);
      return;
    }
    for (const op of batch.ops) {
      if (recentOpIds.has(op.opId)) {
        deps.onAck(ackSuccess(batch.batchId, op.opId, null, "duplicate"));
        continue;
      }
      rememberOpId(op.opId);
      let ack: OpAckMessage;
      try {
        // oxlint-disable-next-line no-await-in-loop -- ops must apply in order
        ack = await applyOp(batch.batchId, op);
      } catch (error) {
        ack = ackFailure(batch.batchId, op.opId, describeError(error));
      }
      deps.onAck(ack);
    }
  };

  return { applyBatch, invalidate };
};
