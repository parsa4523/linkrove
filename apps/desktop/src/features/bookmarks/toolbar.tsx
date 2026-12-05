import { ChevronRight, Plus, Search, Trash2 } from "lucide-react";
// Toolbar: the panel header — breadcrumb path into the collection tree,
// count pill, active-tag chip, a search button that expands into the
// type-to-filter input, the view menu (layout/density/sort) and the New button.

import type { GridDensity } from "../../lib/ui-prefs";
import { Button } from "../../ui/button";
import type { SortMode } from "./sort-rows";
import { ViewMenu } from "./view-menu";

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
}: ToolbarProps) => (
  <div className="border-line app-drag flex h-[52px] shrink-0 items-center gap-2.5 border-b px-4">
    {crumbs.length === 0 ? (
      <h1 className="font-display text-ink truncate text-[17px] leading-none font-bold tracking-[-0.02em]">
        {tagName === null ? title : `#${tagName}`}
      </h1>
    ) : (
      <nav aria-label="Collection path" className="crumbs">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <span className="flex items-center" key={crumb.id ?? "root"}>
              <button
                aria-current={last ? "page" : undefined}
                className="crumbs-crumb"
                onClick={() => {
                  onSelectCrumb(crumb.id);
                }}
                type="button"
              >
                {crumb.title}
              </button>
              {last ? null : (
                <ChevronRight aria-hidden className="crumbs-sep" />
              )}
            </span>
          );
        })}
      </nav>
    )}
    <span className="bg-surface-muted text-ink-2 shrink-0 rounded-full px-2.5 py-1.5 text-[11px] font-medium">
      {countLabel}
    </span>
    {tagName === null ? null : (
      <span className="bg-accent-soft text-accent inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-medium">
        #{tagName}
        {onClearTag === undefined ? null : (
          <button
            aria-label={`Clear tag filter: ${tagName}`}
            className="hover:text-ink ml-0.5"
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
        className="tbar-filter app-no-drag"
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
        className={`tbar-icon app-no-drag${filterTerm === "" ? "" : " tbar-icon-on"}`}
        onClick={() => {
          onFilterOpen(true);
        }}
        title="Filter  ⌘F"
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
        className="app-no-drag"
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
      className="tbar-new app-no-drag shadow-card"
      onClick={onCreate}
      title="New  ⌘N"
      type="button"
    >
      <Plus className="size-4" strokeWidth={2} />
    </button>
  </div>
);
