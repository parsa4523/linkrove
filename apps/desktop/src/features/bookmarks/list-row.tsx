// ListRow: single-line bookmark row for the list view (favicon, title,
// collection-tone meta, hover star/edit/trash; trashed shows restore).
import { detectSite } from "../../lib/site-detect";
import { PencilGlyph } from "./cards/card-actions";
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
              <svg
                aria-hidden
                className="size-4"
                fill={favorited ? "currentColor" : "none"}
                stroke="currentColor"
                strokeLinejoin="round"
                strokeWidth="1.6"
                viewBox="0 0 24 24"
              >
                <path d="m12 3.6 2.6 5.4 5.9.8-4.3 4.1 1.05 5.9L12 17l-5.25 2.8 1.05-5.9L3.5 9.8l5.9-.8L12 3.6Z" />
              </svg>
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
                <PencilGlyph />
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
              <svg
                aria-hidden
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                viewBox="0 0 24 24"
              >
                <path
                  d="M6 7.5h12M9.5 7.5V6a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 6v1.5m-7 0 .6 10a1.5 1.5 0 0 0 1.5 1.4h4.8a1.5 1.5 0 0 0 1.5-1.4l.6-10"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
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
