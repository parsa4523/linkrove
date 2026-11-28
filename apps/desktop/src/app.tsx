import {
  bookmarks as bookmarkQueries,
  sources as sourceQueries,
  tags as tagQueries,
  prefs as prefQueries,
} from "@bookmark/schema/queries";
// App shell (Doop redesign): transparent sidebar rail over the canvas —
// wordmark, ⌘K search, Library/Collections/Browsers/Tags sections, sync footer —
// beside a floating white panel (toolbar + masonry wall or settings). Wires
// the IPC bridge to the ingest pipeline; dnd spans sidebar + wall. Reads and
// writes go through the Evolu binding and the schema's write builders.
import { MotionConfig } from "motion/react";
import { useEffect, useMemo, useState } from "react";

import { collectionsAllIncludingTrashed } from "./evolu/queries";
import { useEvolu, useQuery } from "./evolu/store";
import { emptyStateOf } from "./features/app/empty-state-of";
import { SettingsView } from "./features/app/settings-view";
import { useIngestBridge } from "./features/app/use-ingest-bridge";
import {
  pushTargetOf,
  useLibraryActions,
} from "./features/app/use-library-actions";
import { selectViewRows, viewTitleOf } from "./features/app/view-rows";
import { BookmarkGrid } from "./features/bookmarks/bookmark-grid";
import { BookmarkSheet } from "./features/bookmarks/bookmark-sheet";
import type { SheetRequest } from "./features/bookmarks/bookmark-sheet";
import type { CardRow } from "./features/bookmarks/cards/bookmark-card";
import { BookmarkDndContext } from "./features/bookmarks/dnd-context";
import { ListView } from "./features/bookmarks/list-view";
import { sortRows } from "./features/bookmarks/sort-rows";
import type { SortMode } from "./features/bookmarks/sort-rows";
import { Toolbar } from "./features/bookmarks/toolbar";
import { CommandPalette } from "./features/command/command-palette";
import type { PaletteEntry } from "./features/command/command-palette";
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

const COMMAND_KEY = "k";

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

  const selectCollection = (collectionId: string | null): void => {
    setCurrentCollectionId(collectionId);
    setLibraryView("all");
    setMainView("bookmarks");
  };

  // Palette ⌘↵ reveal: navigate to the bookmark's containing collection (or
  // All bookmarks when unfiled) and open its edit sheet. The palette closes
  // itself on select.
  const revealBookmark = (entry: PaletteEntry): void => {
    const row = allBookmarkRows.find((candidate) => candidate.id === entry.id);
    const parentId = row?.parentId ?? null;
    if (parentId !== null && collectionTitles.has(parentId)) {
      setCurrentCollectionId(parentId);
    } else {
      setCurrentCollectionId(null);
    }
    setLibraryView("all");
    setActiveTagId(null);
    setMainView("bookmarks");
    setSheet({ mode: "edit", nodeId: entry.id });
  };
  const selectTag = (tagId: string | null): void => {
    setActiveTagId(tagId);
    setLibraryView("all");
    setMainView("bookmarks");
  };
  const selectView = (view: LibraryView): void => {
    setLibraryView(view);
    setActiveTagId(null);
    setCurrentCollectionId(null);
    setMainView("bookmarks");
  };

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

  const rows = useMemo(() => sortRows(rawRows, sortMode), [rawRows, sortMode]);
  const counts = {
    favorited: countsRow?.favorited ?? 0,
    live: countsRow?.live ?? 0,
    trashed: countsRow?.trashed ?? 0,
    unsorted: unsortedRows.length,
  };
  const title = viewTitleOf({
    collectionNameOf: (collectionId) => collectionNameOf(collectionId),
    currentCollectionId,
    libraryView,
  });

  const emptyNode = emptyStateOf({
    activeTagName: activeTag?.name ?? null,
    collectionId: currentCollectionId,
    collectionNameOf: (collectionId) => collectionNameOf(collectionId),
    libraryView,
    onAddBookmark: () => {
      setSheet({ mode: "add" });
    },
  });

  const gridProps = {
    collectionNameOf,
    empty: emptyNode,
    onEdit: (nodeId: string) => {
      setSheet({ mode: "edit", nodeId });
    },
    onRestore: restoreNode,
    onToggleFavorite: toggleFavorite,
    onTrash: trashNode,
    rows,
    toneColorOf,
  };
  const listProps = {
    collectionNameOf,
    empty: emptyNode,
    onRestore: restoreNode,
    onToggleFavorite: toggleFavorite,
    onTrash: trashNode,
    rows,
    toneColorOf,
  };

  const setSortMode = (mode: SortMode): void => {
    writePrefs(evolu, prefs, { sortMode: mode });
  };
  const setViewMode = (mode: "grid" | "list"): void => {
    writePrefs(evolu, prefs, { viewMode: mode });
  };

  // Global keys: ⌘K palette, ⌘N add sheet, ⇧⌘N new root collection, ⌘G
  // grid/list, ⌘, settings. Registered without deps so every render's
  // closures are current.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const commandHeld = event.metaKey || event.ctrlKey;
      if (commandHeld && event.key.toLowerCase() === COMMAND_KEY) {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (commandHeld && event.key.toLowerCase() === "n") {
        event.preventDefault();
        if (event.shiftKey) {
          createCollectionThenRename();
          return;
        }
        setSheet({ mode: "add" });
        return;
      }
      if (commandHeld && event.key.toLowerCase() === "g") {
        event.preventDefault();
        setViewMode(viewMode === "grid" ? "list" : "grid");
        return;
      }
      if (commandHeld && event.key === ",") {
        event.preventDefault();
        setMainView("settings");
        return;
      }
      // Settings has no close button to press twice: bare Escape backs out —
      // but only when the sheet/palette (which own their Escapes) are closed.
      if (
        event.key === "Escape" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        mainView === "settings" &&
        document.querySelector(".bshell, .palette") === null
      ) {
        event.preventDefault();
        setMainView("bookmarks");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  return (
    <MotionConfig reducedMotion="user">
      <div className="text-ink flex h-screen min-w-0">
        <BookmarkDndContext onMoveNode={moveNode}>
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
                <>
                  <Toolbar
                    countLabel={rows.length.toLocaleString()}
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
                    onSortMode={setSortMode}
                    onViewMode={setViewMode}
                    sortMode={sortMode}
                    tagName={activeTag?.name ?? null}
                    title={title}
                    viewMode={viewMode}
                  />
                  {viewMode === "list" ? (
                    <ListView {...listProps} />
                  ) : (
                    <BookmarkGrid {...gridProps} />
                  )}
                </>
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
        <BookmarkSheet
          currentCollectionId={currentCollectionId}
          onClose={() => {
            setSheet(null);
          }}
          onCommitEdit={commitEdit}
          onMove={moveNode}
          onTrash={trashNode}
          request={sheet}
        />
        <CommandPalette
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
