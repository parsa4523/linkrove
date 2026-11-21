// The card wall: flow masonry over one sorted id array. layoutWall places
// every id (trashed rows included — dimmed, non-draggable, still occupying
// a slot) in the currently-shortest column. Drags move cards into
// collections only; manual reorder is retired, so there is no live-preview
// session state.
import { SortableContext } from "@dnd-kit/sortable";
import { useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";

import type { CardRow } from "./cards/bookmark-card";
import { BookmarkCard } from "./cards/bookmark-card";
import { useDndWall } from "./dnd-wall";
import { useCardHeights, useContainerWidth } from "./use-card-heights";
import {
  WALL_GAP,
  columnCountOf,
  columnWidthOf,
  layoutWall,
} from "./wall-layout";

interface BookmarkGridProps {
  readonly empty: ReactNode;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rows: readonly CardRow[];
  readonly toneColorOf: (collectionId: string | null) => string;
}

export const BookmarkGrid = ({
  empty,
  collectionNameOf,
  onEdit,
  onRestore,
  onToggleFavorite,
  onTrash,
  rows,
  toneColorOf,
}: BookmarkGridProps) => {
  const { ref: wallRef, width: containerWidth } = useContainerWidth();
  const { heights, observe } = useCardHeights();

  const rowById = useMemo(
    () => new Map(rows.map((row) => [row.id, row])),
    [rows]
  );
  const rowsIds = useMemo(() => rows.map((row) => row.id), [rows]);
  // Registration callbacks read the latest rows through a ref so they stay
  // stable (identity never changes; dnd events always see current data).
  const latest = useRef({ rowById, rowsIds });
  useEffect(() => {
    latest.current = { rowById, rowsIds };
  }, [rowById, rowsIds]);

  const columnCount = columnCountOf(containerWidth);
  const columnWidth = columnWidthOf(containerWidth, columnCount, WALL_GAP);
  const layout = useMemo(
    () => layoutWall(rowsIds, heights, columnWidth, WALL_GAP, columnCount),
    [rowsIds, heights, columnWidth, columnCount]
  );
  const sortableIds = useMemo(
    () => rows.filter((row) => row.deletedAt === null).map((row) => row.id),
    [rows]
  );

  const { registerCardDataOf, registerColumnWidth } = useDndWall();

  useEffect(() => {
    registerColumnWidth(columnWidth > 0 ? columnWidth : null);
  }, [columnWidth, registerColumnWidth]);

  useEffect(() => {
    registerCardDataOf((nodeId) => {
      const row = latest.current.rowById.get(nodeId);
      return row === undefined
        ? null
        : {
            collectionName: collectionNameOf(row.parentId),
            row,
            toneColor: toneColorOf(row.parentId),
          };
    });
    return () => {
      registerCardDataOf(null);
    };
  }, [collectionNameOf, registerCardDataOf, rowById, toneColorOf]);

  const shared = (row: CardRow) => ({
    collectionName: collectionNameOf(row.parentId),
    onEdit,
    onRestore,
    onToggleFavorite,
    onTrash,
    row,
    toneColor: toneColorOf(row.parentId),
  });

  return (
    <div className="app-no-drag flex min-h-0 flex-1 flex-col overflow-auto px-4 pt-3.5 pb-6">
      {rows.length === 0 ? empty : null}
      <div
        ref={wallRef}
        className="relative w-full shrink-0"
        style={{ height: layout.wallHeight }}
      >
        {/* dnd-kit measures droppable rects at registration and only refreshes
          them on scroll; cards registered against the pre-measurement frame
          keep width-0 rects forever, which silently reroutes wall drops to
          sidebar droppables via the closestCenter fallback. Mount cards only
          once the container width is known. */}
        {columnWidth > 0 ? (
          <SortableContext items={sortableIds}>
            {rowsIds.map((id) => {
              const row = rowById.get(id);
              const slot = layout.positions.get(id);
              if (row === undefined || slot === undefined) {
                return null;
              }
              return (
                <BookmarkCard
                  key={id}
                  ref={observe(id)}
                  slot={slot}
                  width={columnWidth}
                  {...shared(row)}
                />
              );
            })}
          </SortableContext>
        ) : null}
      </div>
    </div>
  );
};
