// The card wall: flow masonry over one ordered id array. layoutWall places
// every id (trashed rows included — dimmed, non-draggable, still occupying
// a slot) in the currently-shortest column. Drags splice the wall order
// live (preview) via the wall swap controller, and the drop commits once
// through the existing ReorderIntent flow (dnd-context derives the intent
// from the final arrangement with move-rules.reorderIntentFromFinalOrder).
import { arrayMove, SortableContext } from "@dnd-kit/sortable";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

export type { ReorderIntent } from "./move-rules";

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

const sequenceEqual = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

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
  const [preview, setPreview] = useState<readonly string[] | null>(null);
  const previewRef = useRef<readonly string[] | null>(null);
  const sourceIdsRef = useRef<readonly string[] | null>(null);

  const rowById = useMemo(
    () => new Map(rows.map((row) => [row.id, row])),
    [rows]
  );
  const rowsIds = useMemo(() => rows.map((row) => row.id), [rows]);
  // Swap callbacks read the latest rows through a ref so they stay stable
  // (identity never changes; dnd events always see current data).
  const latest = useRef({ rowById, rowsIds });
  useEffect(() => {
    latest.current = { rowById, rowsIds };
  }, [rowById, rowsIds]);

  const order = preview ?? rowsIds;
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

  // Adopt committed rows: any rows change while a preview is out either
  // matches the preview (the commit landed — drop it) or moved underneath
  // us (sync, sort mode — drop it). Unrelated re-renders keep the same id
  // sequence, so the preview survives those.
  useEffect(() => {
    const sourceIds = sourceIdsRef.current;
    if (preview === null || sourceIds === null) {
      return;
    }
    if (sequenceEqual(rowsIds, preview) || !sequenceEqual(rowsIds, sourceIds)) {
      previewRef.current = null;
      sourceIdsRef.current = null;
      setPreview(null);
    }
  }, [preview, rowsIds]);

  const { registerCardDataOf, registerColumnWidth, registerSwap } =
    useDndWall();

  const moveTo = useCallback((activeId: string, overId: string): void => {
    const { rowById: currentById, rowsIds: currentIds } = latest.current;
    const from = currentIds.indexOf(activeId);
    const to = currentIds.indexOf(overId);
    const active = currentById.get(activeId);
    const target = currentById.get(overId);
    // Same-parent guard: cross-collection splices can never commit, so they
    // must never open a preview gap either.
    if (
      active === undefined ||
      target === undefined ||
      active.parentId !== target.parentId ||
      from === -1 ||
      to === -1 ||
      from === to
    ) {
      return;
    }
    const next = arrayMove([...currentIds], from, to);
    if (sequenceEqual(next, currentIds)) {
      return;
    }
    if (previewRef.current === null) {
      sourceIdsRef.current = currentIds;
    }
    previewRef.current = next;
    setPreview(next);
  }, []);

  const discard = useCallback((): void => {
    previewRef.current = null;
    sourceIdsRef.current = null;
    setPreview(null);
  }, []);

  const orderOf = useCallback(
    (): readonly string[] => previewRef.current ?? latest.current.rowsIds,
    []
  );

  const swapController = useMemo(
    () => ({ discard, moveTo, orderOf }),
    [discard, moveTo, orderOf]
  );

  useEffect(() => {
    registerSwap(swapController);
    return () => {
      registerSwap(null);
    };
  }, [registerSwap, swapController]);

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
    <div className="app-no-drag min-h-0 flex-1 overflow-auto px-4 pt-3.5 pb-6">
      {rows.length === 0 ? empty : null}
      <div
        ref={wallRef}
        className="relative w-full"
        style={{ height: layout.wallHeight }}
      >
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
      </div>
    </div>
  );
};
