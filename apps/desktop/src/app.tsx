import { newNodeId } from "@bookmark/schema/ids";
// App shell (Doop redesign): transparent sidebar rail over the canvas —
// wordmark, ⌘K search, Library/Collections/Browsers/Tags sections, sync footer —
// beside a floating white panel (toolbar + masonry wall or settings). Wires
// the IPC bridge to the ingest pipeline; dnd spans sidebar + wall. Reads and
// writes go through the Evolu binding and the schema's write builders.
import {
  bookmarks as bookmarkQueries,
  sources as sourceQueries,
  tags as tagQueries,
  prefs as prefQueries,
} from "@bookmark/schema/queries";
import {
  bookmarkPatch,
  bookmarkTagUpsert,
  collectionPatch,
  collectionUpsert,
  nowIso,
  tagPatch,
} from "@bookmark/schema/writes";
import { MotionConfig } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { applyLibraryWrites } from "./evolu/apply";
import { collectionsAllIncludingTrashed } from "./evolu/queries";
import { useEvolu, useQuery, setActiveEvolu } from "./evolu/store";
import { BookmarkGrid } from "./features/bookmarks/bookmark-grid";
import { BookmarkSheet } from "./features/bookmarks/bookmark-sheet";
import type { SheetRequest } from "./features/bookmarks/bookmark-sheet";
import type { CardRow } from "./features/bookmarks/cards/bookmark-card";
import { BookmarkDndContext } from "./features/bookmarks/dnd-context";
import { ListView } from "./features/bookmarks/list-view";
import { descendantIdsOf, planMove } from "./features/bookmarks/move-rules";
import { sortRows } from "./features/bookmarks/sort-rows";
import type { SortMode } from "./features/bookmarks/sort-rows";
import { Toolbar } from "./features/bookmarks/toolbar";
import { CommandPalette } from "./features/command/command-palette";
import type { PaletteEntry } from "./features/command/command-palette";
import { AppearancePanel } from "./features/settings/appearance-panel";
import { SourcesPanel } from "./features/settings/sources-panel";
import { SyncPanel } from "./features/settings/sync-panel";
import { toneColorOf } from "./features/sidebar/collection-palette";
import type { SidebarCollection } from "./features/sidebar/collection-section";
import type { LibraryView } from "./features/sidebar/library-section";
import { Sidebar } from "./features/sidebar/sidebar";
import { useTheme } from "./features/theme/use-theme";
import {
  flushUnackedBatches,
  handleOpAck,
  pushNodes,
  reconcileBrowsers,
} from "./lib/actuator";
import type { ActuatorTarget } from "./lib/actuator";
import { bookmarkBridge } from "./lib/bridge";
import type { ExtensionStatus, SourceSnapshot } from "./lib/bridge";
import {
  SENSOR_PROFILE,
  handleSensorBatch,
  handleSourceSnapshot,
} from "./lib/diff-apply";
import {
  asBookmarkTagId,
  asNodeId,
  asTagId,
  liteOfBookmark,
  liteOfCollection,
  sourceViewOf,
} from "./lib/library";
import { prefsOf, writePrefs } from "./lib/ui-prefs";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { ArchiveGlyph, FolderGlyph, InboxGlyph, StarGlyph } from "./ui/glyphs";
import { TagChip } from "./ui/tag-chip";

type MainView = "bookmarks" | "settings";

const COMMAND_KEY = "k";

interface RowLite {
  readonly id: string;
  readonly kind: "bookmark" | "collection";
  readonly parentId: string | null;
  readonly title: string;
}

/** Sidebar collection tree with subtree bookmark counts (client-side). */
const buildCollections = (rows: readonly RowLite[]): SidebarCollection[] => {
  const byParent = new Map<string, RowLite[]>();
  for (const row of rows) {
    if (row.kind !== "collection") {
      continue;
    }
    const key = row.parentId ?? "";
    const list = byParent.get(key) ?? [];
    list.push(row);
    byParent.set(key, list);
  }
  const titleById = new Map(rows.map((row) => [row.id, row]));
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== "bookmark") {
      continue;
    }
    let cursor = row.parentId;
    while (cursor !== null) {
      counts.set(cursor, (counts.get(cursor) ?? 0) + 1);
      cursor = titleById.get(cursor)?.parentId ?? null;
    }
  }
  const attach = (parentId: string | null): SidebarCollection[] =>
    (byParent.get(parentId ?? "") ?? []).map((row) => ({
      children: attach(row.id),
      count: counts.get(row.id) ?? 0,
      id: row.id,
      title: row.title,
    }));
  return attach(null);
};

