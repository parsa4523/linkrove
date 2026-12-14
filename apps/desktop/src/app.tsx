// App shell: transparent sidebar rail over the canvas — wordmark, ⌘K search,
// Library/Collections/Browsers/Tags sections, sync footer — beside a floating
// white panel (toolbar + sectioned masonry wall or settings). Wires the IPC
// bridge to the ingest pipeline; dnd spans sidebar + wall. Reads and writes
// go through the Evolu binding and the schema's write builders.
import {
  bookmarks as bookmarkQueries,
  prefs as prefQueries,
  sources as sourceQueries,
  tags as tagQueries,
} from "@bookmark/schema/queries";
import { MotionConfig } from "motion/react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";

import { collectionsAllIncludingTrashed } from "./evolu/queries";
import { useEvolu, useQueries, useSyncSnapshot } from "./evolu/store";
import { AppOverlays } from "./features/app/app-overlays";
import { buildConfirmSpec } from "./features/app/confirm-specs";
import { emptyStateOf } from "./features/app/empty-state-of";
import { PairingBanner } from "./features/app/pairing-banner";
import { SettingsView } from "./features/app/settings-view";
import { useArchiveFlow } from "./features/app/use-archive-flow";
import { useGlobalKeys } from "./features/app/use-global-keys";
import { useIngestBridge } from "./features/app/use-ingest-bridge";
import { useLibraryActions } from "./features/app/use-library-actions";
import { useNavigation } from "./features/app/use-navigation";
import { useViewDerivation } from "./features/app/use-view-derivation";
import {
  buildBookmarkTagIndex,
  selectViewRows,
  viewTitleOf,
} from "./features/app/view-rows";
import type { SheetRequest } from "./features/bookmarks/bookmark-sheet";
import { BookmarksView } from "./features/bookmarks/bookmarks-view";
import type { CardRow } from "./features/bookmarks/cards/bookmark-card";
import { BookmarkDndContext } from "./features/bookmarks/dnd-context";
import { isValidUrl } from "./features/bookmarks/sheet/commits";
import type { SortMode } from "./features/bookmarks/sort-rows";
import type { PaletteBookmarkInput } from "./features/command/palette-model";
import { useToast } from "./features/feedback/use-toast";
import { useSelectionActions } from "./features/selection/use-selection-actions";
import { buildCollections } from "./features/sidebar/build-collections";
import { toneColorOf } from "./features/sidebar/collection-palette";
import type { LibraryView } from "./features/sidebar/library-section";
import { Sidebar } from "./features/sidebar/sidebar";
import { useTheme } from "./features/theme/use-theme";
import { bookmarkBridge } from "./lib/bridge";
import { liteOfBookmark, liteOfCollection, sourceViewOf } from "./lib/library";
import { prefsOf, writePrefs } from "./lib/ui-prefs";
import type { GridDensity } from "./lib/ui-prefs";

type MainView = "bookmarks" | "gallery" | "settings";

const ROOT_QUERIES = [
  bookmarkQueries.allIncludingTrashed(),
  collectionsAllIncludingTrashed(),
  sourceQueries.status(),
  tagQueries.listWithCounts(),
  tagQueries.usage(),
  bookmarkQueries.libraryCounts(),
  prefQueries.current(),
] as const;

const DevCardGallery = import.meta.env.DEV
  ? lazy(async () => {
      const module = await import("./features/bookmarks/cards/card-gallery");
      return { default: module.CardGallery };
    })
  : null;

const useDevGalleryShortcut = (onToggle: () => void): void => {
  useEffect(() => {
    if (!import.meta.env.DEV) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.altKey &&
        event.key.toLowerCase() === "g"
      ) {
        event.preventDefault();
        onToggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onToggle]);
};

