// Pure move/reorder decision math for drag & drop. No React, no store, no
// DOM — the dnd context translates drop events into these calls and App
// commits the resulting plan as a v1.nodeMoved event. Extracted verbatim
// from the former inline guards in App's moveNode/reorder so the rules are
// unit-testable. Semantics are list-order adjacency (CSS-columns masonry is
// column-major; see bookmark-grid.tsx).
import { appendOrderKey, orderKeyBetween } from "@bookmark/schema/order";

/** Minimal row the rules need (subset of the canonical `nodes` table). */
export interface MoveRuleRow {
  readonly deletedAt: Date | null;
  readonly id: string;
  readonly orderKey: string;
  readonly parentId: string | null;
}

/** Where a dragged node should land, ready to commit as nodeMoved. */
export interface ReorderPlan {
  readonly draggedId: string;
  readonly orderKey: string;
  readonly parentId: string | null;
}

/** Which sibling a dragged card should land relative to (pre-plan intent). */
export interface ReorderIntent {
  readonly draggedId: string;
  readonly hoverId: string;
  readonly placeBefore: boolean;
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
 * Move `nodeId` to the end of `collectionId` (null = root). Rejects unknown or
 * trashed nodes, same-parent no-ops, and drops into the node's own subtree.
 */
export const planMove = (args: {
  readonly collectionId: string | null;
  readonly nodeId: string;
  readonly rows: readonly MoveRuleRow[];
}): ReorderPlan | null => {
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
  const siblingKeys = rows
    .filter((row) => row.parentId === collectionId && row.id !== nodeId)
    .map((row) => row.orderKey);
  return {
    draggedId: nodeId,
    orderKey: appendOrderKey(siblingKeys),
    parentId: collectionId,
  };
};

/**
 * Reorder `draggedId` before/after its same-parent sibling `hoverId`. A
 * cross-parent pair relocates instead: the plan carries the hover's parent
 * (never inside the dragged node's own subtree — a collection must not move
 * into its own descendant) and the key slots the card next to the hover.
 * No-op placements (unchanged key) return null.
 */
export const planReorder = (args: {
  readonly draggedId: string;
  readonly hoverId: string;
  readonly placeBefore: boolean;
  readonly rows: readonly MoveRuleRow[];
}): ReorderPlan | null => {
  const { draggedId, hoverId, placeBefore, rows } = args;
  const dragged = rows.find((row) => row.id === draggedId);
  const hover = rows.find((row) => row.id === hoverId);
  if (dragged === undefined || hover === undefined) {
    return null;
  }
  if (
    dragged.parentId !== hover.parentId &&
    hover.parentId !== null &&
    descendantIdsOf(rows, draggedId).has(hover.parentId)
  ) {
    return null;
  }
  const siblings = rows
    .filter((row) => row.parentId === hover.parentId && row.id !== draggedId)
    .toSorted((a, b) => (a.orderKey < b.orderKey ? -1 : 1));
  const hoverIndex = siblings.findIndex((row) => row.id === hoverId);
  if (hoverIndex === -1) {
    return null;
  }
  const afterNode = placeBefore
    ? siblings[hoverIndex - 1]
    : siblings[hoverIndex];
  const beforeNode = placeBefore
    ? siblings[hoverIndex]
    : siblings[hoverIndex + 1];
  const orderKey = orderKeyBetween(
    afterNode?.orderKey ?? null,
    beforeNode?.orderKey ?? null
  );
  if (orderKey === dragged.orderKey) {
    return null;
  }
  return { draggedId, orderKey, parentId: hover.parentId };
};

const COLLECTION_ZONE_INTO_START = 0.3;
const COLLECTION_ZONE_INTO_END = 0.7;

export type CollectionCardZone = "after" | "before" | "into";

/**
 * 30/40/30 vertical split of a collection card drop zone: the outer bands
 * reorder next to the collection, the middle band moves into it.
 */
export const collectionCardZone = (ratioY: number): CollectionCardZone => {
  if (ratioY < COLLECTION_ZONE_INTO_START) {
    return "before";
  }
  if (ratioY > COLLECTION_ZONE_INTO_END) {
    return "after";
  }
  return "into";
};

/**
 * Commit translation for the live-swapped wall: the dragged card's final
 * arrangement is already spliced into `order`, so the intent anchors on the
 * card it lands AFTER (the predecessor, place after it); at the wall head,
 * the successor (place before it). For same-parent gaps both anchors yield
 * the identical insertion key; for cross-parent boundaries the predecessor
 * wins, so the card adopts the collection it visually sits inside — the
 * commit matches what the preview showed. A single-card wall (no neighbor
 * at all) returns null.
 */
export const reorderIntentFromFinalOrder = (args: {
  readonly draggedId: string;
  readonly order: readonly string[];
}): { readonly hoverId: string; readonly placeBefore: boolean } | null => {
  const { draggedId, order } = args;
  const index = order.indexOf(draggedId);
  if (index === -1) {
    return null;
  }
  const beforeId = order[index - 1];
  if (beforeId !== undefined) {
    return { hoverId: beforeId, placeBefore: false };
  }
  const afterId = order[index + 1];
  if (afterId !== undefined) {
    return { hoverId: afterId, placeBefore: true };
  }
  return null;
};
