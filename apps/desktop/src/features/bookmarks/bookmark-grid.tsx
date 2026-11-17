// The card wall: flow masonry over one ordered id array. layoutWall places
// every id (trashed rows included — dimmed, non-draggable, still occupying
// a slot) in the currently-shortest column. Drags splice the wall order
// live through the wall drag host (the wall-session state machine), and
// the drop commits once through the existing ReorderIntent flow (the host's
// commitIntent derives the intent from the session's final arrangement).
import { SortableContext } from "@dnd-kit/sortable";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { CardRow } from "./cards/bookmark-card";
import { BookmarkCard } from "./cards/bookmark-card";
import type { WallDragHost } from "./dnd-wall";
import { useDndWall } from "./dnd-wall";
import { reorderIntentFromFinalOrder } from "./move-rules";
import { useCardHeights, useContainerWidth } from "./use-card-heights";
import {
  WALL_GAP,
  columnCountOf,
  columnWidthOf,
  layoutWall,
} from "./wall-layout";
import { beginDrag, moveTo, previewOpen, rebase } from "./wall-session";
import type { WallDragSession } from "./wall-session";

interface BookmarkGridProps {
  readonly empty: ReactNode;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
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
  onEditTags,
  onMoveTo,
  onRestore,
  onToggleFavorite,
  onTrash,
  rows,
  toneColorOf,
}: BookmarkGridProps) => {
  const { ref: wallRef, width: containerWidth } = useContainerWidth();
  const { heights, observe } = useCardHeights();
  const [session, setSession] = useState<WallDragSession | null>(null);
  const sessionRef = useRef<WallDragSession | null>(null);
  const apply = useCallback((next: WallDragSession | null): void => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const rowById = useMemo(
    () => new Map(rows.map((row) => [row.id, row])),
    [rows]
  );
  const rowsIds = useMemo(() => rows.map((row) => row.id), [rows]);
  // Host callbacks read the latest rows through a ref so they stay stable
  // (identity never changes; dnd events always see current data).
  const latest = useRef({ rowById, rowsIds });
  useEffect(() => {
    latest.current = { rowById, rowsIds };
  }, [rowById, rowsIds]);

  const order = session?.order ?? rowsIds;
  const columnCount = columnCountOf(containerWidth);
  const columnWidth = columnWidthOf(containerWidth, columnCount, WALL_GAP);
  const layout = useMemo(
    () => layoutWall(order, heights, columnWidth, WALL_GAP, columnCount),
    [order, heights, columnWidth, columnCount]
  );
  const sortableIds = useMemo(
    () => rows.filter((row) => row.deletedAt === null).map((row) => row.id),
    [rows]
  );

  // Rows changed under an open drag: the commit landed or rows moved
  // underneath; both rebases. Untouched (same ref) keeps the preview.
  useEffect(() => {
    const next = rebase(sessionRef.current, rowsIds);
    if (next !== sessionRef.current) {
      apply(next);
    }
  }, [apply, rowsIds]);

  const { registerCardDataOf, registerColumnWidth, registerHost } =
    useDndWall();

  const host = useMemo<WallDragHost>(
    () => ({
      begin: (activeId) => {
        apply(beginDrag({ activeId, canonical: latest.current.rowsIds }));
      },
      commitIntent: (draggedId) => {
        const { current } = sessionRef;
        // A pristine session has no preview gap, so nothing to commit — the
        // springboard self-drop path relies on this returning null.
        if (current === null || !previewOpen(current)) {
          return null;
        }
        const intent = reorderIntentFromFinalOrder({
          draggedId,
          order: current.order,
        });
        // reorderIntentFromFinalOrder omits draggedId; the host contract
        // returns the full intent.
        return intent === null
          ? null
          : {
              draggedId,
              hoverId: intent.hoverId,
              placeBefore: intent.placeBefore,
            };
      },
      discard: () => {
        apply(null);
      },
      moveTo: (overId) => {
        const { rowById: currentById } = latest.current;
        apply(
          moveTo(
            sessionRef.current,
            overId,
            (id) => currentById.get(id)?.parentId
          )
        );
      },
    }),
    [apply]
  );

  useEffect(() => {
    registerHost(host);
    return () => {
      registerHost(null);
    };
  }, [host, registerHost]);

  useEffect(() => {
    registerColumnWidth(columnWidth > 0 ? columnWidth : null);
  }, [columnWidth, registerColumnWidth]);

  useEffect(() => {
    registerCardDataOf((nodeId) => {
      const row = rowById.get(nodeId);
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

  const shared = (row: CardRow, index: number) => ({
    collectionName: collectionNameOf(row.parentId),
    index,
    onEdit,
    onEditTags,
    onMoveTo,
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
            {order.map((id, index) => {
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
                  {...shared(row, index)}
                />
              );
            })}
          </SortableContext>
        ) : null}
      </div>
    </div>
  );
};
