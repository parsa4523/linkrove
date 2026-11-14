// LibrarySection: the sidebar's LIBRARY rows (design SideItem) — icon + label
// + count; the active row is ink with white text. "All bookmarks" doubles as
// the dnd root drop target.
import { useDroppable } from "@dnd-kit/core";
import type { ReactNode } from "react";

import { ROOT_DROPPABLE_ID } from "../bookmarks/dnd-context";

export type LibraryView = "all" | "favorites" | "archive";

export interface LibraryCounts {
  readonly favorited: number;
  readonly live: number;
  readonly trashed: number;
}

interface LibraryRowProps {
  readonly active: boolean;
  readonly count: number;
  readonly icon: ReactNode;
  readonly label: string;
  readonly onSelect: () => void;
}

const ROW_CLASS =
  "app-no-drag flex w-full items-center gap-2.5 rounded-row px-2.5 py-1.5 text-left text-[13px] font-medium";

const rowClassOf = (active: boolean): string =>
  active
    ? "bg-ink text-canvas shadow-float"
    : "text-ink-soft hover:bg-ink/5 hover:text-ink";

const LibraryRow = ({
  active,
  count,
  icon,
  label,
  onSelect,
}: LibraryRowProps) => (
  <button
    className={`${ROW_CLASS} ${rowClassOf(active)}`}
    onClick={onSelect}
    type="button"
  >
    {icon}
    <span className="min-w-0 flex-1 truncate">{label}</span>
    <span
      className={
        active
          ? "text-canvas/70 text-xs font-medium"
          : "text-ink-faint text-xs font-medium"
      }
    >
      {String(count)}
    </span>
  </button>
);

const GridGlyph = ({ tinted }: { readonly tinted: boolean }) => (
  <svg
    aria-hidden
    className={`size-4 shrink-0 ${tinted ? "text-accent" : "text-white"}`}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z" />
  </svg>
);

const StarGlyph = ({ tinted }: { readonly tinted: boolean }) => (
  <svg
    aria-hidden
    className={`size-4 shrink-0 ${tinted ? "text-amber-400" : "text-white opacity-90"}`}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="m12 3.6 2.6 5.4 5.9.8-4.3 4.1 1.05 5.9L12 17l-5.5 2.8 1.05-5.9L3.5 9.8l5.9-.8L12 3.6Z" />
  </svg>
);

const ArchiveGlyph = ({ tinted }: { readonly tinted: boolean }) => (
  <svg
    aria-hidden
    className={`size-4 shrink-0 ${tinted ? "text-ink-faint" : "text-white opacity-90"}`}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    viewBox="0 0 24 24"
  >
    <path
      d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8Zm0-3h16v2H4V5Zm6 6h4v2h-4v-2Z"
      strokeLinejoin="round"
    />
  </svg>
);

export const SectionLabel = ({
  children,
}: {
  readonly children: ReactNode;
}) => (
  <p className="text-ink-faint px-2.5 pt-4 pb-1.5 text-[10px] font-semibold tracking-[0.09em] uppercase">
    {children}
  </p>
);

const RootDrop = ({ children }: { readonly children: ReactNode }) => {
  const { isOver, setNodeRef } = useDroppable({
    data: { nodeId: "", type: "root" },
    id: ROOT_DROPPABLE_ID,
  });
  return (
    <div
      className={
        isOver ? "bg-accent-soft ring-accent/60 rounded-row ring-2" : ""
      }
      ref={setNodeRef}
    >
      {children}
    </div>
  );
};

interface LibrarySectionProps {
  readonly activeView: LibraryView;
  readonly counts: LibraryCounts;
  readonly onSelect: (view: LibraryView) => void;
}

export const LibrarySection = ({
  activeView,
  counts,
  onSelect,
}: LibrarySectionProps) => (
  <section aria-label="Library">
    <SectionLabel>Library</SectionLabel>
    <div className="flex flex-col gap-0.5">
      <RootDrop>
        <LibraryRow
          active={activeView === "all"}
          count={counts.live}
          icon={<GridGlyph tinted={activeView !== "all"} />}
          label="All bookmarks"
          onSelect={() => {
            onSelect("all");
          }}
        />
      </RootDrop>
      <LibraryRow
        active={activeView === "favorites"}
        count={counts.favorited}
        icon={<StarGlyph tinted={activeView !== "favorites"} />}
        label="Favorites"
        onSelect={() => {
          onSelect("favorites");
        }}
      />
      <LibraryRow
        active={activeView === "archive"}
        count={counts.trashed}
        icon={<ArchiveGlyph tinted={activeView !== "archive"} />}
        label="Archived"
        onSelect={() => {
          onSelect("archive");
        }}
      />
    </div>
  </section>
);
