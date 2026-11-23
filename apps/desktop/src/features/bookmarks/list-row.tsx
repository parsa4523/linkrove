// ListRow: single-line bookmark row for the list view (favicon, title,
// collection-tone meta, hover star/edit/trash; trashed shows restore).
import { Pencil, Star, Trash } from "lucide-react";

import { detectSite } from "../../lib/site-detect";
import { Favicon } from "./cards/favicon";
import { savedLabelOf } from "./cards/save-card";
import type { CardRow } from "./cards/save-card";

interface ListRowProps {
  readonly collectionName: string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
  readonly toneColor: string;
}

export const ListRow = ({
  collectionName,
  onEdit,
  onRestore,
  onToggleFavorite,
  onTrash,
  row,
  toneColor,
}: ListRowProps) => {
  const live = row.deletedAt === null;
  const site = detectSite(row.url ?? "");
  const meta = [collectionName, savedLabelOf(row)].filter(Boolean).join(" · ");
  const favorited = (row.favoritedAt ?? null) !== null;
  return (
    <div className="text-ink hover:bg-ink/5 group rounded-row mx-1 flex items-center gap-3 px-2.5 py-2.5 transition-colors">
      <Favicon host={site.domain} title={row.title} />
      <div className="min-w-0 flex-1">
        <p className="font-display truncate text-[13px] font-semibold tracking-[-0.01em]">
          {row.title === "" ? "Untitled" : row.title}
        </p>
        <p className="text-ink-faint mt-0.5 flex items-center gap-1.5 text-[11px] leading-none">
          <span
            className="inline-block size-[7px] shrink-0 rounded-full"
            style={{ backgroundColor: toneColor }}
          />
          <span className="truncate">{meta}</span>
        </p>
      </div>
      <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        {live ? (
          <>
            <button
              aria-label={
                favorited ? "Remove from favorites" : "Add to favorites"
              }
              className="text-ink-faint hover:text-ink rounded-md p-1.5"
              onClick={() => {
                onToggleFavorite(row.id, !favorited);
              }}
              type="button"
            >
              <Star
                className="size-4"
                fill={favorited ? "currentColor" : "none"}
                strokeWidth={1.6}
              />
            </button>
            {onEdit === undefined ? null : (
              <button
                aria-label="Edit bookmark"
                className="text-ink-faint hover:text-ink rounded-md p-1.5"
                onClick={() => {
                  onEdit(row.id);
                }}
                type="button"
              >
                <Pencil className="size-3.5" strokeWidth={1.6} />
              </button>
            )}
            <button
              aria-label="Trash bookmark"
              className="text-ink-faint rounded-md p-1.5 hover:text-[var(--color-danger)]"
              onClick={() => {
                onTrash(row.id);
              }}
              type="button"
            >
              <Trash className="size-4" strokeWidth={1.6} />
            </button>
          </>
        ) : (
          <button
            className="app-no-drag rounded-full bg-[var(--color-fresh)]/90 px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--color-fresh)]"
            onClick={() => {
              onRestore(row.id);
            }}
            type="button"
          >
            Restore
          </button>
        )}
      </div>
    </div>
  );
};
