import type { ReactNode } from "react";

import type {
  BookmarkMenuHandlers,
  MoveTarget,
} from "../context-menu/bookmark-context-menu";
import { BookmarkMenuSurface } from "../context-menu/bookmark-menu-surface";
import type { CardRow } from "./cards/bookmark-card";
import { ListRow } from "./list-row";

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
}: ListViewProps) => (
  <BookmarkMenuSurface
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
    <div className="app-no-drag flex min-h-0 flex-1 flex-col overflow-auto">
      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col px-4 pt-3.5 pb-6">{empty}</div>
      ) : null}
      <div className="px-2 pb-6">
        <div className="divide-line/70 divide-y">
          {rows.map((row) => (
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
              selectionMode={(selectionMode ?? false) && row.deletedAt === null}
              toneColor={toneColorOf(row.parentId)}
            />
          ))}
        </div>
      </div>
    </div>
  </BookmarkMenuSurface>
);
