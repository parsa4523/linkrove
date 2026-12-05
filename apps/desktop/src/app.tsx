import {
  bookmarks as bookmarkQueries,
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
import { useEvolu, useQuery, useSyncSnapshot } from "./evolu/store";
import { buildConfirmSpec } from "./features/app/confirm-specs";
import type { ConfirmSpec } from "./features/app/confirm-specs";
import { emptyStateOf } from "./features/app/empty-state-of";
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
import { BookmarkSheet } from "./features/bookmarks/bookmark-sheet";
import type { SheetRequest } from "./features/bookmarks/bookmark-sheet";
import { BookmarksView } from "./features/bookmarks/bookmarks-view";
import type { CardRow } from "./features/bookmarks/cards/bookmark-card";
import { BookmarkDndContext } from "./features/bookmarks/dnd-context";
import { isValidUrl } from "./features/bookmarks/sheet/commits";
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
import { bookmarkBridge } from "./lib/bridge";
import { liteOfBookmark, liteOfCollection, sourceViewOf } from "./lib/library";
import { prefsOf, writePrefs } from "./lib/ui-prefs";
import type { GridDensity } from "./lib/ui-prefs";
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
      title={modal.title}
      variant={modal.variant}
    />
  );
};

type MainView = "bookmarks" | "gallery" | "settings";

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
  const rawBookmarkRows = useQuery(bookmarkQueries.allIncludingTrashed());
  const allCollectionRows = useQuery(collectionsAllIncludingTrashed());
  const sourceRows = useQuery(sourceQueries.status());
  const tagRows = useQuery(tagQueries.listWithCounts());
  const usageRows = useQuery(tagQueries.usage());
  const [countsRow] = useQuery(bookmarkQueries.libraryCounts());
  const [prefsRow] = useQuery(prefQueries.current());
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

  const prefs = prefsOf(prefsRow);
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

  const actions = useLibraryActions({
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
  const counts = {
    favorited: countsRow?.favorited ?? 0,
    live: countsRow?.live ?? 0,
    trashed: countsRow?.trashed ?? 0,
    unsorted: unsortedCount,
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

  const onCopyLink = useCallback(
    (url: string): void => {
      void navigator.clipboard.writeText(url);
      showToast({ message: "Link copied" });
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

  const sharedViewProps = {
    collectionNameOf,
    empty: emptyNode,
    moveTargets: menuMoveTargets,
    onArchive: requestArchiveSingle,
    onCopy: onCopyLink,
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
  };

  const setGridDensity = (density: GridDensity): void => {
    writePrefs(evolu, prefs, { gridDensity: density });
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
    mainView: mainView === "bookmarks" ? "bookmarks" : "settings",
    onAddBookmark: () => {
      setSheet({ mode: "add" });
    },
    onFocusFilter: () => {
      setFilterOpen(true);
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
            onStripRequestChange={onStripRequestChange}
            onSelectCollection={selectCollection}
            onSelectTag={selectTag}
            onSelectView={selectView}
            pendingRenameId={pendingRenameId}
            requestedCreateId={stripCreateId}
            requestedRenameId={stripRenameId}
            rootCreateOpen={rootCreateOpen}
            sourceRows={sourceViews}
            tagRows={tagViews}
          />
          <main className="bg-canvas flex min-w-0 flex-1 flex-col pt-2 pr-2 pb-2">
            <div className="border-line bg-surface shadow-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border">
              {mainView === "bookmarks" &&
              syncSnapshot.incomingRequests.length > 0 ? (
                <div className="border-line bg-accent-soft/60 app-no-drag flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs">
                  {syncSnapshot.incomingRequests.slice(0, 1).map((req) => (
                    <div
                      className="flex w-full flex-wrap items-center justify-between gap-2"
                      key={req.requestId}
                    >
                      <span className="text-ink">
                        <strong>{req.deviceName}</strong> wants to sync with
                        this library — confirm code{" "}
                        <span className="font-mono font-semibold tracking-wider">
                          {req.sasCode}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          className="bg-accent text-on-accent rounded-full px-3 py-1 text-[11px] font-medium"
                          onClick={() => {
                            void bookmarkBridge().syncApprovePairingRequest({
                              ownerId: evolu.appOwner.id,
                              ownerMnemonic: evolu.appOwner.mnemonic,
                              requestId: req.requestId,
                            });
                          }}
                          type="button"
                        >
                          Approve
                        </button>
                        <button
                          className="border-line bg-surface text-ink rounded-full border px-3 py-1 text-[11px] font-medium"
                          onClick={() => {
                            void bookmarkBridge().syncDeclinePairingRequest(
                              req.requestId
                            );
                          }}
                          type="button"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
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
                    onOpenSettings={() => {
                      setMainView("settings");
                    }}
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
                }
                extensionStatus={extensionStatus}
                mainView={mainView}
                onBackToBookmarks={() => {
                  setMainView("bookmarks");
                }}
              />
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
          }}
          toast={toast}
        />
        <Suspense fallback={null}>
          <BookmarkSheet
            currentCollectionId={currentCollectionId}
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
