// Archive & permanent-delete orchestration hook: undoable archive toast and
// confirmation dialog state.
import { useCallback, useMemo, useState } from "react";

import type { NodeLiteRow } from "../../lib/library";
import { readSkipArchiveConfirm } from "../../lib/ui-prefs";
import type { SheetRequest } from "../bookmarks/bookmark-sheet";
import type { ToastSpec } from "../feedback/toast";
import type { ConfirmState } from "./confirm-specs";
import { shortTitleOf } from "./confirm-specs";

interface BookmarkLite {
  readonly deletedAt: string | null;
  readonly id: string;
}

export interface ArchiveFlowArgs {
  readonly allBookmarkRows: readonly BookmarkLite[];
  readonly allRows: readonly NodeLiteRow[];
  readonly restoreNode: (nodeId: string, force?: boolean) => void;
  readonly setSheet: (sheet: SheetRequest | null) => void;
  readonly sheet: SheetRequest | null;
  readonly showToast: (spec: ToastSpec) => void;
  readonly trashNode: (nodeId: string) => readonly string[];
}

export const useArchiveFlow = (args: ArchiveFlowArgs) => {
  const {
    allBookmarkRows,
    allRows,
    restoreNode,
    setSheet,
    sheet,
    showToast,
    trashNode,
  } = args;

  const [confirmState, setConfirmState] = useState<ConfirmState>(null);

  const executeArchive = useCallback(
    (nodeIds: readonly string[]): void => {
      const trashedIds: string[] = [];
      for (const id of nodeIds) {
        trashedIds.push(...trashNode(id));
      }
      if (trashedIds.length === 0) {
        return;
      }
      if (sheet?.mode === "edit" && trashedIds.includes(sheet.nodeId)) {
        setSheet(null);
      }

      const firstTitle =
        allRows.find((row) => row.id === nodeIds[0])?.title ?? "";
      const message =
        nodeIds.length === 1
          ? `Archived “${shortTitleOf(firstTitle)}”`
          : `Archived ${String(nodeIds.length)} items`;

      showToast({
        actionLabel: "Undo",
        message,
        onAction: () => {
          for (const id of nodeIds) {
            restoreNode(id, true);
          }
        },
      });
    },
    [allRows, restoreNode, setSheet, sheet, showToast, trashNode]
  );

  const requestArchiveSingle = useCallback(
    (nodeId: string): void => {
      if (readSkipArchiveConfirm()) {
        executeArchive([nodeId]);
        return;
      }
      setConfirmState({ kind: "archive-single", nodeId });
    },
    [executeArchive]
  );

  const requestArchiveBulk = useCallback((nodeIds: readonly string[]): void => {
    if (nodeIds.length === 0) {
      return;
    }
    setConfirmState({ kind: "archive-bulk", nodeIds });
  }, []);

  const requestPermanentDelete = useCallback((nodeId: string): void => {
    setConfirmState({ kind: "delete-permanent", nodeId });
  }, []);

  const archivedBookmarkIds = useMemo(
    () =>
      allBookmarkRows
        .filter((row) => row.deletedAt !== null)
        .map((row) => row.id),
    [allBookmarkRows]
  );

  const requestEmptyArchive = useCallback((): void => {
    if (archivedBookmarkIds.length === 0) {
      return;
    }
    setConfirmState({ kind: "empty-archive", nodeIds: archivedBookmarkIds });
  }, [archivedBookmarkIds]);

  return {
    archivedBookmarkIds,
    confirmState,
    executeArchive,
    requestArchiveBulk,
    requestArchiveSingle,
    requestEmptyArchive,
    requestPermanentDelete,
    setConfirmState,
  };
};
