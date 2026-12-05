// ListRow: dense table-like line (favicon | title | url | tag chips | meta |
// hover star/edit/archive; archived shows restore + permanent delete). The row
// body toggles selection when a selection exists; the url cell opens the bookmark.
import { Archive, Pencil, Star, Trash2 } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { tv } from "tailwind-variants";

import { detectSite } from "../../lib/site-detect";
import { Favicon } from "./cards/favicon";
import { savedLabelOf, tagNamesOf, titleDisplayOf } from "./cards/save-card";
import type { CardRow } from "./cards/save-card";

const listRowVariants = tv({
  defaultVariants: {
    selected: false,
  },
  slots: {
    meta: "text-ink-faint hidden min-w-0 items-center gap-1.5 font-sans text-xs leading-tight lg:flex",
    root: "rounded-row text-ink hover:bg-ink/5 group grid items-center gap-3 px-2.5 py-2",
    tagChip:
      "bg-sunk text-ink-2 hover:bg-accent-soft hover:text-accent-deep inline-flex h-4.5 cursor-pointer items-center rounded-full border-0 px-1.75 font-sans text-xs leading-none font-medium whitespace-nowrap",
    tags: "hidden min-w-0 items-center gap-1.5 justify-self-end lg:flex",
    title: "font-display truncate text-sm leading-tight font-semibold",
    url: "text-ink-faint truncate font-sans text-xs leading-tight no-underline",
  },
  variants: {
    selected: {
      false: {},
      true: {
        root: "outline-accent outline-2 -outline-offset-2",
      },
    },
  },
});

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
  onTagClick: ((tagName: string) => void) | undefined,
  chipClass: string
): readonly ReactNode[] =>
  names.slice(0, 2).map((name, index) => {
    const key = `${name}#${String(index)}`;
    if (onTagClick === undefined) {
      return (
        <span className={chipClass} key={key}>
          {name}
        </span>
      );
    }
    return (
      <button
        className={chipClass}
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
  const styles = listRowVariants({ selected: selected === true });

  const onBodyClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (onToggleSelect === undefined || !(selectionMode ?? false)) {
      return;
    }
    onToggleSelect(row.id, event.shiftKey || event.metaKey || event.ctrlKey);
  };

  let urlCell: ReactNode = <span className={styles.url()} />;
  if (row.url !== null && live) {
    urlCell = (
      <a
        className={styles.url({ className: "hover:underline" })}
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
    urlCell = <span className={styles.url()}>{row.url}</span>;
  }

  return (
    <div
      className={styles.root()}
      data-bookmark-id={row.id}
      data-selected={selected === true ? "true" : undefined}
      onClick={onBodyClick}
      style={{
        gridTemplateColumns:
          "20px minmax(120px, 1fr) minmax(80px, 30%) auto auto auto",
      }}
    >
      <Favicon host={site.domain} pageUrl={row.url} title={row.title} />
      <p className={styles.title()}>{titleDisplayOf(row.title)}</p>
      {urlCell}
      <div className={styles.tags()}>
        {tagChipsOf(names, onTagClick, styles.tagChip())}
      </div>
      <div className={styles.meta()}>
        <span
          className="inline-block size-1.75 shrink-0 rounded-full"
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
              className="text-ink-faint hover:text-danger rounded-md p-1.5"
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
              className="app-no-drag bg-fresh/90 hover:bg-fresh rounded-full px-3 py-1 text-xs font-medium text-white"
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
                className="text-ink-faint hover:text-danger rounded-md p-1.5"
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
