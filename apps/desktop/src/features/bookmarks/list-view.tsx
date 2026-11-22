import type { ReactNode } from "react";

// ListView: single-column rows (favicon, title, collection-tone meta, hover
// star/trash) for the toolbar's list view mode.
import type { CardRow } from "./cards/bookmark-card";
import { ListRow } from "./list-row";

interface ListViewProps {
  readonly empty: ReactNode;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  onTrash: (nodeId: string) => void;
  readonly rows: readonly CardRow[];
  readonly toneColorOf: (collectionId: string | null) => string;
}

export const ListView = ({
  empty,
  collectionNameOf,
  onEdit,
  onRestore,
  onToggleFavorite,
  onTrash,
  rows,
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
            onRestore={onRestore}
            onToggleFavorite={onToggleFavorite}
            onTrash={onTrash}
            row={row}
            toneColor={toneColorOf(row.parentId)}
          />
        ))}
      </div>
    </div>
  </div>
);
