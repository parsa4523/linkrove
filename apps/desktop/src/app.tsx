// App shell: folder sidebar + virtualized list (or settings) + header with
// sync/extension dots. Wires the IPC bridge to the ingest pipeline.
import {
  bookmarks as bookmarkQueries,
  sources as sourceQueries,
} from "@bookmark/schema/queries";
import { useEffect, useMemo, useState } from "react";

import { BookmarkList } from "./features/bookmarks/bookmark-list";
import type { BreadcrumbEntry } from "./features/bookmarks/bookmark-list";
import { buildFolderTree, FolderTree } from "./features/bookmarks/folder-tree";
import type { TreeNodeRow } from "./features/bookmarks/folder-tree";
import { CommandPalette } from "./features/command/command-palette";
import { SourcesPanel } from "./features/settings/sources-panel";
import { SyncPanel } from "./features/settings/sync-panel";
import { handleOpAck, pushNodeUpserts } from "./lib/actuator";
import { bookmarkBridge } from "./lib/bridge";
import type { ExtensionStatus, SourceSnapshot } from "./lib/bridge";
import { handleSensorBatch, handleSourceSnapshot } from "./lib/diff-apply";
import { useAppStore } from "./livestore/store";

type MainView = "bookmarks" | "settings";

const COMMAND_KEY = "k";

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

export default function App() {
  const store = useAppStore();
  const treeRows = store.useQuery(bookmarkQueries.tree());
  const sourceRows = store.useQuery(sourceQueries.status());
  const status = store.useSyncStatus();
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });
  const [mainView, setMainView] = useState<MainView>("bookmarks");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const folders = useMemo(() => buildFolderTree(treeRows), [treeRows]);
  const breadcrumb = useMemo(
    () => buildBreadcrumb(treeRows, currentFolderId),
    [currentFolderId, treeRows]
  );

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

  const pushToBrowsers = (): void => {
    for (const source of sourceRows) {
      if (!source.enabled) {
        continue;
      }
      const target = pushTargetOf(source.id);
      if (target === null) {
        continue;
      }
      pushNodeUpserts(store, target);
    }
  };

  return (
    <div className="flex h-screen flex-col bg-neutral-950 text-neutral-100">
      <header className="flex items-center gap-4 border-b border-neutral-800 px-4 py-2">
        <h1 className="text-sm font-semibold">Bookmark</h1>
        <span
          className={`inline-block size-2 rounded-full ${
            status.isSynced ? "bg-emerald-400" : "bg-amber-400"
          }`}
          title={
            status.isSynced
              ? "Synced"
              : `${status.pendingCount} pending event(s)`
          }
        />
        <span
          className={`inline-block size-2 rounded-full ${
            extensionStatus.connected > 0 ? "bg-sky-400" : "bg-neutral-700"
          }`}
          title={`Extension sockets: ${extensionStatus.connected}`}
        />
        <span className="text-xs text-neutral-500">⌘K to jump</span>
        <div className="ml-auto flex items-center gap-2">
          <button
            className="rounded bg-neutral-800 px-3 py-1 text-xs hover:bg-neutral-700"
            onClick={pushToBrowsers}
            type="button"
          >
            Push local adds
          </button>
          <button
            className="rounded bg-neutral-800 px-3 py-1 text-xs hover:bg-neutral-700"
            onClick={() => {
              setMainView((previous) =>
                previous === "bookmarks" ? "settings" : "bookmarks"
              );
            }}
            type="button"
          >
            {mainView === "bookmarks" ? "Settings" : "Bookmarks"}
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="w-56 shrink-0 overflow-auto border-r border-neutral-800 p-2">
          <FolderTree
            activeFolderId={currentFolderId}
            nodes={folders}
            onSelect={setCurrentFolderId}
          />
        </aside>
        {mainView === "bookmarks" ? (
          <BookmarkList
            breadcrumb={breadcrumb}
            currentFolderId={currentFolderId}
            onNavigateFolder={setCurrentFolderId}
          />
        ) : (
          <main className="flex min-w-0 flex-1 flex-col gap-8 overflow-auto p-6">
            <SourcesPanel />
            <SyncPanel />
          </main>
        )}
      </div>
      <CommandPalette onOpenChange={setPaletteOpen} open={paletteOpen} />
    </div>
  );
}
