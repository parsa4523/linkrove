import { events } from "@bookmark/schema/livestore/events";
import { tables } from "@bookmark/schema/livestore/tables";
// Masonry card grid: the bookmark list reimagined as Pinterest-style columns
// of per-site cards. Keeps the folder breadcrumb + trash toggle; the add form
// moved to AddBookmarkDialog (opened from the dock/FAB). Reads the ui_prefs
// client document for the trash toggle; trash/restore commit LiveStore events.
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import { useMemo } from "react";

import { useAppStore } from "../../livestore/store";
import { BookmarkCard } from "./cards/bookmark-card";

export interface BreadcrumbEntry {
  id: string | null;
  title: string;
}

interface BookmarkGridProps {
  readonly breadcrumb: readonly BreadcrumbEntry[];
  readonly currentFolderId: string | null;
  readonly onNavigateFolder: (folderId: string | null) => void;
}

export const BookmarkGrid = ({
  breadcrumb,
  currentFolderId,
  onNavigateFolder,
}: BookmarkGridProps) => {
  const store = useAppStore();
  const [prefs, setPrefs] = store.useClientDocument(tables.ui_prefs);
  const { showTrashed } = prefs;
  const rows = store.useQuery(
    showTrashed
      ? bookmarkQueries.inFolderIncludingTrashed(currentFolderId)
      : bookmarkQueries.inFolder(currentFolderId)
  );
  const treeRows = store.useQuery(bookmarkQueries.tree());
  const childCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of treeRows) {
      if (row.parentId === null) {
        continue;
      }
      counts.set(row.parentId, (counts.get(row.parentId) ?? 0) + 1);
    }
    return counts;
  }, [treeRows]);

  const trashNode = (nodeId: string): void => {
    store.commit(events.nodeTrashed({ happenedAt: new Date(), nodeId }));
  };

  const restoreNode = (nodeId: string): void => {
    store.commit(events.nodeRestored({ happenedAt: new Date(), nodeId }));
  };

  return (
    <section className="app-no-drag flex min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 px-5 py-2.5 text-sm">
        {breadcrumb.map((entry, index) => (
          <span className="flex items-center gap-1.5" key={entry.id ?? "root"}>
            {index > 0 ? <span className="text-ink-faint">/</span> : null}
            <button
              className={`rounded-lg px-2 py-1 ${
                entry.id === currentFolderId
                  ? "bg-surface-muted text-ink font-medium"
                  : "text-ink-soft hover:bg-surface-muted/60"
              }`}
              onClick={() => {
                onNavigateFolder(entry.id);
              }}
              type="button"
            >
              {entry.title === "" ? "Untitled" : entry.title}
            </button>
          </span>
        ))}
        <label className="app-no-drag text-ink-soft ml-auto flex cursor-pointer items-center gap-2 text-xs">
          <input
            aria-label="Show trash"
            checked={showTrashed}
            className="size-3.5 accent-neutral-500"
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
      <div className="min-h-0 flex-1 overflow-auto px-5 pb-28">
        <div className="columns-1 gap-4 sm:columns-2 lg:columns-3 2xl:columns-4">
          {rows.map((row) => (
            <BookmarkCard
              childCount={
                row.kind === "folder" ? (childCounts.get(row.id) ?? 0) : null
              }
              key={row.id}
              onOpenFolder={onNavigateFolder}
              onRestore={restoreNode}
              onTrash={trashNode}
              row={row}
            />
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="border-line mt-6 flex flex-col items-center gap-2 rounded-2xl border border-dashed p-10 text-center">
            <p className="text-ink-soft text-sm font-medium">
              Nothing here yet
            </p>
            <p className="text-ink-faint text-xs">
              Add a bookmark with the + button below.
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
};
