// The card wall: masonry of sortable SaveCards (CSS multi-columns,
// column-major). Rows come pre-query-filtered + sorted from App; the
// app-wide DndContext owns sensors/collisions — vertical midpoint decides
// before/after, which keeps semantics "before/after in list order".
// Vertical spacing is a child margin (not gap): multicol honors only the
// column gap, so gap-* alone leaves stacked cards flush.
import { SortableContext } from "@dnd-kit/sortable";
import { useMemo } from "react";
import type { ReactNode } from "react";

import type { CardRow } from "./cards/bookmark-card";
import { BookmarkCard } from "./cards/bookmark-card";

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
  const sortableIds = useMemo(
    () => rows.filter((row) => row.deletedAt === null).map((r) => r.id),
    [rows]
  );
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
      <div className="columns-1 gap-3.5 sm:columns-2 lg:columns-3 2xl:columns-4 [&>*]:mb-3.5">
        <SortableContext items={sortableIds}>
          {rows.map((row, index) => (
            <BookmarkCard key={row.id} {...shared(row, index)} />
          ))}
        </SortableContext>
      </div>
    </div>
  );
};
