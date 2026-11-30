import {
  bookmarks as bookmarkQueries,
  mappings as mappingQueries,
  prefs as prefQueries,
  sources as sourceQueries,
  tags as tagQueries,
} from "@bookmark/schema/queries";
// App shell: transparent sidebar rail over the canvas — wordmark, ⌘K search,
// Library/Collections/Browsers/Tags sections, sync footer — beside a floating
// white panel (toolbar + sectioned masonry wall or settings). Wires the IPC
// bridge to the ingest pipeline; dnd spans sidebar + wall. Reads and writes
// go through the Evolu binding and the schema's write builders.
import { MotionConfig } from "motion/react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

import { collectionsAllIncludingTrashed } from "./evolu/queries";
import { useEvolu, useQuery } from "./evolu/store";
import { buildConfirmSpec } from "./features/app/confirm-specs";
import type { ConfirmSpec } from "./features/app/confirm-specs";
import { emptyStateOf } from "./features/app/empty-state-of";
import { SettingsView } from "./features/app/settings-view";
import { useArchiveFlow } from "./features/app/use-archive-flow";
import { useGlobalKeys } from "./features/app/use-global-keys";
import { useIngestBridge } from "./features/app/use-ingest-bridge";
import {
  pushTargetOf,
  useLibraryActions,
} from "./features/app/use-library-actions";
import { useNavigation } from "./features/app/use-navigation";
import { useViewDerivation } from "./features/app/use-view-derivation";
import { selectViewRows, viewTitleOf } from "./features/app/view-rows";
import { BookmarkSheet } from "./features/bookmarks/bookmark-sheet";
import type { SheetRequest } from "./features/bookmarks/bookmark-sheet";
import { BookmarksView } from "./features/bookmarks/bookmarks-view";
import type { CardRow } from "./features/bookmarks/cards/bookmark-card";
import { BookmarkDndContext } from "./features/bookmarks/dnd-context";
import type { SortMode } from "./features/bookmarks/sort-rows";
import { CommandPalette } from "./features/command/command-palette";
import type { PaletteBookmarkInput } from "./features/command/palette-model";
import { ToastViewport } from "./features/feedback/toast-viewport";
import { useToast } from "./features/feedback/use-toast";
import { SelectionBar } from "./features/selection/selection-bar";
import { useSelectionActions } from "./features/selection/use-selection-actions";
import { buildCollections } from "./features/sidebar/build-collections";
import { toneColorOf } from "./features/sidebar/collection-palette";
import type { LibraryView } from "./features/sidebar/library-section";
import { Sidebar } from "./features/sidebar/sidebar";
import { useTheme } from "./features/theme/use-theme";
import type { ActuatorTarget } from "./lib/actuator";
import { reconcileBrowsers } from "./lib/actuator";
import { SENSOR_PROFILE } from "./lib/diff-apply";
import {
  asNodeId,
  asTagId,
  liteOfBookmark,
  liteOfCollection,
  sourceViewOf,
} from "./lib/library";
import { prefsOf, writePrefs } from "./lib/ui-prefs";
import { ConfirmDialog } from "./ui/confirm-dialog";

const ConfirmModalSlot = ({
  modal,
  onDismiss,
}: {
  readonly modal: ConfirmSpec | null;
  readonly onDismiss: () => void;
}) => {
  if (modal === null) {
    return null;
  }
  return (
    <ConfirmDialog
      checkboxLabel={modal.checkboxLabel}
      confirmLabel={modal.confirmLabel}
      description={modal.description}
      onConfirm={modal.onConfirm}
      onOpenChange={(open) => {
        if (!open) {
          onDismiss();
        }
      }}
      open
      preview={modal.preview}
      syncTargets={modal.syncTargets}
      title={modal.title}
      variant={modal.variant}
    />
  );
};

type MainView = "bookmarks" | "settings";

const actuatorTargetsOf = (
  sourceRows: readonly {
    readonly enabled: number | null;
    readonly sourceKey: string | null;
  }[]
): ActuatorTarget[] => {
  const targets: ActuatorTarget[] = [];
  for (const source of sourceRows) {
    if (source.enabled !== 1) {
      continue;
    }
    const target = pushTargetOf(source.sourceKey ?? "");
    if (target !== null && target.profile === SENSOR_PROFILE) {
      targets.push(target);
    }
  }
  return targets;
};

