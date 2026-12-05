// The card wall: flow masonry over one sorted id array, banded into Today /
// This week / Earlier sections when recency-sorted. layoutSectionedWall
// places every id (trashed rows included — dimmed, non-draggable, still
// occupying a slot). Drags move cards into collections only; manual reorder
// is retired, so there is no live-preview session state.
import { SortableContext } from "@dnd-kit/sortable";
import { useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";

import { detectSite } from "../../lib/site-detect";
import type { GridDensity } from "../../lib/ui-prefs";
import type {
  BookmarkMenuHandlers,
  MoveTarget,
} from "../context-menu/bookmark-context-menu";
import { BookmarkMenuSurface } from "../context-menu/bookmark-menu-surface";
import type { CardRow } from "./cards/bookmark-card";
import { BookmarkCard } from "./cards/bookmark-card";
import {
  estimateCardHeight,
  normalizeCardSize,
  resolveCardSpec,
} from "./cards/card-spec";
import type { CardSize } from "./cards/card-spec";
import { useDndWall } from "./dnd-wall";
import { useCardHeights, useContainerWidth } from "./use-card-heights";
import {
  SECTION_LABELS,
  WALL_GAP,
  columnCountOf,
  columnWidthOf,
  layoutSectionedWall,
  sectionOfOrder,
} from "./wall-layout";

interface BookmarkGridProps extends BookmarkMenuHandlers {
  readonly empty: ReactNode;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly gridDensity?: GridDensity;
  readonly moveTargets: readonly MoveTarget[];
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTagClick?: (tagName: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rows: readonly CardRow[];
  readonly sectioned: boolean;
  readonly selectedIds?: ReadonlySet<string>;
  readonly selectionMode?: boolean;
  readonly toneColorOf: (collectionId: string | null) => string;
}

export const BookmarkGrid = ({
  empty,
  collectionNameOf,
  gridDensity = "dynamic",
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
  sectioned,
  selectedIds,
  selectionMode,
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

  // Recency bands only when the sort is recency and no filter is narrowing
  // the view (a filtered subset with headers reads as noise).
  const createdAtById = useMemo(() => {
    if (!sectioned) {
      return null;
    }
    return new Map(rows.map((row) => [row.id, row.createdAt]));
  }, [rows, sectioned]);
  const groups = useMemo(() => {
    if (createdAtById === null) {
      return [rowsIds];
    }
    return sectionOfOrder(rowsIds, createdAtById);
  }, [createdAtById, rowsIds]);

  const globalSizeOverride: CardSize | null =
    gridDensity === "compact" ? "compact" : null;

  const estimatedHeights = useMemo(() => {
    const map = new Map<string, number>();
    if (columnWidth <= 0) {
      return map;
    }
    for (const row of rows) {
      const site = detectSite(row.url ?? "");
      const hasDims =
        row.coverWidth !== null &&
        row.coverWidth !== undefined &&
        row.coverHeight !== null &&
        row.coverHeight !== undefined;
      const spec = resolveCardSpec({
        aspect: row.aspect,
        coverSource: null,
        dims: { height: row.coverHeight, width: row.coverWidth },
        hasCover: hasDims,
        repoPath: site.repoPath,
        sizeOverride: globalSizeOverride ?? normalizeCardSize(row.cardSize),
        titleLength: row.title.length,
        variant: site.variant,
      });
      map.set(row.id, estimateCardHeight(spec, columnWidth));
    }
    return map;
  }, [columnWidth, globalSizeOverride, rows]);

  const layout = useMemo(
    () =>
      layoutSectionedWall(
        groups,
        groups.length === 1 ? [null] : SECTION_LABELS,
        heights,
        columnWidth,
        WALL_GAP,
        columnCount,
        estimatedHeights
      ),
    [columnCount, columnWidth, estimatedHeights, groups, heights]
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
    onPermanentDelete,
    onRestore,
    onTagClick,
    onToggleFavorite,
    onToggleSelect,
    onTrash,
    row,
    selected: selectedIds?.has(row.id) ?? false,
    selectionMode: (selectionMode ?? false) && row.deletedAt === null,
    sizeOverride: globalSizeOverride,
    toneColor: toneColorOf(row.parentId),
  });

  return (
    <BookmarkMenuSurface
      className="app-no-drag flex min-h-0 flex-1 flex-col overflow-auto pt-3.5 pr-3 pb-6 pl-4"
      moveTargets={moveTargets}
      onArchive={onArchive}
      onCopy={onCopy}
      onEdit={onEdit}
      onMoveTo={onMoveTo}
      onOpen={onOpen}
      onPermanentDelete={onPermanentDelete}
      onRestore={onRestore}
      onToggleFavorite={onToggleFavorite}
      rows={rows}
    >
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
            {layout.sections.map((section, sectionIndex) => {
              const { label } = section;
              return (
                <div key={sectionIndex}>
                  {label === null ? null : (
                    <div
                      className="m-0 flex h-6 items-center gap-2.5"
                      style={{
                        left: 0,
                        position: "absolute",
                        right: 0,
                        top: section.top,
                      }}
                    >
                      <span
                        className="font-display text-ink tracking-snug text-md leading-none font-semibold"
                        data-slot="section-label"
                      >
                        {label}
                      </span>
                      <span className="text-ink-faint font-sans text-xs leading-none font-medium">
                        {String(section.count)}
                      </span>
                      <span className="bg-line h-px flex-1" />
                    </div>
                  )}
                  {[...section.positions.entries()].map(([id, slot]) => {
                    const row = rowById.get(id);
                    if (row === undefined) {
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
                </div>
              );
            })}
          </SortableContext>
        ) : null}
      </div>
    </BookmarkMenuSurface>
  );
};