/** Narrows a bookmark row to the wall/list CardRow (Dates at the edge). */
const toCardRow = (row: {
  readonly aspect: string | null;
  readonly coverHeight?: number | null;
  readonly coverWidth?: number | null;
  readonly createdAt: string | null;
  readonly deletedAt: string | null;
  readonly favoritedAt?: string | null;
  readonly id: string;
  readonly lastSeenAt: string | null;
  readonly parentId: string | null;
  readonly tagNames?: string | null;
  readonly title: string | null;
  readonly url: string | null;
}): CardRow => ({
  aspect: row.aspect,
  ...(row.coverHeight === undefined || row.coverHeight === null
    ? {}
    : { coverHeight: row.coverHeight }),
  ...(row.coverWidth === undefined || row.coverWidth === null
    ? {}
    : { coverWidth: row.coverWidth }),
  createdAt: row.createdAt === null ? null : new Date(row.createdAt),
  deletedAt: row.deletedAt === null ? null : new Date(row.deletedAt),
  favoritedAt:
    row.favoritedAt === undefined || row.favoritedAt === null
      ? null
      : new Date(row.favoritedAt),
  id: row.id,
  kind: "bookmark",
  lastSeenAt: row.lastSeenAt === null ? null : new Date(row.lastSeenAt),
  parentId: row.parentId,
  ...(row.tagNames === undefined || row.tagNames === null
    ? {}
    : { tagNames: row.tagNames }),
  title: row.title ?? "",
  url: row.url ?? "",
});