export default function App() {
  const evolu = useEvolu();
  const rawBookmarkRows = useQuery(bookmarkQueries.allIncludingTrashed());
  const allCollectionRows = useQuery(collectionsAllIncludingTrashed());
  const mappingRows = useQuery(mappingQueries.all());
  const sourceRows = useQuery(sourceQueries.status());
  const tagRows = useQuery(tagQueries.listWithCounts());
  const usageRows = useQuery(tagQueries.usage());
  const [countsRow] = useQuery(bookmarkQueries.libraryCounts());
  const favoriteRows = useQuery(bookmarkQueries.favorites());
  const [prefsRow] = useQuery(prefQueries.current());
  const [activeTagId, setActiveTagId] = useState<string | null>(null);
  const [currentCollectionId, setCurrentCollectionId] = useState<string | null>(
    null
  );
  const [libraryView, setLibraryView] = useState<LibraryView>("all");
  const [mainView, setMainView] = useState<MainView>("bookmarks");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingRenameId, setPendingRenameId] = useState<string | null>(null);
  const [rootCreateOpen, setRootCreateOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const [syncingToBrowsers, setSyncingToBrowsers] = useState(false);
  const [filterTerm, setFilterTerm] = useState("");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set()
  );
  const collectionRows = useQuery(
    bookmarkQueries.inCollection(asNodeId(currentCollectionId ?? ""))
  );
  const tagFlatRows = useQuery(
    bookmarkQueries.inTag(asTagId(activeTagId ?? ""))
  );
  const unsortedRows = useQuery(bookmarkQueries.inCollection(null));
  useTheme();
  const { deviceName } = useIngestBridge(evolu);

  const prefs = prefsOf(prefsRow);
  const allBookmarkRows = useMemo(
    () => rawBookmarkRows.filter((row) => row.isDeleted !== 1),
    [rawBookmarkRows]
  );
  const liveBookmarks = useMemo(
    () => allBookmarkRows.filter((row) => row.deletedAt === null),
    [allBookmarkRows]
  );
  const allRows = useMemo(
    () => [
      ...allBookmarkRows.map(liteOfBookmark),
      ...allCollectionRows.map(liteOfCollection),
    ],
    [allBookmarkRows, allCollectionRows]
  );

  const collections = useMemo(
    () =>
      buildCollections([
        ...allCollectionRows.map((row) => ({
          deletedAt: row.deletedAt,
          id: row.id,
          kind: "collection" as const,
          parentId: row.parentId,
          title: row.name ?? "",
        })),
        ...liveBookmarks.map((row) => ({
          deletedAt: null,
          id: row.id,
          kind: "bookmark" as const,
          parentId: row.parentId,
          title: row.title ?? "",
        })),
      ]),
    [allCollectionRows, liveBookmarks]
  );
  const collectionTitles = useMemo(
    (): Map<string, string> =>
      new Map(allCollectionRows.map((row) => [row.id, row.name ?? ""])),
    [allCollectionRows]
  );
  const liveCollectionIds = useMemo(
    (): Set<string> =>
      new Set(
        allCollectionRows
          .filter((row) => row.deletedAt === null)
          .map((row) => row.id)
      ),
    [allCollectionRows]
  );
  const collectionNameOf = useCallback(
    (collectionId: string | null): string => {
      if (collectionId === null) {
        return "Library";
      }
      const title = collectionTitles.get(collectionId);
      return title === undefined || title === "" ? "Untitled" : title;
    },
    [collectionTitles]
  );
  const sourceViews = useMemo(() => sourceRows.map(sourceViewOf), [sourceRows]);
  const tagViews = useMemo(
    () =>
      tagRows.map((row) => ({
        count: row.count,
        name: row.name ?? "",
        tagId: row.tagId,
      })),
    [tagRows]
  );
  const activeTag = useMemo(
    () => tagViews.find((row) => row.tagId === activeTagId) ?? null,
    [activeTagId, tagViews]
  );
  const sortMode: SortMode = prefs.sortMode;
  const { viewMode } = prefs;

  useEffect(() => {
    if (
      activeTagId !== null &&
      !tagViews.some((row) => row.tagId === activeTagId)
    ) {
      setActiveTagId(null);
    }
  }, [activeTagId, tagViews]);

  const actuatorTargets = useMemo<ActuatorTarget[]>(
    () => actuatorTargetsOf(sourceRows),
    [sourceRows]
  );

  const actions = useLibraryActions({
    actuatorTargets,
    allRows,
    evolu,
    onAfterCreate: (nodeId) => {
      setMainView("bookmarks");
      setPendingRenameId(nodeId);
    },
    usageRows,
  });
  const {
    commitEdit,
    createCollection,
    createCollectionThenRename,
    deleteTag,
    moveNode,
    permanentDeleteNodes,
    pushToTargets,
    renameCollection,
    renameTag,
    restoreNode,
    toggleFavorite,
    trashNode,
  } = actions;

  const reconcileAll = async (): Promise<void> => {
    setSyncingToBrowsers(true);
    try {
      const pushes = actuatorTargets.map((target) =>
        reconcileBrowsers(evolu, target)
      );
      await Promise.all(pushes);
    } catch {
      // Push failures surface through the actuator's own logging.
    } finally {
      setSyncingToBrowsers(false);
    }
  };

  const { dismissToast, showToast, toast } = useToast();

  const {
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
  } = useArchiveFlow({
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
  });

  const clearSelection = useCallback((): void => {
    setSelectedIds(new Set());
  }, []);

  const openEditSheet = useCallback((nodeId: string): void => {
    setSheet({ mode: "edit", nodeId });
  }, []);

  const { revealBookmark, selectCollection, selectTag, selectView } =
    useNavigation({
      allBookmarkRows,
      clearSelection,
      liveCollectionIds,
      onOpenEdit: openEditSheet,
      setActiveTagId,
      setCurrentCollectionId,
      setFilterTerm,
      setLibraryView,
      setMainView,
    });

  const paletteBookmarks = useMemo<PaletteBookmarkInput[]>(() => {
    const tagNameById = new Map<string, string>();
    for (const tag of tagRows) {
      if (tag.name !== null && tag.name !== "") {
        tagNameById.set(tag.tagId, tag.name);
      }
    }
    const tagsByBookmark = new Map<string, string[]>();
    for (const usage of usageRows) {
      if (usage.bookmarkId === null || usage.tagId === null) {
        continue;
      }
      const tagName = tagNameById.get(usage.tagId);
      if (tagName === undefined) {
        continue;
      }
      const list = tagsByBookmark.get(usage.bookmarkId);
      if (list === undefined) {
        tagsByBookmark.set(usage.bookmarkId, [tagName]);
      } else {
        list.push(tagName);
      }
    }
    return liveBookmarks.map((row) => ({
      collectionName:
        row.parentId !== null && liveCollectionIds.has(row.parentId)
          ? collectionNameOf(row.parentId)
          : null,
      createdAt: row.createdAt,
      favorite: row.favoritedAt !== null,
      id: row.id,
      tags: tagsByBookmark.get(row.id) ?? [],
      title: row.title ?? "",
      url: row.url ?? "",
      urlNormalized: row.urlNormalized ?? "",
    }));
  }, [collectionNameOf, liveBookmarks, liveCollectionIds, tagRows, usageRows]);

  const rawRows: readonly CardRow[] = useMemo(
    () =>
      selectViewRows({
        activeTagId,
        allBookmarkRows,
        collectionRows,
        currentCollectionId,
        favoriteRows,
        libraryView,
        liveBookmarks,
        tagFlatRows,
        unsortedRows,
      }),
    [
      activeTagId,
      allBookmarkRows,
      collectionRows,
      currentCollectionId,
      favoriteRows,
      libraryView,
      liveBookmarks,
      tagFlatRows,
      unsortedRows,
    ]
  );
  const {
    childCountById,
    crumbs,
    liveCollectionRows,
    rows,
    showOnboarding,
    showStrip,
    subcollections,
  } = useViewDerivation({
    activeTagId,
    allCollectionRows,
    currentCollectionId,
    filterTerm,
    inBookmarksView: mainView === "bookmarks",
    libraryView,
    liveBookmarks,
    rawRows,
    sortMode,
  });

  const counts = {
    favorited: countsRow?.favorited ?? 0,
    live: countsRow?.live ?? 0,
    trashed: countsRow?.trashed ?? 0,
    unsorted: unsortedRows.length,
  };

  const emptyNode = emptyStateOf({
    activeTagName: activeTag?.name ?? null,
    collectionId: currentCollectionId,
    collectionNameOf: (collectionId) => collectionNameOf(collectionId),
    libraryView,
    onAddBookmark: () => {
      setSheet({ mode: "add" });
    },
  });

  const {
    archiveSelection,
    commitArchiveSelection,
    moveOptions,
    moveSelectionTo,
    onToggleSelect,
    toggleSelectAll,
  } = useSelectionActions({
    actions: { moveNode, restoreNode, trashNode },
    allRows,
    childCountById,
    clearSelection,
    collectionNameOf,
    liveCollectionRows,
    onArchiveIds: executeArchive,
    onRequestArchiveSelection: requestArchiveBulk,
    rows,
    selectedIds,
    setSelectedIds,
    showToast,
  });

  const onMoveWithUndo = useCallback(
    (nodeId: string, collectionId: string | null): void => {
      flushPendingTrashPush();
      const previousParent =
        allRows.find((row) => row.id === nodeId)?.parentId ?? null;
      moveNode(nodeId, collectionId);
      showToast({
        actionLabel: "Undo",
        message: `Moved to ${collectionNameOf(collectionId)}`,
        onAction: () => {
          moveNode(nodeId, previousParent);
        },
      });
    },
    [allRows, collectionNameOf, flushPendingTrashPush, moveNode, showToast]
  );

  const onTagClick = useCallback(
    (tagName: string): void => {
      const tag = tagViews.find((row) => row.name === tagName);
      if (tag !== undefined) {
        selectTag(tag.tagId);
      }
    },
    [selectTag, tagViews]
  );

  const sharedViewProps = {
    collectionNameOf,
    empty: emptyNode,
    onEdit: openEditSheet,
    onPermanentDelete: requestPermanentDelete,
    onRestore: restoreNode,
    onTagClick,
    onToggleFavorite: toggleFavorite,
    onToggleSelect,
    onTrash: requestArchiveSingle,
    rows,
    selectedIds,
    selectionMode: selectedIds.size > 0,
    toneColorOf,
  };

  const setSortMode = (mode: SortMode): void => {
    writePrefs(evolu, prefs, { sortMode: mode });
  };
  const setViewMode = (mode: "grid" | "list"): void => {
    writePrefs(evolu, prefs, { viewMode: mode });
  };

  useGlobalKeys({
    archiveSelection,
    clearSelection,
    createCollectionThenRename,
    mainView,
    onAddBookmark: () => {
      setSheet({ mode: "add" });
    },
    onFocusFilter: () => {
      document.querySelector<HTMLInputElement>(".tbar-filter")?.focus();
    },
    onOpenSettings: () => {
      setMainView("settings");
    },
    onTogglePalette: () => {
      setPaletteOpen((previous) => !previous);
    },
    selectedCount: selectedIds.size,
    toggleSelectAll,
    toggleViewMode: () => {
      setViewMode(viewMode === "grid" ? "list" : "grid");
    },
  });

  const confirmModal = useMemo(
    () =>
      buildConfirmSpec({
        allRows,
        collectionNameOf,
        commitArchiveSelection,
        confirmState,
        executeArchive,
        permanentDeleteNodes,
        showToast,
        syncedBrowsersForNodes,
      }),
    [
      allRows,
      collectionNameOf,
      commitArchiveSelection,
      confirmState,
      executeArchive,
      permanentDeleteNodes,
      showToast,
      syncedBrowsersForNodes,
    ]
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="text-ink flex h-screen min-w-0">
        <BookmarkDndContext onMoveNode={onMoveWithUndo}>
          <Sidebar
            activeCollectionId={currentCollectionId}
            activeTagId={activeTagId}
            activeView={libraryView}
            collections={collections}
            counts={counts}
            deviceName={deviceName}
            onCreateCollection={createCollection}
            onDeleteTag={deleteTag}
            onOpenPalette={() => {
              setPaletteOpen(true);
            }}
            onOpenSettings={() => {
              setMainView("settings");
            }}
            onPendingRenameChange={setPendingRenameId}
            onRenameCollection={renameCollection}
            onRenameTag={renameTag}
            onRootCreateChange={setRootCreateOpen}
            onSelectCollection={selectCollection}
            onSelectTag={selectTag}
            onSelectView={selectView}
            pendingRenameId={pendingRenameId}
            rootCreateOpen={rootCreateOpen}
            sourceRows={sourceViews}
            tagRows={tagViews}
          />
          <main className="bg-canvas flex min-w-0 flex-1 flex-col pt-2 pr-2 pb-2">
            <div className="border-line bg-surface shadow-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border">
              {mainView === "bookmarks" ? (
                <BookmarksView
                  activeTagName={activeTag?.name ?? null}
                  bookmarksLive={counts.live}
                  crumbs={crumbs}
                  empty={emptyNode}
                  filterTerm={filterTerm}
                  gridProps={{
                    ...sharedViewProps,
                    sectioned: sortMode === "added" && filterTerm === "",
                  }}
                  listProps={sharedViewProps}
                  onClearTag={
                    activeTag === null
                      ? undefined
                      : () => {
                          setActiveTagId(null);
                        }
                  }
                  onCreate={() => {
                    setSheet({ mode: "add" });
                  }}
                  onEmptyArchive={
                    libraryView === "archive" && archivedBookmarkIds.length > 0
                      ? requestEmptyArchive
                      : undefined
                  }
                  onFilterTerm={setFilterTerm}
                  onOpenSettings={() => {
                    setMainView("settings");
                  }}
                  onSelectCrumb={selectCollection}
                  onSortMode={setSortMode}
                  onViewMode={setViewMode}
                  pairedBrowsers={
                    sourceRows.filter((row) => row.enabled === 1).length
                  }
                  rowsCount={rows.length}
                  showOnboarding={showOnboarding}
                  showStrip={showStrip}
                  sortMode={sortMode}
                  subcollections={subcollections.map((child) => ({
                    ...child,
                    toneColor: toneColorOf(child.id),
                  }))}
                  title={viewTitleOf({
                    collectionNameOf,
                    currentCollectionId,
                    libraryView,
                  })}
                  viewMode={viewMode}
                />
              ) : (
                <SettingsView
                  onBack={() => {
                    setMainView("bookmarks");
                  }}
                  onSyncNow={() => {
                    void reconcileAll();
                  }}
                  syncing={syncingToBrowsers}
                />
              )}
            </div>
          </main>
        </BookmarkDndContext>
        {selectedIds.size > 0 && mainView === "bookmarks" ? (
          <SelectionBar
            collections={moveOptions}
            count={selectedIds.size}
            onArchive={archiveSelection}
            onClear={clearSelection}
            onMoveTo={moveSelectionTo}
          />
        ) : null}
        <ToastViewport
          onExpire={() => {
            dismissToast();
            flushPendingTrashPush();
          }}
          toast={toast}
        />
        <Suspense fallback={null}>
          <BookmarkSheet
            currentCollectionId={currentCollectionId}
            onAdded={(nodeId) => {
              pushToTargets([nodeId]);
            }}
            onClose={() => {
              setSheet(null);
            }}
            onCommitEdit={commitEdit}
            onCreateCollection={createCollection}
            onMove={moveNode}
            onOpenExisting={openEditSheet}
            onRestore={restoreNode}
            onToggleFavorite={toggleFavorite}
            onTrash={requestArchiveSingle}
            request={sheet}
          />
        </Suspense>
        <ConfirmModalSlot
          modal={confirmModal}
          onDismiss={() => {
            setConfirmState(null);
          }}
        />
        <CommandPalette
          archiveSelection={archiveSelection}
          bookmarks={paletteBookmarks}
          hasSelection={selectedIds.size > 0}
          onCreateBookmark={() => {
            setSheet({ mode: "add" });
          }}
          onCreateCollection={() => {
            createCollectionThenRename();
          }}
          onOpenChange={setPaletteOpen}
          onOpenSettings={() => {
            setMainView("settings");
          }}
          onReveal={revealBookmark}
          onToggleView={() => {
            setViewMode(viewMode === "grid" ? "list" : "grid");
          }}
          open={paletteOpen}
        />
      </div>
    </MotionConfig>
  );
}
