// App shell: light card-grid redesign. Header (drag region) with status dots
// + push/theme buttons, slim folder sidebar (folder tree + tag browser),
// masonry BookmarkGrid, floating bottom dock (bookmarks / search / settings)
// and a + FAB opening the add-bookmark dialog. Wires the IPC bridge to the
// ingest pipeline.
import { newId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import { appendOrderKey, orderKeyBetween } from "@bookmark/schema/order";
import {
  bookmarks as bookmarkQueries,
  sources as sourceQueries,
  tags as tagQueries,
} from "@bookmark/schema/queries";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { AddBookmarkDialog } from "./features/bookmarks/add-bookmark-dialog";
import { BookmarkGrid } from "./features/bookmarks/bookmark-grid";
import type {
  BreadcrumbEntry,
  ReorderIntent,
} from "./features/bookmarks/bookmark-grid";
import { EditBookmarkDialog } from "./features/bookmarks/edit-bookmark-dialog";
import {
  buildFolderTree,
  descendantIdsOf,
  FolderTree,
} from "./features/bookmarks/folder-tree";
import type { TreeNodeRow } from "./features/bookmarks/folder-tree";
import { MoveToDialog } from "./features/bookmarks/move-to-dialog";
import { CommandPalette } from "./features/command/command-palette";
import { SourcesPanel } from "./features/settings/sources-panel";
import { SyncPanel } from "./features/settings/sync-panel";
import { TagPickerDialog } from "./features/tags/tag-picker-dialog";
import { TagSection } from "./features/tags/tag-section";
import { useTheme } from "./features/theme/use-theme";
import type { ThemeSetting } from "./features/theme/use-theme";
import {
  flushUnackedBatches,
  handleOpAck,
  pushFolderOrder,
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

type MainView = "bookmarks" | "settings";

const COMMAND_KEY = "k";

const THEME_GLYPH: Record<ThemeSetting, string> = {
  dark: "☾",
  light: "☀",
  system: "◐",
};

const GridGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z" />
  </svg>
);

const PlusGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeWidth="2"
    viewBox="0 0 24 24"
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
);

const SearchGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeWidth="2"
    viewBox="0 0 24 24"
  >
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-3.8-3.8" />
  </svg>
);

const GearGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.8"
    viewBox="0 0 24 24"
  >
    <circle cx="12" cy="12" r="3.2" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
  </svg>
);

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

const buildBreadcrumb = (
  rows: readonly TreeNodeRow[],
  folderId: string | null
): BreadcrumbEntry[] => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const path: BreadcrumbEntry[] = [];
  let cursor = folderId;
  while (cursor !== null) {
    const row = byId.get(cursor);
    if (row === undefined) {
      break;
    }
    path.unshift({ id: row.id, title: row.title });
    cursor = row.parentId;
  }
  return [{ id: null, title: "All bookmarks" }, ...path];
};

interface DockButtonProps {
  readonly active: boolean;
  readonly children: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}

const DockButton = ({ active, children, label, onClick }: DockButtonProps) => (
  <button
    aria-label={label}
    className={`rounded-full p-2.5 transition-colors ${
      active
        ? "bg-surface-muted text-ink"
        : "text-ink-faint hover:bg-surface-muted/60 hover:text-ink"
    }`}
    onClick={onClick}
    title={label}
    type="button"
  >
    {children}
  </button>
);

