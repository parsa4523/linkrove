// Archive & permanent-delete orchestration hook: deferred browser `remove`
// push during the 6s Undo toast window, confirmation state, and browser sync
// target lookup. Keeps App focused on layout & wiring.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ActuatorTarget } from "../../lib/actuator";
import type { NodeLiteRow } from "../../lib/library";
import { readSkipArchiveConfirm } from "../../lib/ui-prefs";
import type { SheetRequest } from "../bookmarks/bookmark-sheet";
import type { ToastSpec } from "../feedback/toast";
import { TOAST_TIMEOUT_MS } from "../feedback/toast-viewport";
import type { ConfirmState } from "./confirm-specs";
import { shortTitleOf } from "./confirm-specs";

interface MappingLite {
  readonly key: string | null;
  readonly nodeId: string | null;
  readonly removedAt: string | null;
}

interface BookmarkLite {
  readonly deletedAt: string | null;
  readonly id: string;
}

const formatBrowserLabel = (target: ActuatorTarget): string => {
  const name = target.browser;
  if (name === "") {
    return "Browser";
  }
  return name[0].toUpperCase() + name.slice(1);
};

export interface ArchiveFlowArgs {
  readonly actuatorTargets: readonly ActuatorTarget[];
  readonly allBookmarkRows: readonly BookmarkLite[];
  readonly allRows: readonly NodeLiteRow[];
  readonly mappingRows: readonly MappingLite[];
  readonly pushToTargets: (nodeIds: readonly string[]) => void;
  readonly restoreNode: (nodeId: string, force?: boolean) => void;
  readonly setSheet: (sheet: SheetRequest | null) => void;
  readonly sheet: SheetRequest | null;
  readonly showToast: (spec: ToastSpec) => void;
  readonly trashNode: (
    nodeId: string,
    options?: { readonly push?: boolean }
  ) => readonly string[];
}

export const useArchiveFlow = (args: ArchiveFlowArgs) => {
  const {
    actuatorTargets,
    allBookmarkRows,
    allRows,
    mappingRows,
    pushToTargets,
    restoreNode,
    setSheet,
    sheet,
    showToast,
    trashNode,
  } = args;

  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const pendingTrashIdsRef = useRef<readonly string[]>([]);
  const pendingTrashTimerRef = useRef<number | null>(null);

  const clearPendingTrashTimer = useCallback((): void => {
    if (pendingTrashTimerRef.current !== null) {
      window.clearTimeout(pendingTrashTimerRef.current);
      pendingTrashTimerRef.current = null;
    }
  }, []);

  const flushPendingTrashPush = useCallback((): void => {
    clearPendingTrashTimer();
    const pendingIds = pendingTrashIdsRef.current;
    pendingTrashIdsRef.current = [];
    if (pendingIds.length > 0) {
      pushToTargets(pendingIds);
    }
  }, [clearPendingTrashTimer, pushToTargets]);

  useEffect(() => {
    const onBeforeUnload = (): void => {
      flushPendingTrashPush();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      flushPendingTrashPush();
    };
  }, [flushPendingTrashPush]);

  const syncedBrowsersForNodes = useCallback(
    (nodeIds: readonly string[]): string[] => {
      if (actuatorTargets.length === 0 || nodeIds.length === 0) {
        return [];
      }
      const idSet = new Set(nodeIds);
      const browsers = new Set<string>();
      for (const mapping of mappingRows) {
        if (
          mapping.nodeId === null ||
          !idSet.has(mapping.nodeId) ||
          mapping.removedAt !== null ||
          mapping.key === null
        ) {
          continue;
        }
        for (const target of actuatorTargets) {
          if (mapping.key.startsWith(`${target.browser}:${target.profile}:`)) {
            browsers.add(formatBrowserLabel(target));
          }
        }
      }
      return [...browsers];
    },
    [actuatorTargets, mappingRows]
  );

  const executeArchive = useCallback(
    (nodeIds: readonly string[]): void => {
      flushPendingTrashPush();
      const trashedIds: string[] = [];
      for (const id of nodeIds) {
        trashedIds.push(...trashNode(id, { push: false }));
      }
      if (trashedIds.length === 0) {
        return;
      }
      if (sheet?.mode === "edit" && trashedIds.includes(sheet.nodeId)) {
        setSheet(null);
      }
      pendingTrashIdsRef.current = trashedIds;
      pendingTrashTimerRef.current = window.setTimeout(() => {
        flushPendingTrashPush();
      }, TOAST_TIMEOUT_MS);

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
          clearPendingTrashTimer();
          pendingTrashIdsRef.current = [];
          for (const id of nodeIds) {
            restoreNode(id, true);
          }
        },
      });
    },
    [
      allRows,
      clearPendingTrashTimer,
      flushPendingTrashPush,
      restoreNode,
      setSheet,
      sheet,
      showToast,
      trashNode,
    ]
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
    flushPendingTrashPush,
    requestArchiveBulk,
    requestArchiveSingle,
    requestEmptyArchive,
    requestPermanentDelete,
    setConfirmState,
    syncedBrowsersForNodes,
  };
};
