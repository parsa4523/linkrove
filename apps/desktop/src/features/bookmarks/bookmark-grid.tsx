import { tables } from "@bookmark/schema/livestore/tables";
// Masonry card grid: the bookmark list reimagined as Pinterest-style columns
// of per-site cards. Keeps the folder breadcrumb + trash toggle; the add form
// moved to AddBookmarkDialog (opened from the dock/FAB). Reads the ui_prefs
// client document for the trash toggle; trash/restore commit LiveStore events.
// An active tag composes with the folder: grid = folder ∩ tag. Cards are
// drag sources (move to sidebar folder) and reorder drop targets (native
// HTML5 DnD, vertical midpoint decides before/after; CSS-columns masonry is
// column-major, so semantics are "before/after the hovered card in list
// order").
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import type { DragEvent } from "react";
import { useMemo, useState } from "react";

import { hasDragNode, readDragNode } from "../../lib/dnd";
import { useAppStore } from "../../livestore/store";
import { BookmarkCard } from "./cards/bookmark-card";
import type { CardRow } from "./cards/bookmark-card";

export interface BreadcrumbEntry {
  id: string | null;
  title: string;
}

export interface ActiveTag {
  readonly name: string;
  readonly tagId: string;
}

export interface ReorderIntent {
  readonly draggedId: string;
  readonly hoverId: string;
  readonly placeBefore: boolean;
}

interface BookmarkGridProps {
  readonly activeTag?: ActiveTag | null;
  readonly breadcrumb: readonly BreadcrumbEntry[];
  readonly currentFolderId: string | null;
  readonly onClearTag?: () => void;
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
  readonly onNavigateFolder: (folderId: string | null) => void;
  readonly onReorder?: (intent: ReorderIntent) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTrash: (nodeId: string) => void;
}

interface DropEdge {
  hoverId: string;
  placeBefore: boolean;
}

/** Vertical midpoint of the hovered card decides the insertion edge. */
const edgeOf = (event: DragEvent, hoverId: string): DropEdge => {
  const rect = event.currentTarget.getBoundingClientRect();
  return {
    hoverId,
    placeBefore: event.clientY < rect.top + rect.height / 2,
  };
};

const edgeLabelFor = (
  dropEdge: DropEdge | null,
  rowId: string
): "after" | "before" | null => {
  if (dropEdge === null || dropEdge.hoverId !== rowId) {
    return null;
  }
  return dropEdge.placeBefore ? "before" : "after";
};

export const BookmarkGrid = ({
  activeTag = null,
  breadcrumb,
  currentFolderId,
  onClearTag,
  onEdit,
  onEditTags,
  onMoveTo,
  onNavigateFolder,
  onReorder,
  onRestore,
  onTrash,
}: BookmarkGridProps) => {
  const store = useAppStore();
  const [prefs, setPrefs] = store.useClientDocument(tables.ui_prefs);
  const { showTrashed } = prefs;
  const baseRows = showTrashed
    ? bookmarkQueries.inFolderIncludingTrashed(currentFolderId)
    : bookmarkQueries.inFolder(currentFolderId);
  const rows: readonly CardRow[] = store.useQuery(
    activeTag === null
      ? baseRows
      : bookmarkQueries.inFolderWithTag({
          includeTrashed: showTrashed,
          parentId: currentFolderId,
          tagId: activeTag.tagId,
        })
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

  // Grid reorder DnD: vertical midpoint of the hovered card decides
  // before/after; the ring marks the insertion edge.
  const [dropEdge, setDropEdge] = useState<DropEdge | null>(null);

  const handleCardDragOver = (event: DragEvent, hoverId: string): void => {
    if (!hasDragNode(event)) {
      return;
    }
    event.preventDefault();
    const edge = edgeOf(event, hoverId);
    setDropEdge((previous) =>
      previous?.hoverId === edge.hoverId &&
      previous.placeBefore === edge.placeBefore
        ? previous
        : edge
    );
  };

  const handleCardDrop = (event: DragEvent, hoverId: string): void => {
    event.preventDefault();
    setDropEdge(null);
    const draggedId = readDragNode(event);
    if (draggedId !== null && draggedId !== hoverId) {
      onReorder?.({
        draggedId,
        hoverId,
        placeBefore: edgeOf(event, hoverId).placeBefore,
      });
    }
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
        {activeTag === null ? null : (
          <span className="bg-surface-muted text-ink ml-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs">
            <span className="max-w-40 truncate">#{activeTag.name}</span>
            <button
              aria-label={`Clear tag filter: ${activeTag.name}`}
              className="text-ink-faint hover:text-ink"
              onClick={() => {
                onClearTag?.();
              }}
              type="button"
            >
              ×
            </button>
          </span>
        )}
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
              dropEdge={edgeLabelFor(dropEdge, row.id)}
              key={row.id}
              onCardDragOver={handleCardDragOver}
              onCardDrop={handleCardDrop}
              onEdit={onEdit}
              onEditTags={onEditTags}
              onMoveTo={onMoveTo}
              onOpenFolder={onNavigateFolder}
              onRestore={onRestore}
              onTrash={onTrash}
              row={row}
            />
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="border-line mt-6 flex flex-col items-center gap-2 rounded-2xl border border-dashed p-10 text-center">
            {activeTag === null ? (
              <>
                <p className="text-ink-soft text-sm font-medium">
                  Nothing here yet
                </p>
                <p className="text-ink-faint text-xs">
                  Add a bookmark with the + button below.
                </p>
              </>
            ) : (
              <>
                <p className="text-ink-soft text-sm font-medium">
                  No bookmarks with this tag here
                </p>
                <p className="text-ink-faint text-xs">
                  Try another folder, or clear the tag filter.
                </p>
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
};
