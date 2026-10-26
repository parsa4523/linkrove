import { newId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import { tables } from "@bookmark/schema/livestore/tables";
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
// Main bookmark list: virtualized rows, folder breadcrumb, inline add form,
// trash/restore. Reads the ui_prefs client document for the trash toggle.
import { useVirtualizer } from "@tanstack/react-virtual";
import { generateKeyBetween } from "fractional-indexing";
import { useRef, useState } from "react";

import { useAppStore } from "../../livestore/store";

const ROW_HEIGHT = 40;

export interface BreadcrumbEntry {
  id: string | null;
  title: string;
}

interface BookmarkListProps {
  breadcrumb: BreadcrumbEntry[];
  currentFolderId: string | null;
  onNavigateFolder: (folderId: string | null) => void;
}

const hostnameOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

export const BookmarkList = ({
  breadcrumb,
  currentFolderId,
  onNavigateFolder,
}: BookmarkListProps) => {
  const store = useAppStore();
  const [prefs, setPrefs] = store.useClientDocument(tables.ui_prefs);
  const { showTrashed } = prefs;
  const rows = store.useQuery(
    showTrashed
      ? bookmarkQueries.inFolderIncludingTrashed(currentFolderId)
      : bookmarkQueries.inFolder(currentFolderId)
  );
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: () => ROW_HEIGHT,
    getScrollElement: () => parentRef.current,
    overscan: 10,
  });
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");

  const addBookmark = (): void => {
    const trimmedTitle = title.trim();
    const trimmedUrl = url.trim();
    if (trimmedTitle === "" || trimmedUrl === "") {
      return;
    }
    const lastRow = rows.length > 0 ? rows.at(-1) : undefined;
    store.commit(
      events.nodeUpserted({
        externalId: null,
        happenedAt: new Date(),
        kind: "bookmark",
        nodeId: newId("n"),
        orderKey: generateKeyBetween(lastRow?.orderKey ?? null, null),
        originClientId: store.clientId,
        parentId: currentFolderId,
        sourceBrowser: null,
        sourceProfile: null,
        title: trimmedTitle,
        url: trimmedUrl,
      })
    );
    setTitle("");
    setUrl("");
  };

  const trashNode = (nodeId: string): void => {
    store.commit(events.nodeTrashed({ happenedAt: new Date(), nodeId }));
  };

  const restoreNode = (nodeId: string): void => {
    store.commit(events.nodeRestored({ happenedAt: new Date(), nodeId }));
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-neutral-800 px-4 py-2 text-sm">
        {breadcrumb.map((entry, index) => (
          <span className="flex items-center gap-1" key={entry.id ?? "root"}>
            {index > 0 ? <span className="text-neutral-600">/</span> : null}
            <button
              className={`rounded px-1 ${
                entry.id === currentFolderId
                  ? "text-neutral-100"
                  : "text-neutral-400 hover:text-neutral-200"
              }`}
              onClick={() => onNavigateFolder(entry.id)}
              type="button"
            >
              {entry.title === "" ? "Untitled" : entry.title}
            </button>
          </span>
        ))}
        <label className="ml-auto flex items-center gap-2 text-xs text-neutral-400">
          <input
            checked={showTrashed}
            onChange={() => {
              setPrefs((previous) => ({
                ...previous,
                showTrashed: !previous.showTrashed,
              }));
            }}
            type="checkbox"
          />
          Show trash
        </label>
      </div>
      <form
        className="flex items-center gap-2 border-b border-neutral-800 px-4 py-2"
        onSubmit={(event) => {
          event.preventDefault();
          addBookmark();
        }}
      >
        <input
          className="w-48 rounded bg-neutral-900 px-2 py-1 text-sm text-neutral-100 placeholder-neutral-600 outline-none focus:ring-1 focus:ring-neutral-600"
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Title"
          value={title}
        />
        <input
          className="min-w-0 flex-1 rounded bg-neutral-900 px-2 py-1 text-sm text-neutral-100 placeholder-neutral-600 outline-none focus:ring-1 focus:ring-neutral-600"
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://example.com"
          value={url}
        />
        <button
          className="rounded bg-neutral-800 px-3 py-1 text-sm text-neutral-100 hover:bg-neutral-700 disabled:opacity-40"
          disabled={title.trim() === "" || url.trim() === ""}
          type="submit"
        >
          Add
        </button>
      </form>
      <div className="min-h-0 flex-1 overflow-auto" ref={parentRef}>
        <div
          className="relative w-full"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            if (row === undefined) {
              return null;
            }
            const isFolder = row.kind === "folder";
            const trashed = row.deletedAt !== null;
            return (
              <div
                className="absolute left-0 flex w-full items-center gap-3 px-4 text-sm"
                key={item.key}
                style={{
                  height: item.size,
                  top: item.start,
                }}
              >
                {isFolder ? (
                  <button
                    className="truncate rounded px-1 text-left text-neutral-100 hover:underline"
                    onClick={() => onNavigateFolder(row.id)}
                    type="button"
                  >
                    {row.title === "" ? "Untitled folder" : row.title}
                  </button>
                ) : (
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="truncate text-neutral-100">
                      {row.title === "" ? "Untitled" : row.title}
                    </span>
                    <span className="truncate text-xs text-neutral-500">
                      {row.url ?? ""}
                    </span>
                    <span className="ml-auto shrink-0 text-xs text-neutral-600">
                      {row.url === null ? "" : hostnameOf(row.url)}
                    </span>
                  </span>
                )}
                {trashed ? (
                  <button
                    className="shrink-0 rounded px-2 py-0.5 text-xs text-emerald-300 hover:bg-neutral-800"
                    onClick={() => restoreNode(row.id)}
                    type="button"
                  >
                    Restore
                  </button>
                ) : (
                  <button
                    className="shrink-0 rounded px-2 py-0.5 text-xs text-red-300 hover:bg-neutral-800"
                    onClick={() => trashNode(row.id)}
                    type="button"
                  >
                    Trash
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-8 text-sm text-neutral-500">
            Nothing here yet — add a bookmark above.
          </p>
        ) : null}
      </div>
    </section>
  );
};
