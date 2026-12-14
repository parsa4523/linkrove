// Toast model: pure functions to describe an undoable action and to invert
// it. The App owns one toast at a time (latest wins); the toast component
// renders message + optional action. Undo works by restoring the pre-action
// state: for trash it un-deletes, for move it moves back.

import type { LibraryActions } from "../app/use-library-actions";

export interface ToastSpec {
  readonly actionLabel?: string;
  readonly id?: number;
  readonly message: string;
  readonly onAction?: () => void;
}

/** An undoable mutation snapshot — everything needed to revert it. */
export interface UndoableChange {
  readonly kind: "trash" | "move" | "batch-trash" | "batch-move";
  /** Node ids affected (subtree root for trash, single for move). */
  readonly nodeIds: readonly string[];
  /** For moves: the previous parent of each moved id. */
  readonly previousParents: ReadonlyMap<string, string | null>;
}

export const toastOfTrash = (
  nodeIds: readonly string[],
  undo: () => void
): ToastSpec => ({
  actionLabel: "Undo",
  message:
    nodeIds.length === 1
      ? "Moved to Archive"
      : `Archived ${String(nodeIds.length)} items`,
  onAction: undo,
});

export const toastOfMove = (
  collectionName: string,
  undo: () => void
): ToastSpec => ({
  actionLabel: "Undo",
  message: `Moved to ${collectionName}`,
  onAction: undo,
});

/** Applies the inverse of a change via the library actions. */
export const applyUndo = (
  actions: LibraryActions,
  change: UndoableChange
): void => {
  if (change.kind === "trash" || change.kind === "batch-trash") {
    for (const id of change.nodeIds) {
      actions.restoreNode(id);
    }
    return;
  }
  for (const [nodeId, parentId] of change.previousParents) {
    actions.moveNode(nodeId, parentId);
  }
};
