import {
  bookmarks as bookmarkQueries,
  sources as sourceQueries,
  tags as tagQueries,
  prefs as prefQueries,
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
import { emptyStateOf } from "./features/app/empty-state-of";
import { SettingsView } from "./features/app/settings-view";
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

type MainView = "bookmarks" | "settings";

export default function App() {
  const evolu = useEvolu();
  const allBookmarkRows = useQuery(bookmarkQueries.allIncludingTrashed());
  const allCollectionRows = useQuery(collectionsAllIncludingTrashed());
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
  // Set right after ⇧⌘N / palette "New collection": the sidebar opens the
  // inline rename form for that collection once it renders.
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
  // Unsorted view: live bookmarks with no parent (the inCollection(null)
  // branch) — also the sidebar row's count.
  const unsortedRows = useQuery(bookmarkQueries.inCollection(null));
  useTheme();
  const { deviceName } = useIngestBridge(evolu);

  const prefs = prefsOf(prefsRow);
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
  const collectionNameOf = (collectionId: string | null): string => {
    if (collectionId === null) {
      return "Library";
    }
    const title = collectionTitles.get(collectionId);
    return title === undefined || title === "" ? "Untitled" : title;
  };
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

  // A deleted tag must not keep filtering the grid.
  useEffect(() => {
    if (
      activeTagId !== null &&
      !tagViews.some((row) => row.tagId === activeTagId)
    ) {
      setActiveTagId(null);
    }
  }, [activeTagId, tagViews]);

  // Push targets: paired extension sources only — file sources are
  // read-only mirrors and must never receive actuator batches.
  const actuatorTargets = useMemo<ActuatorTarget[]>(() => {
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
  }, [sourceRows]);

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
    renameCollection,
    renameTag,
    restoreNode,
    toggleFavorite,
    trashNode,
  } = actions;

  /** Full push pass: creates for unmapped, updates/moves for divergence. */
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
      collectionTitles,
      onOpenEdit: openEditSheet,
      setActiveTagId,
      setCurrentCollectionId,
      setFilterTerm,
      setLibraryView,
      setMainView,
    });

  // View row selection + sort are memoized: re-sorting the whole library on
  // every keystroke-visible state change is a real stall at 5k bookmarks.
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
    rows,
    selectedIds,
    setSelectedIds,
    showToast,
  });

  const onTrashWithUndo = useCallback(
    (nodeId: string): void => {
      trashNode(nodeId);
      showToast({
        actionLabel: "Undo",
        message: "Moved to Archive",
        onAction: () => {
          restoreNode(nodeId, true);
        },
      });
    },
    [restoreNode, showToast, trashNode]
  );

  // Drag-move feedback: the toast names the destination and undo restores
  // the previous parent — a mis-drop no longer eats the card silently.
  const onMoveWithUndo = useCallback(
    (nodeId: string, collectionId: string | null): void => {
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
    [allRows, collectionNameOf, moveNode, showToast]
  );

  const onTagClick = useCallback(
    (tagName: string): void => {
      const tag = tagViews.find((row) => row.name === tagName);
      if (tag !== undefined) {
        selectTag(tag.tagId);
      }
    },
    [tagViews]
  );

  const gridProps = {
    collectionNameOf,
    empty: emptyNode,
    onEdit: (nodeId: string) => {
      setSheet({ mode: "edit", nodeId });
    },
    onRestore: restoreNode,
    onTagClick,
    onToggleFavorite: toggleFavorite,
    onToggleSelect,
    onTrash: onTrashWithUndo,
    rows,
    sectioned: sortMode === "added" && filterTerm === "",
    selectedIds,
    selectionMode: selectedIds.size > 0,
    toneColorOf,
  };
  const listProps = {
    collectionNameOf,
    empty: emptyNode,
    onRestore: restoreNode,
    onTagClick,
    onToggleFavorite: toggleFavorite,
    onToggleSelect,
    onTrash: onTrashWithUndo,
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
    onOpenPalette: () => {
      setPaletteOpen(true);
    },
    onOpenSettings: () => {
      setMainView("settings");
    },
    selectedCount: selectedIds.size,
    toggleSelectAll,
    toggleViewMode: () => {
      setViewMode(viewMode === "grid" ? "list" : "grid");
    },
  });

  return (
    <MotionConfig reducedMotion="user">
      <div className="text-ink flex h-screen min-w-0">
        <BookmarkDndContext onMoveNode={onMoveWithUndo}>
          <Sidebar
            activeCollectionId={currentCollectionId}
            activeTagId={activeTagId}
            activeView={libraryView}
            counts={counts}
            collections={collections}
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
                  gridProps={gridProps}
                  listProps={listProps}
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
                    collectionNameOf: (collectionId) =>
                      collectionNameOf(collectionId),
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
        <ToastViewport onExpire={dismissToast} toast={toast} />
        <Suspense fallback={null}>
          <BookmarkSheet
            currentCollectionId={currentCollectionId}
            onClose={() => {
              setSheet(null);
            }}
            onCommitEdit={commitEdit}
            onMove={moveNode}
            onTrash={onTrashWithUndo}
            request={sheet}
          />
        </Suspense>
        <CommandPalette
          archiveSelection={archiveSelection}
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