export default function App() {
  const store = useAppStore();
  const treeRows = store.useQuery(bookmarkQueries.tree());
  const allRows = store.useQuery(bookmarkQueries.allIncludingTrashed());
  const sourceRows = store.useQuery(sourceQueries.status());
  const status = store.useSyncStatus();
  const tagRows = store.useQuery(tagQueries.listWithCounts());
  const usageRows = store.useQuery(tagQueries.usage());
  const [activeTagId, setActiveTagId] = useState<string | null>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [editNodeId, setEditNodeId] = useState<string | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });
  const [mainView, setMainView] = useState<MainView>("bookmarks");
  const [moveToNodeId, setMoveToNodeId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [tagPickerNodeId, setTagPickerNodeId] = useState<string | null>(null);
  const folders = useMemo(() => buildFolderTree(treeRows), [treeRows]);
  const breadcrumb = useMemo(
    () => buildBreadcrumb(treeRows, currentFolderId),
    [currentFolderId, treeRows]
  );
  const activeTag = useMemo(
    () => tagRows.find((row) => row.tagId === activeTagId) ?? null,
    [activeTagId, tagRows]
  );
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
  const { cycleTheme, theme } = useTheme();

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
    return () => {
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  }, [store]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === COMMAND_KEY
      ) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Reconnect retry: an extension socket appearing after a dry spell re-sends
  // every batch whose ops were never acked (offline pushes survive).
  const prevConnected = useRef(0);
  useEffect(() => {
    if (extensionStatus.connected > 0 && prevConnected.current === 0) {
      flushUnackedBatches();
    }
    prevConnected.current = extensionStatus.connected;
  }, [extensionStatus.connected]);

  const pushToTargets = (nodeIds: readonly string[]): void => {
    for (const target of actuatorTargets) {
      pushNodes(store, target, nodeIds);
    }
  };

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

  const createFolder = (title: string): void => {
    const nodeId = newId("n");
    store.commit(
      events.nodeUpserted({
        externalId: null,
        happenedAt: new Date(),
        kind: "folder",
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
        title,
        url: null,
      })
    );
    pushToTargets([nodeId]);
  };

  const renameFolder = (folderId: string, title: string): void => {
    commitEdit({ nodeId: folderId, title, url: null });
  };

  // nodeMoved un-trashes, so trashed rows must never be moved; drops onto the
  // node's own subtree are rejected too.
  const moveNode = (nodeId: string, folderId: string | null): void => {
    const rowsById = new Map(allRows.map((row) => [row.id, row]));
    const node = rowsById.get(nodeId);
    if (node === undefined || node.deletedAt !== null) {
      return;
    }
    if (node.parentId === folderId) {
      return;
    }
    if (folderId !== null && descendantIdsOf(allRows, nodeId).has(folderId)) {
      return;
    }
    const siblingKeys = allRows
      .filter((row) => row.parentId === folderId && row.id !== nodeId)
      .map((row) => row.orderKey);
    store.commit(
      events.nodeMoved({
        happenedAt: new Date(),
        nodeId,
        orderKey: appendOrderKey(siblingKeys),
        parentId: folderId,
      })
    );
    pushToTargets([nodeId]);
  };

  const reorder = (intent: ReorderIntent): void => {
    const { draggedId, hoverId, placeBefore } = intent;
    const rowsById = new Map(allRows.map((row) => [row.id, row]));
    const dragged = rowsById.get(draggedId);
    const hover = rowsById.get(hoverId);
    if (dragged === undefined || hover === undefined) {
      return;
    }
    if (dragged.parentId !== hover.parentId) {
      return;
    }
    const siblings = allRows
      .filter(
        (row) => row.parentId === dragged.parentId && row.id !== draggedId
      )
      .toSorted((a, b) => (a.orderKey < b.orderKey ? -1 : 1));
    const hoverIndex = siblings.findIndex((row) => row.id === hoverId);
    if (hoverIndex === -1) {
      return;
    }
    const afterNode = placeBefore
      ? siblings[hoverIndex - 1]
      : siblings[hoverIndex];
    const beforeNode = placeBefore
      ? siblings[hoverIndex]
      : siblings[hoverIndex + 1];
    const orderKey = orderKeyBetween(
      afterNode?.orderKey ?? null,
      beforeNode?.orderKey ?? null
    );
    if (orderKey === dragged.orderKey) {
      return;
    }
    store.commit(
      events.nodeMoved({
        happenedAt: new Date(),
        nodeId: draggedId,
        orderKey,
        parentId: dragged.parentId,
      })
    );
    for (const target of actuatorTargets) {
      pushFolderOrder(store, target, dragged.parentId);
    }
  };

  // No FK cascade: a trashed folder takes every live descendant with it — one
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

  return (
    <div className="bg-canvas text-ink flex h-screen flex-col">
      <header className="app-drag border-line flex items-center gap-3 border-b py-2.5 pr-4 pl-(--titlebar-inset)">
        <h1 className="text-sm font-semibold tracking-tight">Bookmark</h1>
        <span
          aria-label="Sync status"
          className={`ml-1 inline-block size-2 rounded-full ${
            status.isSynced ? "bg-emerald-400" : "bg-amber-400"
          }`}
          title={
            status.isSynced
              ? "Synced"
              : `${String(status.pendingCount)} pending event(s)`
          }
        />
        <span
          aria-label="Extension status"
          className={`inline-block size-2 rounded-full ${
            extensionStatus.connected > 0
              ? "bg-sky-400"
              : "bg-neutral-300 dark:bg-neutral-700"
          }`}
          title={`Extension sockets: ${String(extensionStatus.connected)}`}
        />
        <div className="app-no-drag ml-auto flex items-center gap-2">
          <button
            className="text-ink-soft hover:bg-surface-muted rounded-lg px-2.5 py-1 text-xs"
            onClick={reconcileAll}
            type="button"
          >
            Sync to browsers
          </button>
          <button
            aria-label={`Theme: ${theme} (click to cycle)`}
            className="text-ink-soft hover:bg-surface-muted rounded-lg px-2.5 py-1 text-xs"
            onClick={cycleTheme}
            type="button"
          >
            {THEME_GLYPH[theme]}
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="border-line w-52 shrink-0 overflow-auto border-r px-2 py-3">
          <FolderTree
            activeFolderId={currentFolderId}
            nodes={folders}
            onCreateFolder={createFolder}
            onDropNode={moveNode}
            onRenameFolder={renameFolder}
            onSelect={setCurrentFolderId}
          />
          <TagSection
            activeTagId={activeTagId}
            onDeleteTag={deleteTag}
            onRenameTag={renameTag}
            onSelectTag={setActiveTagId}
            rows={tagRows}
          />
        </aside>
        {mainView === "bookmarks" ? (
          <BookmarkGrid
            activeTag={activeTag}
            breadcrumb={breadcrumb}
            currentFolderId={currentFolderId}
            onClearTag={() => {
              setActiveTagId(null);
            }}
            onEdit={(nodeId) => {
              setEditNodeId(nodeId);
            }}
            onEditTags={(nodeId) => {
              setTagPickerNodeId(nodeId);
            }}
            onMoveTo={(nodeId) => {
              setMoveToNodeId(nodeId);
            }}
            onNavigateFolder={setCurrentFolderId}
            onReorder={reorder}
            onRestore={restoreNode}
            onTrash={trashNode}
          />
        ) : (
          <main className="flex min-w-0 flex-1 flex-col gap-8 overflow-auto p-6">
            <SourcesPanel />
            <SyncPanel />
          </main>
        )}
      </div>
      <nav
        aria-label="Dock"
        className="app-no-drag border-line bg-surface/90 shadow-float fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border p-1.5 backdrop-blur"
      >
        <DockButton
          active={mainView === "bookmarks"}
          label="Bookmarks"
          onClick={() => {
            setMainView("bookmarks");
          }}
        >
          <GridGlyph className="size-4.5" />
        </DockButton>
        <DockButton
          active={false}
          label="Add bookmark"
          onClick={() => {
            setAddOpen(true);
          }}
        >
          <PlusGlyph className="size-4.5" />
        </DockButton>
        <DockButton
          active={false}
          label="Search (Command K)"
          onClick={() => {
            setPaletteOpen(true);
          }}
        >
          <SearchGlyph className="size-4.5" />
        </DockButton>
        <DockButton
          active={mainView === "settings"}
          label="Settings"
          onClick={() => {
            setMainView("settings");
          }}
        >
          <GearGlyph className="size-4.5" />
        </DockButton>
      </nav>
      <button
        aria-label="Add bookmark FAB"
        className="app-no-drag shadow-float fixed right-6 bottom-20 z-40 flex size-12 items-center justify-center rounded-full bg-neutral-900 text-white transition-transform hover:scale-105 dark:bg-white dark:text-neutral-900"
        onClick={() => {
          setAddOpen(true);
        }}
        type="button"
      >
        <PlusGlyph className="size-5" />
      </button>
      <AddBookmarkDialog
        currentFolderId={currentFolderId}
        onClose={() => {
          setAddOpen(false);
        }}
        open={addOpen}
      />
      <TagPickerDialog
        nodeId={tagPickerNodeId}
        onClose={() => {
          setTagPickerNodeId(null);
        }}
        open={tagPickerNodeId !== null}
      />
      <EditBookmarkDialog
        nodeId={editNodeId}
        onClose={() => {
          setEditNodeId(null);
        }}
        onCommit={commitEdit}
        open={editNodeId !== null}
      />
      <MoveToDialog
        nodeId={moveToNodeId}
        onClose={() => {
          setMoveToNodeId(null);
        }}
        onMove={(folderId) => {
          if (moveToNodeId !== null) {
            moveNode(moveToNodeId, folderId);
          }
        }}
        open={moveToNodeId !== null}
      />
      <CommandPalette onOpenChange={setPaletteOpen} open={paletteOpen} />
    </div>
  );
}
