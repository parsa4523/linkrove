import type { ReactNode } from "react";

// ListView: single-column dense rows (favicon, title, url, tags, meta, hover
// star/trash) for the toolbar's list view mode.
import type { CardRow } from "./cards/bookmark-card";
import { ListRow } from "./list-row";

interface ListViewProps {
  readonly empty: ReactNode;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTagClick?: (tagName: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rows: readonly CardRow[];
  readonly selectedIds?: ReadonlySet<string>;
  readonly selectionMode?: boolean;
  readonly toneColorOf: (collectionId: string | null) => string;
}

export const ListView = ({
  empty,
  collectionNameOf,
  onEdit,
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
);