const MainPanelSlot = ({
  bookmarksSlot,
  extensionStatus,
  mainView,
  onBackToBookmarks,
}: {
  readonly bookmarksSlot: ReactNode;
  readonly extensionStatus: Parameters<
    typeof SettingsView
  >[0]["extensionStatus"];
  readonly mainView: MainView;
  readonly onBackToBookmarks: () => void;
}) => {
  if (mainView === "bookmarks") {
    return bookmarksSlot;
  }
  if (mainView === "gallery" && DevCardGallery !== null) {
    return (
      <Suspense fallback={null}>
        <DevCardGallery onBack={onBackToBookmarks} />
      </Suspense>
    );
  }
  return (
    <SettingsView
      extensionStatus={extensionStatus}
      onBack={onBackToBookmarks}
    />
  );
};

export default function App() {
  const evolu = useEvolu();
  const [
    rawBookmarkRows,
    allCollectionRows,
    sourceRows,
    tagRows,
    usageRows,
    countsRows,
    prefsRows,
  ] = useQueries([...ROOT_QUERIES]);
  const [countsRow] = countsRows;
  const [prefsRow] = prefsRows;

  const [activeTagId, setActiveTagId] = useState<string | null>(null);
  const [currentCollectionId, setCurrentCollectionId] = useState<string | null>(
    null
  );
  const [libraryView, setLibraryView] = useState<LibraryView>("all");
  const [mainView, setMainView] = useState<MainView>("bookmarks");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingRenameId, setPendingRenameId] = useState<string | null>(null);
  // Strip context-menu requests for the sidebar's inline collection forms.
  const [stripCreateId, setStripCreateId] = useState<string | null>(null);
  const [stripRenameId, setStripRenameId] = useState<string | null>(null);
  const onStripRequestChange = useCallback(
    (createId: string | null, renameId: string | null): void => {
      setStripCreateId(createId);
      setStripRenameId(renameId);
    },
    []
  );
  const [rootCreateOpen, setRootCreateOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const [filterTerm, setFilterTerm] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set()
  );

  useTheme();
  const { deviceName, extensionStatus } = useIngestBridge(evolu);
  const syncSnapshot = useSyncSnapshot();
  const connectedClientIds = useMemo(
    () =>
      new Set(extensionStatus.clients.map((client) => client.browserClientId)),
    [extensionStatus.clients]
  );

  const prefs = useMemo(() => prefsOf(prefsRow), [prefsRow]);
  const tagIndex = useMemo(
    () => buildBookmarkTagIndex(tagRows, usageRows),
    [tagRows, usageRows]
  );
  const allBookmarkRows = useMemo(
    () =>
      rawBookmarkRows
        .filter((row) => row.isDeleted !== 1)
        .map((row) => ({
          ...row,
          tagNames: tagIndex.tagStringsByBookmark.get(row.id) ?? null,
        })),
    [rawBookmarkRows, tagIndex.tagStringsByBookmark]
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
  const { gridDensity, viewMode } = prefs;

  useEffect(() => {
    if (
      activeTagId !== null &&
      !tagViews.some((row) => row.tagId === activeTagId)
    ) {
      setActiveTagId(null);
    }
  }, [activeTagId, tagViews]);

  const onAfterCreateCollection = useCallback((nodeId: string): void => {
    setMainView("bookmarks");
    setPendingRenameId(nodeId);
  }, []);

  const actions = useLibraryActions({
    allRows,
    evolu,
    onAfterCreate: onAfterCreateCollection,
    usageRows,
  });
  const {
    commitEdit,
    createCollection,
    createCollectionThenRename,
    deleteTag,
    moveNode,
    permanentDeleteNodes,
    renameCollection,
    renameTag,
    restoreNode,
    toggleFavorite,
    trashNode,
  } = actions;

  const { dismissToast, showToast, toast } = useToast();

  useEffect(() => {
    const bridge = bookmarkBridge();
    return bridge.onSyncPairingCompleted((event) => {
      showToast({ message: `Synced with ${event.deviceName}` });
    });
  }, [showToast]);

  const {
    archivedBookmarkIds,
    confirmState,
    executeArchive,
    requestArchiveBulk,
    requestArchiveSingle,
    requestEmptyArchive,
    requestPermanentDelete,
    setConfirmState,
  } = useArchiveFlow({
    allBookmarkRows,
    allRows,
    restoreNode,
    setSheet,
    sheet,
    showToast,
    trashNode,
  });

  const clearSelection = useCallback((): void => {
    setSelectedIds(new Set());
  }, []);

  // Navigation resets the filter from outside the toolbar, where the
  // collapsed/expanded state lives — so it must close the input too.
  const clearFilter = useCallback((): void => {
    setFilterTerm("");
    setFilterOpen(false);
  }, []);

  const openEditSheet = useCallback((nodeId: string): void => {
    setSheet({ mode: "edit", nodeId });
  }, []);

  const openAddSheet = useCallback((): void => {
    setSheet({ mode: "add" });
  }, []);

  const closeSheet = useCallback((): void => {
    setSheet(null);
  }, []);

  const openSettings = useCallback((): void => {
    setMainView("settings");
  }, []);

  const backToBookmarks = useCallback((): void => {
    setMainView("bookmarks");
  }, []);

  const openPalette = useCallback((): void => {
    setPaletteOpen(true);
  }, []);

  const togglePalette = useCallback((): void => {
    setPaletteOpen((previous) => !previous);
  }, []);

  const openFilter = useCallback((): void => {
    setFilterOpen(true);
  }, []);

  const dismissConfirm = useCallback((): void => {
    setConfirmState(null);
  }, [setConfirmState]);

  const { revealBookmark, selectCollection, selectTag, selectView } =
    useNavigation({
      allBookmarkRows,
      clearFilter,
      clearSelection,
      liveCollectionIds,
      onOpenEdit: openEditSheet,
      setActiveTagId,
      setCurrentCollectionId,
      setLibraryView,
      setMainView,
    });

  const paletteBookmarks = useMemo<PaletteBookmarkInput[]>(
    () =>
      liveBookmarks.map((row) => ({
        collectionName:
          row.parentId !== null && liveCollectionIds.has(row.parentId)
            ? collectionNameOf(row.parentId)
            : null,
        createdAt: row.createdAt,
        favorite: row.favoritedAt !== null,
        id: row.id,
        tags: tagIndex.tagNamesByBookmark.get(row.id) ?? [],
        title: row.title ?? "",
        url: row.url ?? "",
        urlNormalized: row.urlNormalized ?? "",
      })),
    [
      collectionNameOf,
      liveBookmarks,
      liveCollectionIds,
      tagIndex.tagNamesByBookmark,
    ]
  );

  const rawRows: readonly CardRow[] = useMemo(
    () =>
      selectViewRows({
        activeTagId,
        allBookmarkRows,
        bookmarkIdsByTag: tagIndex.bookmarkIdsByTag,
        currentCollectionId,
        libraryView,
        liveBookmarks,
      }),
    [
      activeTagId,
      allBookmarkRows,
      currentCollectionId,
      libraryView,
      liveBookmarks,
      tagIndex.bookmarkIdsByTag,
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

  const unsortedCount = useMemo(
    () => liveBookmarks.filter((row) => row.parentId === null).length,
    [liveBookmarks]
  );
  const counts = useMemo(
    () => ({
      favorited: countsRow?.favorited ?? 0,
      live: countsRow?.live ?? 0,
      trashed: countsRow?.trashed ?? 0,
      unsorted: unsortedCount,
    }),
    [countsRow?.favorited, countsRow?.live, countsRow?.trashed, unsortedCount]
  );

  const emptyNode = useMemo(
    () =>
      emptyStateOf({
        activeTagName: activeTag?.name ?? null,
        collectionId: currentCollectionId,
        collectionNameOf: (collectionId) => collectionNameOf(collectionId),
        libraryView,
        onAddBookmark: openAddSheet,
      }),
    [
      activeTag?.name,
      collectionNameOf,
      currentCollectionId,
      libraryView,
      openAddSheet,
    ]
  );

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

  const onCopyUrl = useCallback(
    (url: string): void => {
      void (async () => {
        try {
          await navigator.clipboard.writeText(url);
          showToast({ message: "URL copied" });
        } catch {
          showToast({ message: "Could not copy URL" });
        }
      })();
    },
    [showToast]
  );

  const onOpenUrl = useCallback((url: string): void => {
    if (isValidUrl(url)) {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, []);

  const menuMoveTargets = useMemo(
    () =>
      liveCollectionRows.map((row) => ({
        id: row.id,
        title: row.title === "" ? "Untitled" : row.title,
      })),
    [liveCollectionRows]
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

  const sharedViewProps = useMemo(
    () => ({
      collectionNameOf,
      empty: emptyNode,
      moveTargets: menuMoveTargets,
      onArchive: requestArchiveSingle,
      onCopy: onCopyUrl,
      onEdit: openEditSheet,
      onMoveTo: onMoveWithUndo,
      onOpen: onOpenUrl,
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
    }),
    [
      collectionNameOf,
      emptyNode,
      menuMoveTargets,
      onCopyUrl,
      onMoveWithUndo,
      onOpenUrl,
      onTagClick,
      onToggleSelect,
      openEditSheet,
      requestArchiveSingle,
      requestPermanentDelete,
      restoreNode,
      rows,
      selectedIds,
      toggleFavorite,
    ]
  );

  const setGridDensity = useCallback(
    (density: GridDensity): void => {
      writePrefs(evolu, prefs, { gridDensity: density });
    },
    [evolu, prefs]
  );
  const setSortMode = useCallback(
    (mode: SortMode): void => {
      writePrefs(evolu, prefs, { sortMode: mode });
    },
    [evolu, prefs]
  );
  const setViewMode = useCallback(
    (mode: "grid" | "list"): void => {
      writePrefs(evolu, prefs, { viewMode: mode });
    },
    [evolu, prefs]
  );
  const toggleViewMode = useCallback((): void => {
    setViewMode(viewMode === "grid" ? "list" : "grid");
  }, [setViewMode, viewMode]);

  useGlobalKeys({
    archiveSelection,
    clearSelection,
    createCollectionThenRename,
    mainView: mainView === "bookmarks" ? "bookmarks" : "settings",
    onAddBookmark: openAddSheet,
    onCloseSettings: backToBookmarks,
    onFocusFilter: openFilter,
    onOpenSettings: openSettings,
    onTogglePalette: togglePalette,
    selectedCount: selectedIds.size,
    toggleSelectAll,
    toggleViewMode,
  });

  const toggleDevGallery = useCallback((): void => {
    setMainView((previous) =>
      previous === "gallery" ? "bookmarks" : "gallery"
    );
  }, []);

  useDevGalleryShortcut(toggleDevGallery);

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
      }),
    [
      allRows,
      collectionNameOf,
      commitArchiveSelection,
      confirmState,
      executeArchive,
      permanentDeleteNodes,
      showToast,
    ]
  );

  const subcollectionChips = useMemo(
    () =>
      subcollections.map((child) => ({
        ...child,
        toneColor: toneColorOf(child.id),
      })),
    [subcollections]
  );

  const clearActiveTag = useCallback((): void => {
    setActiveTagId(null);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="text-ink flex h-screen min-w-0">
        <BookmarkDndContext onMoveNode={onMoveWithUndo}>
          <Sidebar
            activeCollectionId={currentCollectionId}
            activeTagId={activeTagId}
            activeView={libraryView}
            collections={collections}
            connectedClientIds={connectedClientIds}
            counts={counts}
            deviceName={deviceName}
            onCreateCollection={createCollection}
            onDeleteTag={deleteTag}
            onOpenPalette={openPalette}
            onOpenSettings={openSettings}
            onPendingRenameChange={setPendingRenameId}
            onRenameCollection={renameCollection}
            onRenameTag={renameTag}
            onRootCreateChange={setRootCreateOpen}
            onSelectCollection={selectCollection}
            onSelectTag={selectTag}
            onSelectView={selectView}
            onStripRequestChange={onStripRequestChange}
            pendingRenameId={pendingRenameId}
            requestedCreateId={stripCreateId}
            requestedRenameId={stripRenameId}
            rootCreateOpen={rootCreateOpen}
            sourceRows={sourceViews}
            tagRows={tagViews}
          />
          <main className="bg-canvas flex min-w-0 flex-1 flex-col pt-2 pr-2 pb-2">
            <div className="border-line bg-surface shadow-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border">
              {mainView === "bookmarks" ? (
                <PairingBanner
                  ownerId={evolu.appOwner.id}
                  ownerMnemonic={evolu.appOwner.mnemonic}
                  requests={syncSnapshot.incomingRequests}
                  showToast={showToast}
                />
              ) : null}
              <MainPanelSlot
                bookmarksSlot={
                  <BookmarksView
                    activeTagName={activeTag?.name ?? null}
                    bookmarksLive={counts.live}
                    crumbs={crumbs}
                    empty={emptyNode}
                    filterOpen={filterOpen}
                    filterTerm={filterTerm}
                    gridDensity={gridDensity}
                    gridProps={{
                      ...sharedViewProps,
                      gridDensity,
                      sectioned: sortMode === "added" && filterTerm === "",
                    }}
                    listProps={sharedViewProps}
                    onClearTag={activeTag === null ? undefined : clearActiveTag}
                    onCreate={openAddSheet}
                    onCreateCollectionChild={(collectionId) => {
                      onStripRequestChange(collectionId, null);
                    }}
                    onEmptyArchive={
                      libraryView === "archive" &&
                      archivedBookmarkIds.length > 0
                        ? requestEmptyArchive
                        : undefined
                    }
                    onFilterOpen={setFilterOpen}
                    onFilterTerm={setFilterTerm}
                    onGridDensity={setGridDensity}
                    onOpenSettings={openSettings}
                    onSelectCrumb={selectCollection}
                    onSortMode={setSortMode}
                    onStartCollectionRename={(collectionId) => {
                      onStripRequestChange(null, collectionId);
                    }}
                    onViewMode={setViewMode}
                    pairedBrowsers={Math.max(
                      extensionStatus.connected,
                      sourceRows.filter((row) => row.enabled === 1).length
                    )}
                    rowsCount={rows.length}
                    showOnboarding={showOnboarding}
                    showStrip={showStrip}
                    sortMode={sortMode}
                    subcollections={subcollectionChips}
                    title={viewTitleOf({
                      collectionNameOf,
                      currentCollectionId,
                      libraryView,
                    })}
                    viewMode={viewMode}
                  />
                }
                extensionStatus={extensionStatus}
                mainView={mainView}
                onBackToBookmarks={backToBookmarks}
              />
            </div>
          </main>
        </BookmarkDndContext>
        <AppOverlays
          archiveSelection={archiveSelection}
          confirmModal={confirmModal}
          currentCollectionId={currentCollectionId}
          moveOptions={moveOptions}
          onArchiveSingle={requestArchiveSingle}
          onClearSelection={clearSelection}
          onCloseSheet={closeSheet}
          onCommitEdit={commitEdit}
          onCreateBookmark={openAddSheet}
          onCreateCollection={createCollection}
          onCreateCollectionThenRename={createCollectionThenRename}
          onDismissConfirm={dismissConfirm}
          onDismissToast={dismissToast}
          onMoveNode={onMoveWithUndo}
          onMoveSelectionTo={moveSelectionTo}
          onOpenEdit={openEditSheet}
          onOpenSettings={openSettings}
          onPaletteOpenChange={setPaletteOpen}
          onRestore={restoreNode}
          onRevealBookmark={revealBookmark}
          onToggleFavorite={toggleFavorite}
          onToggleView={toggleViewMode}
          paletteBookmarks={paletteBookmarks}
          paletteOpen={paletteOpen}
          selectedCount={selectedIds.size}
          sheet={sheet}
          showSelectionBar={mainView === "bookmarks"}
          toast={toast}
        />
      </div>
    </MotionConfig>
  );
}
