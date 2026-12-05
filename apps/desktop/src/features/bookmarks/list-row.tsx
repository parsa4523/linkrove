// ListRow: dense table-like line (favicon | title | url | tag chips | meta |
// hover star/edit/archive; archived shows restore + permanent delete). The row
// body toggles selection when a selection exists; the url cell opens the bookmark.
import { Archive, Pencil, Star, Trash2 } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

import { detectSite } from "../../lib/site-detect";
import { Favicon } from "./cards/favicon";
import { savedLabelOf, tagNamesOf, titleDisplayOf } from "./cards/save-card";
import type { CardRow } from "./cards/save-card";

interface ListRowProps {
  readonly collectionName: string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTagClick?: (tagName: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly tags?: readonly string[];
  readonly toneColor: string;
}

const tagChipsOf = (
  names: readonly string[],
  onTagClick: ((tagName: string) => void) | undefined
): readonly ReactNode[] =>
  names.slice(0, 2).map((name, index) => {
    const key = `${name}#${String(index)}`;
    if (onTagClick === undefined) {
      return (
        <span className="tchip" key={key}>
          {name}
        </span>
      );
    }
    return (
      <button
        className="tchip"
        key={key}
        onClick={(event) => {
          event.stopPropagation();
          onTagClick(name);
        }}
        type="button"
      >
        {name}
      </button>
    );
  });

export const ListRow = ({
  collectionName,
  onEdit,
  onPermanentDelete,
  onRestore,
  onTagClick,
  onToggleFavorite,
  onToggleSelect,
  onTrash,
  row,
  selected,
  selectionMode,
  tags,
  toneColor,
}: ListRowProps) => {
  const live = row.deletedAt === null;
  const site = detectSite(row.url ?? "");
  const favorited = (row.favoritedAt ?? null) !== null;
  const names = tags ?? tagNamesOf(row.tagNames);
  const meta = [collectionName, savedLabelOf(row)].filter(Boolean).join(" · ");
  const rowClass = `lr text-ink hover:bg-ink/5 group ${
    (selected ?? false) ? "card-selected" : ""
  }`;

  const onBodyClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (onToggleSelect === undefined || !(selectionMode ?? false)) {
      return;
    }
    onToggleSelect(row.id, event.shiftKey || event.metaKey || event.ctrlKey);
  };

  let urlCell: ReactNode = <span className="lr-url" />;
  if (row.url !== null && live) {
    urlCell = (
      <a
        className="lr-url"
        draggable={false}
        href={row.url}
        onClick={(event) => {
          event.stopPropagation();
        }}
        rel="noopener noreferrer"
        target="_blank"
      >
        {row.url}
      </a>
    );
  } else if (row.url !== null) {
    urlCell = <span className="lr-url">{row.url}</span>;
  }

  return (
    <div className={rowClass} data-bookmark-id={row.id} onClick={onBodyClick}>
      <Favicon host={site.domain} pageUrl={row.url} title={row.title} />
      <p className="lr-title">{titleDisplayOf(row.title)}</p>
      {urlCell}
      <div className="lr-tags">{tagChipsOf(names, onTagClick)}</div>
      <div className="lr-meta">
        <span
          className="inline-block size-[7px] shrink-0 rounded-full"
          style={{ backgroundColor: toneColor }}
        />
        <span className="truncate">{meta}</span>
      </div>
      <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        {live ? (
          <>
            <button
              aria-label={
                favorited ? "Remove from favorites" : "Add to favorites"
              }
              className="text-ink-faint hover:text-ink rounded-md p-1.5"
              onClick={(event) => {
                event.stopPropagation();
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
                onClick={(event) => {
                  event.stopPropagation();
                  onEdit(row.id);
                }}
                type="button"
              >
                <Pencil className="size-3.5" strokeWidth={1.6} />
              </button>
            )}
            <button
              aria-label="Archive bookmark"
              className="text-ink-faint rounded-md p-1.5 hover:text-[var(--color-danger)]"
              onClick={(event) => {
                event.stopPropagation();
                onTrash(row.id);
              }}
              type="button"
            >
              <Archive className="size-4" strokeWidth={1.6} />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              className="app-no-drag rounded-full bg-[var(--color-fresh)]/90 px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--color-fresh)]"
              onClick={(event) => {
                event.stopPropagation();
                onRestore(row.id);
              }}
              type="button"
            >
              Restore
            </button>
            {onPermanentDelete === undefined ? null : (
              <button
                aria-label="Delete bookmark permanently"
                className="text-ink-faint rounded-md p-1.5 hover:text-[var(--color-danger)]"
                onClick={(event) => {
                  event.stopPropagation();
                  onPermanentDelete(row.id);
                }}
                type="button"
              >
                <Trash2 className="size-3.5" strokeWidth={1.7} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