const pushTargetOf = (
  sourceKey: string
): { browser: string; profile: string } | null => {
  const separator = sourceKey.indexOf(":");
  if (separator <= 0 || separator === sourceKey.length - 1) {
    return null;
  }
  return {
    browser: sourceKey.slice(0, separator),
    profile: sourceKey.slice(separator + 1),
  };
};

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
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });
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

  useEffect(() => {
    setActiveEvolu(evolu);
    const bridge = bookmarkBridge();
    const unsubscribes = [
      bridge.onExtensionStatus(setExtensionStatus),
      bridge.onOpAck((ack) => handleOpAck(evolu, ack)),
      bridge.onSensorBatch((batch) => {
        void handleSensorBatch(evolu, batch);
      }),
      bridge.onSourceSnapshot((snapshot: SourceSnapshot) => {
        void handleSourceSnapshot(evolu, snapshot);
      }),
    ];
    const loadDeviceName = async (): Promise<void> => {
      try {
        const config = await bridge.getConfig();
        setDeviceName(config.deviceName);
      } catch {
        // Plain-browser dev: keep the placeholder name.
      }
    };
    void loadDeviceName();
    return () => {
      setActiveEvolu(null);
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  }, [evolu]);

  // Reconnect retry: an extension socket appearing after a dry spell re-sends
  // every batch whose ops were never acked (offline pushes survive).
  const prevConnected = useRef(0);
  useEffect(() => {
    if (extensionStatus.connected > 0 && prevConnected.current === 0) {
      flushUnackedBatches();
    }
    prevConnected.current = extensionStatus.connected;
  }, [extensionStatus.connected]);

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

  const pushToTargets = (nodeIds: readonly string[]): void => {
    for (const target of actuatorTargets) {
      void pushNodes(evolu, target, nodeIds);
    }
  };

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

  const commitEdit = (args: {
    nodeId: string;
    title: string;
    url: string | null;
  }): void => {
    applyLibraryWrites(evolu, [
      bookmarkPatch(asNodeId(args.nodeId), {
        title: args.title,
        url: args.url === null ? undefined : args.url,
      }),
    ]);
  };

  const renameCollection = (collectionId: string, title: string): void => {
    applyLibraryWrites(evolu, [
      collectionPatch(asNodeId(collectionId), { name: title }),
    ]);
  };

  const createCollection = (parentId: string | null, title: string): void => {
    const nodeId = newNodeId();
    applyLibraryWrites(evolu, [
      collectionUpsert(nodeId, {
        deletedAt: null,
        name: title,
        parentId: parentId === null ? null : asNodeId(parentId),
      }),
    ]);
    pushToTargets([nodeId]);
  };

  // Keyboard/palette creation mints a real row immediately, then hands the id
  // to the sidebar so its inline rename form takes over — unnamed duplicates
  // never accumulate.
  const createCollectionThenRename = (): void => {
    const nodeId = newNodeId();
    applyLibraryWrites(evolu, [
      collectionUpsert(nodeId, {
        deletedAt: null,
        name: "New collection",
        parentId: null,
      }),
    ]);
    pushToTargets([nodeId]);
    setMainView("bookmarks");
    setPendingRenameId(nodeId);
  };

  // A parentId patch never un-trashes (unlike the old nodeMoved), so trashed
  // rows must never be moved; drops onto the node's own subtree are rejected
  // too (guards live in move-rules.planMove).
  const moveNode = (nodeId: string, collectionId: string | null): void => {
    const plan = planMove({ collectionId, nodeId, rows: allRows });
    if (plan === null) {
      return;
    }
    const node = allRows.find((row) => row.id === plan.draggedId);
    if (node === undefined) {
      return;
    }
    applyLibraryWrites(evolu, [
      node.kind === "collection"
        ? collectionPatch(asNodeId(plan.draggedId), {
            parentId: plan.parentId === null ? null : asNodeId(plan.parentId),
          })
        : bookmarkPatch(asNodeId(plan.draggedId), {
            parentId: plan.parentId === null ? null : asNodeId(plan.parentId),
          }),
    ]);
    pushToTargets([plan.draggedId]);
  };

  // No FK cascade: a trashed collection takes every live descendant with it —
  // one batch, then the whole set is pushed as remove ops.
  const trashNode = (nodeId: string): void => {
    const subtree = descendantIdsOf(allRows, nodeId);
    const ids = [...subtree].filter((id) => {
      const row = allRows.find((candidate) => candidate.id === id);
      return row !== undefined && row.deletedAt === null;
    });
    if (ids.length === 0) {
      return;
    }
    applyLibraryWrites(
      evolu,
      ids.map((id) => {
        const node = allRows.find((row) => row.id === id);
        const patch = { deletedAt: nowIso() };
        return node?.kind === "collection"
          ? collectionPatch(asNodeId(id), patch)
          : bookmarkPatch(asNodeId(id), { deletedAt: nowIso() });
      })
    );
    pushToTargets(ids);
  };

  const restoreNode = (nodeId: string): void => {
    const ids = [...descendantIdsOf(allRows, nodeId)];
    if (ids.length === 0) {
      return;
    }
    applyLibraryWrites(
      evolu,
      ids.map((id) => {
        const node = allRows.find((row) => row.id === id);
        const patch = { deletedAt: null };
        return node?.kind === "collection"
          ? collectionPatch(asNodeId(id), patch)
          : bookmarkPatch(asNodeId(id), { deletedAt: null });
      })
    );
  };

  const toggleFavorite = (nodeId: string, next: boolean): void => {
    applyLibraryWrites(evolu, [
      bookmarkPatch(asNodeId(nodeId), {
        favoritedAt: next ? nowIso() : null,
      }),
    ]);
  };

  const renameTag = (tagId: string, name: string): void => {
    applyLibraryWrites(evolu, [tagPatch(asTagId(tagId), { name })]);
  };

  // No FK cascade: untag every active join row, then trash the tag — one batch.
  const deleteTag = (tagId: string): void => {
    const now = nowIso();
    const untagWrites = usageRows
      .filter((row) => row.tagId === tagId)
      .map((row) =>
        bookmarkTagUpsert(asBookmarkTagId(row.id ?? ""), {
          bookmarkId: asNodeId(row.bookmarkId ?? ""),
          removedAt: now,
          tagId: asTagId(row.tagId ?? ""),
        })
      );
    applyLibraryWrites(evolu, [
      ...untagWrites,
      tagPatch(asTagId(tagId), { deletedAt: now }),
    ]);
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

  // View row selection: archive = trashed everywhere; favorites = flat;
  // unsorted = parentId-null; tag = flat tag filter; collection = children;
  // all = every live bookmark.
  const rawRows: readonly CardRow[] = (() => {
    if (libraryView === "archive") {
      return allBookmarkRows
        .filter((row) => row.deletedAt !== null)
        .map(toCardRow);
    }
    if (libraryView === "favorites") {
      return favoriteRows.map(toCardRow);
    }
    if (libraryView === "unsorted") {
      return unsortedRows.map(toCardRow);
    }
    if (activeTagId !== null) {
      return tagFlatRows.map(toCardRow);
    }
    if (currentCollectionId !== null) {
      return collectionRows.map(toCardRow);
    }
    return liveBookmarks.map(toCardRow);
  })();

  const rows = sortRows(rawRows, sortMode);
  const counts = {
    favorited: countsRow?.favorited ?? 0,
    live: countsRow?.live ?? 0,
    trashed: countsRow?.trashed ?? 0,
    unsorted: unsortedRows.length,
  };
  const title = (() => {
    if (libraryView === "archive") {
      return "Archived";
    }
    if (libraryView === "favorites") {
      return "Favorites";
    }
    if (libraryView === "unsorted") {
      return "Unsorted";
    }
    if (currentCollectionId !== null) {
      return collectionNameOf(currentCollectionId);
    }
    return "All bookmarks";
  })();

  const emptyNode = (() => {
    if (libraryView === "archive") {
      return (
        <EmptyState
          glyph={<ArchiveGlyph />}
          hint="Archived items rest here until you restore them."
          title="Archive is empty"
        />
      );
    }
    if (libraryView === "favorites") {
      return (
        <EmptyState
          glyph={<StarGlyph />}
          hint="Star a bookmark to pin it here."
          title="No favorites yet"
        />
      );
    }
    if (libraryView === "unsorted") {
      return (
        <EmptyState
          glyph={<InboxGlyph />}
          hint="Everything is filed. New top-level bookmarks land here."
          title="Nothing unsorted"
        />
      );
    }
    if (activeTag !== null) {
      return (
        <EmptyState
          hint="Add the tag from any bookmark's sheet."
          media={<TagChip label={activeTag.name} variant="rest" />}
          title={`Nothing tagged ${activeTag.name} yet`}
        />
      );
    }
    if (currentCollectionId !== null) {
      return (
        <EmptyState
          glyph={<FolderGlyph />}
          hint="Bookmarks you file here will appear. Drag cards in, or move them from the sheet."
          title={`Nothing in ${collectionNameOf(currentCollectionId)} yet`}
        />
      );
    }
    return (
      <EmptyState
        action={{
          label: "Add bookmark",
          onClick: () => {
            setSheet({ mode: "add" });
          },
        }}
        glyph={<InboxGlyph />}
        hint="Save your first link — paste a URL or press ⌘N."
        title="No bookmarks yet"
      />
    );
  })();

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
                <>
                  <div className="border-line app-drag flex h-[60px] shrink-0 items-center gap-2 border-b px-4.5">
                    <button
                      aria-label="Back to bookmarks"
                      className="text-ink-soft hover:bg-ink/5 hover:text-ink app-no-drag rounded-md p-1.5"
                      onClick={() => {
                        setMainView("bookmarks");
                      }}
                      type="button"
                    >
                      <svg
                        aria-hidden
                        className="size-4"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                      >
                        <path d="m15 6-6 6 6 6" />
                      </svg>
                    </button>
                    <h1 className="font-display text-ink text-xl leading-none font-bold tracking-[-0.02em]">
                      Settings
                    </h1>
                  </div>
                  <div className="app-no-drag flex flex-col gap-8 overflow-auto p-6">
                    <SourcesPanel />
                    <SyncPanel />
                    <AppearancePanel />
                    <section className="flex flex-col gap-2">
                      <h2 className="text-ink text-[15px] font-semibold">
                        Browsers
                      </h2>
                      <Button
                        className="w-fit"
                        disabled={syncingToBrowsers}
                        onClick={() => {
                          void reconcileAll();
                        }}
                        shape="pill"
                        size="sm"
                        variant="accent"
                      >
                        {syncingToBrowsers
                          ? "Syncing…"
                          : "Sync library to browsers"}
                      </Button>
                      <p className="text-ink-faint text-[11px]">
                        Pushes the local library into every connected extension
                        (creates missing bookmarks, updates changed ones).
                      </p>
                    </section>
                  </div>
                </>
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
