// ListView: virtualized fixed-row-height list over BookmarkMenuSurface so
// large libraries keep DOM node counts and concurrent favicon IPCs bounded.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import type {
  BookmarkMenuHandlers,
  MoveTarget,
} from "../context-menu/bookmark-context-menu";
import { BookmarkMenuSurface } from "../context-menu/bookmark-menu-surface";
import type { CardRow } from "./cards/bookmark-card";
import { LIST_ROW_HEIGHT, ListRow } from "./list-row";

const OVERSCAN_ROWS = 15;
const FALLBACK_VIEWPORT_HEIGHT = 800;

interface ListViewProps extends BookmarkMenuHandlers {
  readonly empty: ReactNode;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly moveTargets: readonly MoveTarget[];
  readonly onTagClick?: (tagName: string) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rows: readonly CardRow[];
  readonly selectedIds?: ReadonlySet<string>;
  readonly selectionMode?: boolean;
  readonly toneColorOf: (collectionId: string | null) => string;
}

export const ListView = ({
  collectionNameOf,
  empty,
  moveTargets,
  onArchive,
  onCopy,
  onEdit,
  onMoveTo,
  onOpen,
  onPermanentDelete,
  onRestore,
  onTagClick,
  onToggleFavorite,
  onToggleSelect,
  onTrash,
  rows,
  selectedIds,
  selectionMode,
  toneColorOf,
}: ListViewProps) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({
    scrollTop: 0,
    viewportHeight: FALLBACK_VIEWPORT_HEIGHT,
  });

  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (scrollEl === null) {
      return;
    }
    let rafId: number | null = null;
    const sync = (): void => {
      rafId = null;
      const nextTop = scrollEl.scrollTop;
      const nextHeight =
        scrollEl.clientHeight > 0
          ? scrollEl.clientHeight
          : FALLBACK_VIEWPORT_HEIGHT;
      setViewport((previous) =>
        previous.scrollTop === nextTop && previous.viewportHeight === nextHeight
          ? previous
          : { scrollTop: nextTop, viewportHeight: nextHeight }
      );
    };
    const schedule = (): void => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(sync);
      }
    };
    sync();
    scrollEl.addEventListener("scroll", schedule, { passive: true });
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(scrollEl);
    return () => {
      scrollEl.removeEventListener("scroll", schedule);
      resizeObserver.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  const totalHeight = rows.length * LIST_ROW_HEIGHT;
  const startIndex = Math.max(
    0,
    Math.floor(viewport.scrollTop / LIST_ROW_HEIGHT) - OVERSCAN_ROWS
  );
  const visibleCount =
    Math.ceil(viewport.viewportHeight / LIST_ROW_HEIGHT) + OVERSCAN_ROWS * 2;
  const endIndex = Math.min(rows.length, startIndex + visibleCount);
  const visibleRows = rows.slice(startIndex, endIndex);

  return (
    <BookmarkMenuSurface
      className="flex min-h-0 flex-1 flex-col"
      moveTargets={moveTargets}
      onArchive={onArchive}
      onCopy={onCopy}
      onEdit={onEdit}
      onMoveTo={onMoveTo}
      onOpen={onOpen}
      onPermanentDelete={onPermanentDelete}
      onRestore={onRestore}
      onToggleFavorite={onToggleFavorite}
      onToggleSelect={onToggleSelect}
      rows={rows}
      selectedIds={selectedIds}
    >
      <div
        className="app-no-drag flex min-h-0 flex-1 flex-col overflow-auto"
        ref={scrollRef}
      >
        {rows.length === 0 ? (
          <div className="flex flex-1 flex-col px-4 pt-3.5 pb-6">{empty}</div>
        ) : (
          <div className="px-2 pb-6">
            <div style={{ height: totalHeight, position: "relative" }}>
              <div
                className="divide-line/70 divide-y"
                style={{
                  transform: `translateY(${String(startIndex * LIST_ROW_HEIGHT)}px)`,
                }}
              >
                {visibleRows.map((row) => (
                  <ListRow
                    collectionName={collectionNameOf(row.parentId)}
                    key={row.id}
                    onEdit={onEdit}
                    onPermanentDelete={onPermanentDelete}
                    onRestore={onRestore}
                    onTagClick={onTagClick}
                    onToggleFavorite={onToggleFavorite}
                    onToggleSelect={onToggleSelect}
                    onTrash={onTrash}
                    row={row}
                    selected={selectedIds?.has(row.id) ?? false}
                    selectionMode={
                      (selectionMode ?? false) && row.deletedAt === null
                    }
                    toneColor={toneColorOf(row.parentId)}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </BookmarkMenuSurface>
  );
};
