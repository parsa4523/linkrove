// Selection actions hook: toggle, select-all, batch archive (confirmation-aware)
// and batch move with undo toasts. Owns no state — App provides the id set and
// its setter, the library actions and the toast/confirm surfaces.
import { useCallback, useMemo } from "react";

import type { NodeLiteRow } from "../../lib/library";
import type { LibraryActions } from "../app/use-library-actions";
import type { CardRow } from "../bookmarks/cards/save-card";
import type { ToastSpec } from "../feedback/toast";
import type { CollectionOption } from "./selection-bar";

interface CollectionLite {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string;
}

export interface SelectionActionsArgs {
  readonly actions: Pick<
    LibraryActions,
    "moveNode" | "restoreNode" | "trashNode"
  >;
  readonly allRows: readonly NodeLiteRow[];
  readonly childCountById: ReadonlyMap<string, number>;
  readonly clearSelection: () => void;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly liveCollectionRows: readonly CollectionLite[];
  readonly onArchiveIds?: (nodeIds: readonly string[]) => void;
  readonly onRequestArchiveSelection?: (nodeIds: readonly string[]) => void;
  readonly rows: readonly CardRow[];
  readonly selectedIds: ReadonlySet<string>;
  readonly setSelectedIds: (
    next:
      | ReadonlySet<string>
      | ((previous: ReadonlySet<string>) => ReadonlySet<string>)
  ) => void;
  readonly showToast: (spec: ToastSpec) => void;
}

export interface SelectionActions {
  readonly archiveSelection: () => void;
  readonly commitArchiveSelection: (ids: readonly string[]) => void;
  readonly moveOptions: readonly CollectionOption[];
  readonly moveSelectionTo: (collectionId: string | null) => void;
  readonly onToggleSelect: (nodeId: string, additive: boolean) => void;
  readonly toggleSelectAll: () => void;
}

export const useSelectionActions = (
  args: SelectionActionsArgs
): SelectionActions => {
  const {
    actions,
    allRows,
    childCountById,
    clearSelection,
    collectionNameOf,
    liveCollectionRows,
    onArchiveIds,
    onRequestArchiveSelection,
    rows,
    selectedIds,
    setSelectedIds,
    showToast,
  } = args;

  const onToggleSelect = useCallback(
    (nodeId: string, additive: boolean): void => {
      setSelectedIds((previous) => {
        if (!additive) {
          return previous.size === 1 && previous.has(nodeId)
            ? new Set<string>()
            : new Set([nodeId]);
        }
        const next = new Set(previous);
        if (!next.delete(nodeId)) {
          next.add(nodeId);
        }
        return next;
      });
    },
    [setSelectedIds]
  );

  const toggleSelectAll = useCallback((): void => {
    const liveIds = rows
      .filter((row) => row.deletedAt === null)
      .map((row) => row.id);
    setSelectedIds((previous) => {
      if (previous.size > 0 && liveIds.every((id) => previous.has(id))) {
        return new Set<string>();
      }
      return new Set(liveIds);
    });
  }, [rows, setSelectedIds]);

  const commitArchiveSelection = useCallback(
    (ids: readonly string[]): void => {
      if (ids.length === 0) {
        return;
      }
      clearSelection();
      if (onArchiveIds !== undefined) {
        onArchiveIds(ids);
        return;
      }
      for (const id of ids) {
        actions.trashNode(id);
      }
      showToast({
        actionLabel: "Undo",
        message: `Archived ${String(ids.length)} ${
          ids.length === 1 ? "item" : "items"
        }`,
        onAction: () => {
          for (const id of ids) {
            actions.restoreNode(id, true);
          }
        },
      });
    },
    [actions, clearSelection, onArchiveIds, showToast]
  );

  const archiveSelection = useCallback((): void => {
    const ids = [...selectedIds];
    if (ids.length === 0) {
      return;
    }
    if (onRequestArchiveSelection !== undefined) {
      onRequestArchiveSelection(ids);
      return;
    }
    commitArchiveSelection(ids);
  }, [commitArchiveSelection, onRequestArchiveSelection, selectedIds]);

  const moveSelectionTo = useCallback(
    (collectionId: string | null): void => {
      const ids = [...selectedIds];
      if (ids.length === 0) {
        return;
      }
      const previousParents = new Map(
        ids.map((id) => [
          id,
          allRows.find((row) => row.id === id)?.parentId ?? null,
        ])
      );
      for (const id of ids) {
        actions.moveNode(id, collectionId);
      }
      clearSelection();
      showToast({
        actionLabel: "Undo",
        message: `Moved ${String(ids.length)} to ${collectionNameOf(
          collectionId
        )}`,
        onAction: () => {
          for (const [id, parentId] of previousParents) {
            actions.moveNode(id, parentId);
          }
        },
      });
    },
    [actions, allRows, clearSelection, collectionNameOf, selectedIds, showToast]
  );

  const moveOptions = useMemo<CollectionOption[]>(
    () =>
      liveCollectionRows
        .filter((row) => !selectedIds.has(row.id))
        .map((row) => ({
          count: childCountById.get(row.id) ?? 0,
          id: row.id,
          title: row.title === "" ? "Untitled" : row.title,
        })),
    [childCountById, liveCollectionRows, selectedIds]
  );

  return {
    archiveSelection,
    commitArchiveSelection,
    moveOptions,
    moveSelectionTo,
    onToggleSelect,
    toggleSelectAll,
  };
};
