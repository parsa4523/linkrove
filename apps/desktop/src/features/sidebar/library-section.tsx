// LibrarySection: the sidebar's 2×2 Library Bento — All, Favorites, Unsorted,
// Archived. "All" doubles as the dnd-kit root drop target so dragging a card
// onto it moves the bookmark out of its collection.
import { useDroppable } from "@dnd-kit/core";
import { Archive, Inbox, LayoutGrid, Star } from "lucide-react";
import type { ReactNode } from "react";

import { ROOT_DROPPABLE_ID } from "../bookmarks/dnd-context";

export type LibraryView = "all" | "favorites" | "unsorted" | "archive";

export interface LibraryCounts {
  readonly favorited: number;
  readonly live: number;
  readonly trashed: number;
  readonly unsorted: number;
}

interface BentoTileProps {
  readonly active: boolean;
  readonly ariaLabel?: string;
  readonly count: number;
  readonly "data-id"?: string;
  readonly icon: ReactNode;
  readonly label: string;
  readonly onSelect: () => void;
}

const tileClassOf = (active: boolean): string =>
  active
    ? "border-accent bg-surface text-ink shadow-card"
    : "border-line/80 bg-surface/55 text-ink-soft hover:bg-surface hover:text-ink";

const BentoTile = ({
  active,
  ariaLabel,
  count,
  "data-id": dataId,
  icon,
  label,
  onSelect,
}: BentoTileProps) => (
  <button
    aria-label={ariaLabel}
    aria-pressed={active}
    className={`app-no-drag flex w-full flex-col gap-0.5 rounded-[10px] border px-2.5 py-2 text-left transition-colors ${tileClassOf(active)}`}
    data-id={dataId}
    onClick={onSelect}
    type="button"
  >
    <div className="flex items-center justify-between gap-1">
      <span className={active ? "text-accent" : "text-ink-faint"}>{icon}</span>
      <span className="text-ink text-[12px] font-bold tabular-nums">
        {String(count)}
      </span>
    </div>
    <span
      className={`truncate text-[11.5px] leading-tight ${
        active ? "text-ink font-semibold" : "text-ink-soft font-medium"
      }`}
    >
      {label}
    </span>
  </button>
);

const RootDrop = ({ children }: { readonly children: ReactNode }) => {
  const { isOver, setNodeRef } = useDroppable({
    data: { nodeId: "", type: "root" },
    id: ROOT_DROPPABLE_ID,
  });
  return (
    <div
      className={
        isOver ? "bg-accent-soft ring-accent/60 rounded-[10px] ring-2" : ""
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
  <section aria-label="Library" className="shrink-0 pt-2">
    <div className="grid grid-cols-2 gap-1.5">
      <RootDrop>
        <BentoTile
          active={activeView === "all"}
          ariaLabel="All bookmarks"
          count={counts.live}
          data-id="view-all"
          icon={<LayoutGrid className="size-3.5" strokeWidth={1.9} />}
          label="All"
          onSelect={() => {
            onSelect("all");
          }}
        />
      </RootDrop>
      <BentoTile
        active={activeView === "favorites"}
        count={counts.favorited}
        data-id="view-favorites"
        icon={<Star className="size-3.5" strokeWidth={1.9} />}
        label="Favorites"
        onSelect={() => {
          onSelect("favorites");
        }}
      />
      <BentoTile
        active={activeView === "unsorted"}
        count={counts.unsorted}
        data-id="view-unsorted"
        icon={<Inbox className="size-3.5" strokeWidth={1.9} />}
        label="Unsorted"
        onSelect={() => {
          onSelect("unsorted");
        }}
      />
      <BentoTile
        active={activeView === "archive"}
        count={counts.trashed}
        data-id="view-archive"
        icon={<Archive className="size-3.5" strokeWidth={1.9} />}
        label="Archived"
        onSelect={() => {
          onSelect("archive");
        }}
      />
    </div>
  </section>
);
