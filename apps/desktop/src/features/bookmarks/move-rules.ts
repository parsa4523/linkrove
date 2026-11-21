// Pure move decision math for drag & drop. No React, no store, no DOM — the
// dnd context translates drop events into these calls and App commits the
// resulting parentId patch. Manual ordering is retired: a drop is a move
// into a collection (or the root), never a sibling slot.
import type { NodeLiteRow } from "../../lib/library";

/** Minimal row the rules need (subset of the merged node view). */
export type MoveRuleRow = Pick<NodeLiteRow, "deletedAt" | "id" | "parentId">;

/** Where a dragged node should land, ready to commit as a parentId patch. */
export interface MovePlan {
  readonly draggedId: string;
  readonly parentId: string | null;
}

/** Ids of the node's whole subtree (including itself). */
export const descendantIdsOf = (
  rows: readonly { readonly id: string; readonly parentId: string | null }[],
  nodeId: string
): Set<string> => {
  const childrenByParent = new Map<string, string[]>();
  for (const row of rows) {
    if (row.parentId === null) {
      continue;
    }
    const children = childrenByParent.get(row.parentId) ?? [];
    children.push(row.id);
    childrenByParent.set(row.parentId, children);
  }
  const result = new Set<string>([nodeId]);
  const stack = [nodeId];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    for (const child of childrenByParent.get(current) ?? []) {
      if (!result.has(child)) {
        result.add(child);
        stack.push(child);
      }
    }
  }
  return result;
};

/**
 * Move `nodeId` into `collectionId` (null = root). Rejects unknown or
 * trashed nodes, same-parent no-ops, and drops into the node's own subtree.
 */
export const planMove = (args: {
  readonly collectionId: string | null;
  readonly nodeId: string;
  readonly rows: readonly MoveRuleRow[];
}): MovePlan | null => {
  const { collectionId, nodeId, rows } = args;
  const node = rows.find((row) => row.id === nodeId);
  if (node === undefined || node.deletedAt !== null) {
    return null;
  }
  if (node.parentId === collectionId) {
    return null;
  }
  if (
    collectionId !== null &&
    descendantIdsOf(rows, nodeId).has(collectionId)
  ) {
    return null;
  }
  return { draggedId: nodeId, parentId: collectionId };
};
