// App shell (Doop redesign): transparent sidebar rail over the canvas —
// wordmark, ⌘K search, Library/Collections/Browsers/Tags sections, sync footer —
// beside a floating white panel (toolbar + masonry wall or settings). Wires
// the IPC bridge to the ingest pipeline; dnd spans sidebar + wall.
import { newId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import { tables } from "@bookmark/schema/livestore/tables";
import { appendOrderKey } from "@bookmark/schema/order";
import {
  bookmarks as bookmarkQueries,
  sources as sourceQueries,
  tags as tagQueries,
} from "@bookmark/schema/queries";
import { MotionConfig } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { BookmarkGrid } from "./features/bookmarks/bookmark-grid";
import { BookmarkSheet } from "./features/bookmarks/bookmark-sheet";
import type { SheetRequest } from "./features/bookmarks/bookmark-sheet";
import type { CardRow } from "./features/bookmarks/cards/bookmark-card";
import { BookmarkDndContext } from "./features/bookmarks/dnd-context";
import { ListView } from "./features/bookmarks/list-view";
import {
  descendantIdsOf,
  planMove,
  planReorder,
} from "./features/bookmarks/move-rules";
import type { ReorderIntent } from "./features/bookmarks/move-rules";
import { sortRows } from "./features/bookmarks/sort-rows";
import type { SortMode } from "./features/bookmarks/sort-rows";
import { Toolbar } from "./features/bookmarks/toolbar";
import { CommandPalette } from "./features/command/command-palette";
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
  pushCollectionOrder,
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
import { useAppStore } from "./livestore/store";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { ArchiveGlyph, FolderGlyph, InboxGlyph, StarGlyph } from "./ui/glyphs";
import { TagChip } from "./ui/tag-chip";

type MainView = "bookmarks" | "settings";

const COMMAND_KEY = "k";

interface RowLite {
  readonly id: string;
  readonly kind: string;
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

const pushTargetOf = (
  sourceId: string
): { browser: string; profile: string } | null => {
  const separator = sourceId.indexOf(":");
  if (separator <= 0 || separator === sourceId.length - 1) {
    return null;
  }
  return {
    browser: sourceId.slice(0, separator),
    profile: sourceId.slice(separator + 1),
  };
};

export default function App() {
  const store = useAppStore();
  const treeRows = store.useQuery(bookmarkQueries.tree());
  const allRows = store.useQuery(bookmarkQueries.allIncludingTrashed());
  const sourceRows = store.useQuery(sourceQueries.status());
  const tagRows = store.useQuery(tagQueries.listWithCounts());
  const usageRows = store.useQuery(tagQueries.usage());
  const [countsRow] = store.useQuery(bookmarkQueries.libraryCounts());
  const favoriteRows = store.useQuery(bookmarkQueries.favorites());
  const [prefs, setPrefs] = store.useClientDocument(tables.ui_prefs);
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
  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const collectionRows = store.useQuery(
    bookmarkQueries.inCollection(currentCollectionId)
  );
  const tagFlatRows = store.useQuery(bookmarkQueries.inTag(activeTagId ?? ""));
  useTheme();

  const collections = useMemo(() => buildCollections(treeRows), [treeRows]);
  const collectionTitles = useMemo(
    () => new Map(treeRows.map((row) => [row.id, row.title])),
    [treeRows]
  );
  const collectionNameOf = (collectionId: string | null): string => {
    if (collectionId === null) {
      return "Library";
    }
    const title = collectionTitles.get(collectionId);
    return title === undefined || title === "" ? "Untitled" : title;
  };
  const activeTag = useMemo(
    () => tagRows.find((row) => row.tagId === activeTagId) ?? null,
    [activeTagId, tagRows]
  );
  const sortMode: SortMode = prefs.sortMode;
  const viewMode = prefs.viewMode ?? "grid";

  // A deleted tag must not keep filtering the grid.
  useEffect(() => {
    if (
      activeTagId !== null &&
      !tagRows.some((row) => row.tagId === activeTagId)
    ) {
      setActiveTagId(null);
    }
  }, [activeTagId, tagRows]);

  useEffect(() => {
    const bridge = bookmarkBridge();
    const unsubscribes = [
      bridge.onExtensionStatus(setExtensionStatus),
      bridge.onOpAck((ack) => handleOpAck(store, ack)),
      bridge.onSensorBatch((batch) => handleSensorBatch(store, batch)),
      bridge.onSourceSnapshot((snapshot: SourceSnapshot) =>
        handleSourceSnapshot(store, snapshot)
      ),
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
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  }, [store]);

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
      if (!source.enabled) {
        continue;
      }
      const target = pushTargetOf(source.id);
      if (target !== null && target.profile === SENSOR_PROFILE) {
        targets.push(target);
      }
    }
    return targets;
  }, [sourceRows]);

  const pushToTargets = (nodeIds: readonly string[]): void => {
    for (const target of actuatorTargets) {
      pushNodes(store, target, nodeIds);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const commandHeld = event.metaKey || event.ctrlKey;
      if (commandHeld && event.key.toLowerCase() === COMMAND_KEY) {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      // ⌘N opens the add sheet; ⇧⌘N creates a collection (also in the ⌘K
      // Commands section).
      if (commandHeld && event.key.toLowerCase() === "n") {
        event.preventDefault();
        if (event.shiftKey) {
          const nodeId = newId("n");
          store.commit(
            events.nodeUpserted({
              externalId: null,
              happenedAt: new Date(),
              kind: "collection",
              nodeId,
              orderKey: appendOrderKey(
                treeRows
                  .filter((row) => row.parentId === null)
                  .map((row) => row.orderKey)
              ),
              originClientId: store.clientId,
              parentId: null,
              sourceBrowser: null,
              sourceProfile: null,
              title: "New collection",
              url: null,
            })
          );
          pushToTargets([nodeId]);
          return;
        }
        setSheet({ mode: "add" });
        return;
      }
      // ⌘G toggles grid/list; ⌘, opens settings (⌘K Commands section too).
      if (commandHeld && event.key.toLowerCase() === "g") {
        event.preventDefault();
        setPrefs((previous) => ({
          ...previous,
          viewMode: (previous.viewMode ?? "grid") === "grid" ? "list" : "grid",
        }));
        return;
      }
      if (commandHeld && event.key === ",") {
        event.preventDefault();
        setMainView("settings");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  /** Full push pass: creates for unmapped, updates/moves for divergence. */
  const reconcileAll = (): void => {
    for (const target of actuatorTargets) {
      reconcileBrowsers(store, target);
    }
  };

  const commitEdit = (args: {
    nodeId: string;
    title: string;
    url: string | null;
  }): void => {
    store.commit(
      events.nodeRenamed({
        happenedAt: new Date(),
        nodeId: args.nodeId,
        title: args.title,
        url: args.url,
      })
    );
    pushToTargets([args.nodeId]);
  };

  const renameCollection = (collectionId: string, title: string): void => {
    commitEdit({ nodeId: collectionId, title, url: null });
  };

  const createCollection = (parentId: string | null, title: string): void => {
    const nodeId = newId("n");
    store.commit(
      events.nodeUpserted({
        externalId: null,
        happenedAt: new Date(),
        kind: "collection",
        nodeId,
        orderKey: appendOrderKey(
          treeRows
            .filter((row) => row.parentId === parentId)
            .map((row) => row.orderKey)
        ),
        originClientId: store.clientId,
        parentId,
        sourceBrowser: null,
        sourceProfile: null,
        title,
        url: null,
      })
    );
    pushToTargets([nodeId]);
  };

  // nodeMoved un-trashes, so trashed rows must never be moved; drops onto the
  // node's own subtree are rejected too (guards live in move-rules.planMove).
  const moveNode = (nodeId: string, collectionId: string | null): void => {
    const plan = planMove({ collectionId, nodeId, rows: allRows });
    if (plan === null) {
      return;
    }
    store.commit(
      events.nodeMoved({
        happenedAt: new Date(),
        nodeId: plan.draggedId,
        orderKey: plan.orderKey,
        parentId: plan.parentId,
      })
    );
    pushToTargets([nodeId]);
  };

  const reorder = (intent: ReorderIntent): void => {
    const plan = planReorder({
      draggedId: intent.draggedId,
      hoverId: intent.hoverId,
      placeBefore: intent.placeBefore,
      rows: allRows,
    });
    if (plan === null) {
      return;
    }
    store.commit(
      events.nodeMoved({
        happenedAt: new Date(),
        nodeId: plan.draggedId,
        orderKey: plan.orderKey,
        parentId: plan.parentId,
      })
    );
    for (const target of actuatorTargets) {
      pushCollectionOrder(store, target, plan.parentId);
    }
  };

  // No FK cascade: a trashed collection takes every live descendant with it — one
  // atomic batch, then the whole set is pushed as remove ops.
  const trashNode = (nodeId: string): void => {
    const subtree = descendantIdsOf(allRows, nodeId);
    const happenedAt = new Date();
    const ids = [...subtree].filter((id) => {
      const row = allRows.find((candidate) => candidate.id === id);
      return row !== undefined && row.deletedAt === null;
    });
    if (ids.length === 0) {
      return;
    }
    store.commit(
      ...ids.map((id) => events.nodeTrashed({ happenedAt, nodeId: id }))
    );
    pushToTargets(ids);
  };

  const restoreNode = (nodeId: string): void => {
    const happenedAt = new Date();
    const ids = [...descendantIdsOf(allRows, nodeId)];
    if (ids.length === 0) {
      return;
    }
    store.commit(
      ...ids.map((id) => events.nodeRestored({ happenedAt, nodeId: id }))
    );
  };

  const toggleFavorite = (nodeId: string, next: boolean): void => {
    store.commit(
      events.nodeFavoriteSet({
        favorited: next,
        happenedAt: new Date(),
        nodeId,
      })
    );
  };

  const renameTag = (tagId: string, name: string): void => {
    store.commit(events.tagRenamed({ happenedAt: new Date(), name, tagId }));
  };

  // No FK cascade: untag every active join row, then trash — one atomic batch.
  const deleteTag = (tagId: string): void => {
    const happenedAt = new Date();
    const untagEvents = usageRows
      .filter((row) => row.tagId === tagId)
      .map((row) =>
        events.nodeUntagged({ bookmarkTagsId: row.id, happenedAt })
      );
    store.commit(...untagEvents, events.tagTrashed({ happenedAt, tagId }));
  };

  const selectCollection = (collectionId: string | null): void => {
    setCurrentCollectionId(collectionId);
    setLibraryView("all");
    setMainView("bookmarks");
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
  // tag = flat tag filter; collection = children; all = every live bookmark.
  const rawRows: readonly CardRow[] = (() => {
    if (libraryView === "archive") {
      return allRows.filter(
        (row) => row.deletedAt !== null && row.kind !== "collection"
      );
    }
    if (libraryView === "favorites") {
      return favoriteRows;
    }
    if (activeTagId !== null) {
      return tagFlatRows;
    }
    if (currentCollectionId !== null) {
      return collectionRows.filter((row) => row.kind !== "collection");
    }
    return treeRows.filter((row) => row.kind === "bookmark");
  })();

  const rows = sortRows(rawRows, sortMode);
  const counts = {
    favorited: countsRow?.favorited ?? 0,
    live: countsRow?.live ?? 0,
    trashed: countsRow?.trashed ?? 0,
  };
  const title = (() => {
    if (libraryView === "archive") {
      return "Archived";
    }
    if (libraryView === "favorites") {
      return "Favorites";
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
    onEditTags: (nodeId: string) => {
      setSheet({ mode: "edit", nodeId });
    },
    onMoveTo: (nodeId: string) => {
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

  return (
    <MotionConfig reducedMotion="user">
      <div className="text-ink flex h-screen min-w-0">
        <BookmarkDndContext onMoveNode={moveNode} onReorder={reorder}>
          <Sidebar
            activeCollectionId={currentCollectionId}
            activeTagId={activeTagId}
            activeView={libraryView}
            counts={counts}
            deviceName={deviceName}
            collections={collections}
            onCreateCollection={createCollection}
            onDeleteTag={deleteTag}
            onOpenPalette={() => {
              setPaletteOpen(true);
            }}
            onOpenSettings={() => {
              setMainView("settings");
            }}
            onRenameCollection={renameCollection}
            onRenameTag={renameTag}
            onSelectCollection={selectCollection}
            onSelectTag={selectTag}
            onSelectView={selectView}
            sourceRows={sourceRows}
            tagRows={tagRows}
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
                    onSortMode={(mode) => {
                      setPrefs((previous) => ({
                        ...previous,
                        sortMode: mode,
                      }));
                    }}
                    onViewMode={(mode) => {
                      setPrefs((previous) => ({
                        ...previous,
                        viewMode: mode,
                      }));
                    }}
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
                  <div className="border-line app-drag flex h-[60px] shrink-0 items-center border-b px-4.5">
                    <h1 className="font-display text-ink text-xl leading-none font-bold tracking-[-0.02em]">
                      Settings
                    </h1>
                  </div>
                  <div className="app-no-drag flex flex-col gap-8 overflow-auto p-6">
                    <SourcesPanel />
                    <SyncPanel />
                    <AppearancePanel />
                    <section className="flex flex-col gap-2">
                      <h2 className="font-display text-ink text-sm font-semibold">
                        Browsers
                      </h2>
                      <Button
                        className="w-fit"
                        onClick={reconcileAll}
                        shape="pill"
                        size="sm"
                        variant="accent"
                      >
                        Sync library to browsers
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
            createCollection(null, "New collection");
          }}
          onOpenChange={setPaletteOpen}
          onOpenSettings={() => {
            setMainView("settings");
          }}
          onToggleView={() => {
            setPrefs((previous) => ({
              ...previous,
              viewMode:
                (previous.viewMode ?? "grid") === "grid" ? "list" : "grid",
            }));
          }}
          open={paletteOpen}
        />
      </div>
    </MotionConfig>
  );
}
