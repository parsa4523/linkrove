import { ChevronDown, LayoutGrid, Menu, Plus } from "lucide-react";
// Toolbar: the design's panel header — view title, count pill, active-tag
// chip, sort dropdown, grid/list segmented control and the accent New button.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../ui/button";
import { POP_SPRING } from "../../ui/motion";
import type { SortMode } from "./sort-rows";

interface ToolbarProps {
  readonly countLabel: string;
  readonly onClearTag?: () => void;
  readonly onCreate: () => void;
  readonly onSortMode: (mode: SortMode) => void;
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

const SORT_ORDER: readonly SortMode[] = ["added", "title", "url"];

export const Toolbar = ({
  countLabel,
  onClearTag,
  onCreate,
  onSortMode,
  onViewMode,
  sortMode,
  tagName,
  title,
  viewMode,
}: ToolbarProps) => {
  const [sortOpen, setSortOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (sortOpen) {
      const onDown = (event: MouseEvent): void => {
        if (
          menuRef.current !== null &&
          !menuRef.current.contains(event.target as Node)
        ) {
          setSortOpen(false);
        }
      };
      window.addEventListener("mousedown", onDown);
      return () => {
        window.removeEventListener("mousedown", onDown);
      };
    }
  }, [sortOpen]);

  return (
    <div className="border-line app-drag flex h-[60px] shrink-0 items-center gap-2.5 border-b px-4">
      <h1 className="font-display text-ink text-xl leading-none font-bold tracking-[-0.02em]">
        {title}
      </h1>
      <span className="bg-surface-muted text-ink-2 rounded-full px-2.5 py-1.5 text-[11px] font-medium">
        {countLabel}
      </span>
      {tagName === null ? null : (
        <span className="bg-accent-soft text-accent inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-medium">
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
      <span className="flex-1" />
      <div className="app-no-drag relative" ref={menuRef}>
        <button
          aria-expanded={sortOpen}
          aria-haspopup="menu"
          className="border-line text-ink-2 hover:bg-ink/5 bg-surface flex h-[34px] items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium"
          onClick={() => {
            setSortOpen(!sortOpen);
          }}
          type="button"
        >
          {SORT_LABELS[sortMode]}
          <ChevronDown className="size-3.5" />
        </button>
        <AnimatePresence>
          {sortOpen ? (
            <motion.div
              animate={{ opacity: 1, scale: 1, y: 0 }}
              className="border-line bg-surface shadow-float absolute top-10 right-0 z-20 w-44 rounded-2xl border p-1.5"
              exit={{ opacity: 0, scale: 0.97, y: -4 }}
              initial={{ opacity: 0, scale: 0.96, y: -4 }}
              key="sort-menu"
              style={{ transformOrigin: "top right" }}
              transition={POP_SPRING}
            >
              {SORT_ORDER.map((mode) => (
                <button
                  className={`rounded-row flex w-full items-center px-2.5 py-1.5 text-left text-[13px] ${
                    mode === sortMode
                      ? "bg-accent-soft text-accent font-medium"
                      : "text-ink-2 hover:bg-ink/5"
                  }`}
                  key={mode}
                  onClick={() => {
                    onSortMode(mode);
                    setSortOpen(false);
                  }}
                  type="button"
                >
                  {SORT_LABELS[mode]}
                </button>
              ))}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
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
