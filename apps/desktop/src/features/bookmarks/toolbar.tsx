import { ChevronRight, Plus, Search, Trash2 } from "lucide-react";
// Toolbar: the panel header — breadcrumb path into the collection tree,
// count pill, active-tag chip, a search button that expands into the
// type-to-filter input, the view menu (layout/density/sort) and the New button.
import { tv } from "tailwind-variants";

import { formatShortcut } from "../../lib/platform";
import type { GridDensity } from "../../lib/ui-prefs";
import { Button } from "../../ui/button";
import type { SortMode } from "./sort-rows";
import { ViewMenu, toolbarIconVariants } from "./view-menu";

const toolbarVariants = tv({
  slots: {
    crumb:
      "app-no-drag font-display text-ink-faint tracking-display hover:bg-sunk hover:text-ink aria-[current=page]:text-ink cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-0.75 text-lg leading-tight font-semibold whitespace-nowrap aria-[current=page]:cursor-default",
    crumbSep: "text-ink-faint text-md flex-none",
    crumbs: "flex min-w-0 items-center gap-0.5 overflow-hidden",
    filterInput:
      "app-no-drag border-line bg-surface text-ink placeholder:text-ink-faint focus-visible:outline-accent ease-bencho h-8.5 w-55 rounded-full border px-3 font-sans text-sm leading-none transition-all duration-200 focus-visible:outline-2 focus-visible:-outline-offset-1",
    newButton:
      "app-no-drag bg-accent text-on-accent shadow-card inline-flex size-9 flex-none cursor-pointer items-center justify-center rounded-full border-0 transition duration-120 ease-out hover:brightness-108 active:brightness-95",
  },
});

export interface Crumb {
  readonly id: string | null;
  readonly title: string;
}

interface ToolbarProps {
  readonly countLabel: string;
  readonly crumbs: readonly Crumb[];
  readonly filterOpen: boolean;
  readonly filterTerm: string;
  readonly gridDensity: GridDensity;
  readonly onClearTag?: () => void;
  readonly onCreate: () => void;
  readonly onEmptyArchive?: () => void;
  readonly onFilterOpen: (open: boolean) => void;
  readonly onFilterTerm: (term: string) => void;
  readonly onGridDensity: (density: GridDensity) => void;
  readonly onSortMode: (mode: SortMode) => void;
  readonly onSelectCrumb: (collectionId: string | null) => void;
  readonly onViewMode: (mode: "grid" | "list") => void;
  readonly sortMode: SortMode;
  readonly tagName: string | null;
  readonly title: string;
  readonly viewMode: "grid" | "list";
}

export const Toolbar = ({
  countLabel,
  crumbs,
  filterOpen,
  filterTerm,
  gridDensity,
  onClearTag,
  onCreate,
  onEmptyArchive,
  onFilterOpen,
  onFilterTerm,
  onGridDensity,
  onSortMode,
  onSelectCrumb,
  onViewMode,
  sortMode,
  tagName,
  title,
  viewMode,
}: ToolbarProps) => {
  const styles = toolbarVariants();
  return (
    <div className="border-line app-drag flex h-13 shrink-0 items-center gap-2.5 border-b px-4">
      {crumbs.length === 0 ? (
        <h1 className="font-display text-ink tracking-display truncate text-lg leading-none font-bold">
          {tagName === null ? title : `#${tagName}`}
        </h1>
      ) : (
        <nav aria-label="Collection path" className={styles.crumbs()}>
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1;
            return (
              <span className="flex items-center" key={crumb.id ?? "root"}>
                <button
                  aria-current={last ? "page" : undefined}
                  className={styles.crumb()}
                  onClick={() => {
                    onSelectCrumb(crumb.id);
                  }}
                  type="button"
                >
                  {crumb.title}
                </button>
                {last ? null : (
                  <ChevronRight aria-hidden className={styles.crumbSep()} />
                )}
              </span>
            );
          })}
        </nav>
      )}
      <span className="bg-surface-muted text-ink-2 shrink-0 rounded-full px-2.5 py-1.5 text-xs font-medium">
        {countLabel}
      </span>
      {tagName === null ? null : (
        <span className="bg-accent-soft text-accent inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium">
          #{tagName}
          {onClearTag === undefined ? null : (
            <button
              aria-label={`Clear tag filter: ${tagName}`}
              className="app-no-drag hover:text-ink ml-0.5 cursor-pointer"
              onClick={onClearTag}
              type="button"
            >
              ×
            </button>
          )}
        </span>
      )}
      <span className="w-1 flex-1" />
      {filterOpen ? (
        <input
          aria-label="Filter current view"
          autoFocus
          className={styles.filterInput()}
          data-slot="toolbar-filter"
          onBlur={() => {
            if (filterTerm === "") {
              onFilterOpen(false);
            }
          }}
          onChange={(event) => {
            onFilterTerm(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              onFilterTerm("");
              onFilterOpen(false);
            }
          }}
          placeholder="Filter…"
          type="text"
          value={filterTerm}
        />
      ) : (
        <button
          aria-label="Filter current view"
          className={toolbarIconVariants({ active: filterTerm !== "" })}
          onClick={() => {
            onFilterOpen(true);
          }}
          title={`Filter  ${formatShortcut("F")}`}
          type="button"
        >
          <Search className="size-4" strokeWidth={1.8} />
        </button>
      )}
      <ViewMenu
        gridDensity={gridDensity}
        onGridDensity={onGridDensity}
        onSortMode={onSortMode}
        onViewMode={onViewMode}
        sortMode={sortMode}
        viewMode={viewMode}
      />
      {onEmptyArchive === undefined ? null : (
        <Button
          icon={<Trash2 className="size-3.5" />}
          onClick={onEmptyArchive}
          shape="pill"
          size="md"
          variant="soft"
        >
          Empty archive
        </Button>
      )}
      <button
        aria-label="New bookmark"
        className={styles.newButton()}
        onClick={onCreate}
        title={`New  ${formatShortcut("N")}`}
        type="button"
      >
        <Plus className="size-4" strokeWidth={2} />
      </button>
    </div>
  );
};
