import {
  ChevronRight,
  LayoutGrid,
  Menu,
  Minimize2,
  Plus,
  Trash2,
} from "lucide-react";
// Toolbar: the panel header — breadcrumb path into the collection tree,
// count pill, active-tag chip, type-to-filter input, sort menu (Base UI),
// grid density toggle, grid/list segmented control and the New button.
import { motion } from "motion/react";
import { useEffect, useState } from "react";

import type { GridDensity } from "../../lib/ui-prefs";
import { Button } from "../../ui/button";
import { MenuKit } from "../../ui/menu-kit";
import type { MenuKitItem } from "../../ui/menu-kit";
import { POP_SPRING } from "../../ui/motion";
import type { SortMode } from "./sort-rows";

export interface Crumb {
  readonly id: string | null;
  readonly title: string;
}

interface ToolbarProps {
  readonly countLabel: string;
  readonly crumbs: readonly Crumb[];
  readonly filterTerm: string;
  readonly gridDensity: GridDensity;
  readonly onClearTag?: () => void;
  readonly onCreate: () => void;
  readonly onEmptyArchive?: () => void;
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

const SORT_LABELS: Record<SortMode, string> = {
  added: "Recently added",
  title: "Title",
  url: "URL",
};

const SORT_ITEMS: readonly MenuKitItem[] = [
  { id: "added", label: "Recently added" },
  { id: "title", label: "Title" },
  { id: "url", label: "URL" },
];

export const Toolbar = ({
  countLabel,
  crumbs,
  filterTerm,
  gridDensity,
  onClearTag,
  onCreate,
  onEmptyArchive,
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
  const [filterFocused, setFilterFocused] = useState(false);

  useEffect(() => {
    if (!filterFocused) {
      return;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onFilterTerm("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [filterFocused, onFilterTerm]);

  return (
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
      <input
        aria-label="Filter current view"
        className="tbar-filter app-no-drag"
        onChange={(event) => {
          onFilterTerm(event.target.value);
        }}
        onFocus={() => {
          setFilterFocused(true);
        }}
        onBlur={() => {
          setFilterFocused(false);
        }}
        placeholder="Filter…  ⌘F"
        type="text"
        value={filterTerm}
      />
      <div className="app-no-drag flex items-center">
        <MenuKit
          items={SORT_ITEMS}
          label="Sort order"
          onSelect={(id) => {
            onSortMode(id as SortMode);
          }}
          selectedId={sortMode}
          triggerClassName="menu-trigger"
          triggerLabel={SORT_LABELS[sortMode]}
        />
      </div>
      {viewMode === "grid" ? (
        <button
          aria-label="Compact cards"
          aria-pressed={gridDensity === "compact"}
          className={`app-no-drag inline-flex h-[36px] items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors ${
            gridDensity === "compact"
              ? "border-accent/30 bg-accent-soft text-accent"
              : "border-line bg-surface text-ink-2 hover:bg-ink/5"
          }`}
          onClick={() => {
            onGridDensity(gridDensity === "compact" ? "dynamic" : "compact");
          }}
          title={
            gridDensity === "compact"
              ? "Compact grid (click for dynamic sizes)"
              : "Switch to compact grid"
          }
          type="button"
        >
          <Minimize2 className="size-3.5" strokeWidth={1.8} />
          <span>Compact</span>
        </button>
      ) : null}
      <div className="border-line app-no-drag bg-surface flex items-center rounded-full border p-[3px]">
        <button
          aria-label="Grid view"
          aria-pressed={viewMode === "grid"}
          className={`relative flex size-[30px] items-center justify-center overflow-visible rounded-full ${
            viewMode === "grid" ? "text-accent" : "text-ink-2 hover:bg-ink/5"
          }`}
          onClick={() => {
            onViewMode("grid");
          }}
          type="button"
        >
          {viewMode === "grid" ? (
            <motion.span
              className="bg-accent-soft absolute inset-0 rounded-full"
              layoutId="view-mode-pill"
              transition={POP_SPRING}
            />
          ) : null}
          <span className="relative z-10">
            <LayoutGrid className="size-4" strokeWidth={1.8} />
          </span>
        </button>
        <button
          aria-label="List view"
          aria-pressed={viewMode === "list"}
          className={`relative flex size-[30px] items-center justify-center overflow-visible rounded-full ${
            viewMode === "list" ? "text-accent" : "text-ink-2 hover:bg-ink/5"
          }`}
          onClick={() => {
            onViewMode("list");
          }}
          type="button"
        >
          {viewMode === "list" ? (
            <motion.span
              className="bg-accent-soft absolute inset-0 rounded-full"
              layoutId="view-mode-pill"
              transition={POP_SPRING}
            />
          ) : null}
          <span className="relative z-10">
            <Menu className="size-4" />
          </span>
        </button>
      </div>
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
      <Button
        className="shadow-card h-9"
        icon={<Plus className="size-3.5" />}
        onClick={onCreate}
        shape="pill"
        size="md"
        variant="accent"
      >
        New
      </Button>
    </div>
  );
};
