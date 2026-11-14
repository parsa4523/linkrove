// ListView: single-column rows (favicon, title, collection-tone meta, hover
// star/trash) for the toolbar's list view mode.
import type { CardRow } from "./cards/bookmark-card";
import { EmptyState } from "./empty-state";
import { ListRow } from "./list-row";

interface ListViewProps {
  readonly emptyHint: string;
  readonly emptyTitle: string;
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  onTrash: (nodeId: string) => void;
  readonly rows: readonly CardRow[];
  readonly toneColorOf: (collectionId: string | null) => string;
}

export const ListView = ({
  emptyHint,
  emptyTitle,
  collectionNameOf,
  onRestore,
  onToggleFavorite,
  onTrash,
  rows,
  toneColorOf,
}: ListViewProps) => (
  <div className="app-no-drag min-h-0 flex-1 overflow-auto">
    {rows.length === 0 ? (
      <EmptyState hint={emptyHint} title={emptyTitle} />
    ) : null}
    <div className="px-2 pb-6">
      <div className="divide-line/70 divide-y">
        {rows.map((row) => (
          <ListRow
            collectionName={collectionNameOf(row.parentId)}
            key={row.id}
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
