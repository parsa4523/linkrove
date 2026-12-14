// Shared context-menu wiring for the bookmark surfaces (grid wall + list).
// Both render rows carrying `data-bookmark-id`; one frame wraps the surface
// and resolves the right-clicked row from that attribute.
import { useMemo } from "react";
import type { ReactNode } from "react";

import { ContextMenuFrame } from "../../ui/context-menu";
import type { CardRow } from "../bookmarks/cards/card-spec";
import { BookmarkContextMenu } from "./bookmark-context-menu";
import type { BookmarkMenuHandlers, MoveTarget } from "./bookmark-context-menu";
import { dataAttributeOf } from "./target-of";

export interface BookmarkMenuSurfaceProps extends BookmarkMenuHandlers {
  readonly children: ReactNode;
  /** Class for the trigger element that wraps the surface. */
  readonly className?: string;
  readonly moveTargets: readonly MoveTarget[];
  readonly rows: readonly CardRow[];
  readonly selectedIds?: ReadonlySet<string>;
}

export const BookmarkMenuSurface = ({
  children,
  className,
  moveTargets,
  onArchive,
  onCopy,
  onEdit,
  onMoveTo,
  onOpen,
  onPermanentDelete,
  onRestore,
  onToggleFavorite,
  onToggleSelect,
  rows,
  selectedIds,
}: BookmarkMenuSurfaceProps) => {
  const rowById = useMemo(
    (): ReadonlyMap<string, CardRow> =>
      new Map(rows.map((row) => [row.id, row])),
    [rows]
  );
  return (
    <ContextMenuFrame<CardRow>
      menu={(row) => (
        <BookmarkContextMenu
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
          parentId={row.parentId}
          row={row}
          selected={selectedIds?.has(row.id) ?? false}
        />
      )}
      targetOf={(element) => {
        const id = dataAttributeOf(element, "data-bookmark-id");
        return id === null ? null : (rowById.get(id) ?? null);
      }}
      triggerProps={{ className }}
    >
      {children}
    </ContextMenuFrame>
  );
};
