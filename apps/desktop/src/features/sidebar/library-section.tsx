// LibrarySection: the sidebar's LIBRARY rows (design SideItem) — icon + label
// + count; the active row is ink with white text. "All bookmarks" doubles as
// the dnd root drop target. Hover highlight is the AnimatedBackground pill
// (it slides between rows); the active row's solid fill paints over it.
import { useDroppable } from "@dnd-kit/core";
import type { MouseEventHandler, ReactNode } from "react";

import { AnimatedBackground } from "../../ui/animated-background";
import { HOVER_SPRING } from "../../ui/motion";
import { ROOT_DROPPABLE_ID } from "../bookmarks/dnd-context";

export type LibraryView = "all" | "favorites" | "unsorted" | "archive";

export interface LibraryCounts {
  readonly favorited: number;
  readonly live: number;
  readonly trashed: number;
  readonly unsorted: number;
}

interface LibraryRowProps {
  readonly active: boolean;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly count: number;
  readonly "data-checked"?: string;
  readonly "data-id"?: string;
  readonly icon: ReactNode;
  readonly label: string;
  readonly onMouseEnter?: MouseEventHandler<HTMLButtonElement>;
  readonly onMouseLeave?: MouseEventHandler<HTMLButtonElement>;
  readonly onSelect: () => void;
}

const ROW_CLASS =
  "app-no-drag relative flex w-full items-center gap-2.5 rounded-row px-2.5 py-1.5 text-left text-[13px] font-medium";

const rowClassOf = (active: boolean): string =>
  active ? "bg-ink text-canvas shadow-float" : "text-ink-soft hover:text-ink";

const LibraryRow = ({
  active,
  children,
  className,
  count,
  "data-checked": dataChecked,
  "data-id": dataId,
  icon,
  label,
  onMouseEnter,
  onMouseLeave,
  onSelect,
}: LibraryRowProps) => (
  <button
    className={`${ROW_CLASS} ${rowClassOf(active)}${className ? ` ${className}` : ""}`}
    data-checked={dataChecked}
    data-id={dataId}
    onClick={onSelect}
    onMouseEnter={onMouseEnter}
    onMouseLeave={onMouseLeave}
    type="button"
  >
    {children}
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
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-canvas"}`}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z" />
  </svg>
);

const StarGlyph = ({ tinted }: { readonly tinted: boolean }) => (
  <svg
    aria-hidden
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-canvas opacity-90"}`}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="m12 3.6 2.6 5.4 5.9.8-4.3 4.1 1.05 5.9L12 17l-5.5 2.8 1.05-5.9L3.5 9.8l5.9-.8L12 3.6Z" />
  </svg>
);

const ArchiveGlyph = ({ tinted }: { readonly tinted: boolean }) => (
  <svg
    aria-hidden
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-canvas opacity-90"}`}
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

const UnsortedGlyph = ({ tinted }: { readonly tinted: boolean }) => (
  <svg
    aria-hidden
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-canvas opacity-90"}`}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    viewBox="0 0 24 24"
  >
    <path
      d="M12 3v10m0-10-3.5 3.5M12 3l3.5 3.5M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"
      strokeLinecap="round"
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

interface RootDropProps {
  readonly children: ReactNode;
  readonly className?: string;
  readonly "data-checked"?: string;
  readonly "data-id"?: string;
  readonly onMouseEnter?: MouseEventHandler<HTMLDivElement>;
  readonly onMouseLeave?: MouseEventHandler<HTMLDivElement>;
}

const RootDrop = ({
  children,
  className,
  "data-checked": dataChecked,
  "data-id": dataId,
  onMouseEnter,
  onMouseLeave,
}: RootDropProps) => {
  const { isOver, setNodeRef } = useDroppable({
    data: { nodeId: "", type: "root" },
    id: ROOT_DROPPABLE_ID,
  });
  return (
    <div
      className={[
        className,
        isOver ? "bg-accent-soft ring-accent/60 rounded-row ring-2" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-checked={dataChecked}
      data-id={dataId}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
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
      <AnimatedBackground
        className="bg-ink/5 rounded-row -z-10"
        enableHover
        transition={HOVER_SPRING}
      >
        <RootDrop data-id="view-all">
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
          data-id="view-favorites"
          icon={<StarGlyph tinted={activeView !== "favorites"} />}
          label="Favorites"
          onSelect={() => {
            onSelect("favorites");
          }}
        />
        <LibraryRow
          active={activeView === "archive"}
          count={counts.trashed}
          data-id="view-archive"
          icon={<ArchiveGlyph tinted={activeView !== "archive"} />}
          label="Archived"
          onSelect={() => {
            onSelect("archive");
          }}
        />
        <LibraryRow
          active={activeView === "unsorted"}
          count={counts.unsorted}
          data-id="view-unsorted"
          icon={<UnsortedGlyph tinted={activeView !== "unsorted"} />}
          label="Unsorted"
          onSelect={() => {
            onSelect("unsorted");
          }}
        />
      </AnimatedBackground>
    </div>
  </section>
);
