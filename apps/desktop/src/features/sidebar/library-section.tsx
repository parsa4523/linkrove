// LibrarySection: the sidebar's LIBRARY rows (design SideItem) — icon + label
// + count; the active row is ink with white text. "All bookmarks" doubles as
// the dnd root drop target. Hover highlight is the AnimatedBackground pill
// (it slides between rows); the active row's solid fill paints over it.
import { useDroppable } from "@dnd-kit/core";
import { Archive, LayoutGrid, Star, Upload } from "lucide-react";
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
  active ? "bg-ink text-on-ink shadow-float" : "text-ink-soft hover:text-ink";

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
          ? "text-on-ink-soft text-xs font-medium"
          : "text-ink-faint text-xs font-medium"
      }
    >
      {String(count)}
    </span>
  </button>
);

const GridIcon = ({ tinted }: { readonly tinted: boolean }) => (
  <LayoutGrid
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-on-ink"}`}
    fill="currentColor"
    strokeWidth={0}
  />
);

const StarIcon = ({ tinted }: { readonly tinted: boolean }) => (
  <Star
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-on-ink opacity-90"}`}
    fill="currentColor"
    strokeWidth={0}
  />
);

const ArchiveIcon = ({ tinted }: { readonly tinted: boolean }) => (
  <Archive
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-on-ink opacity-90"}`}
    strokeWidth={1.6}
  />
);

const UnsortedIcon = ({ tinted }: { readonly tinted: boolean }) => (
  <Upload
    className={`size-4 shrink-0 ${tinted ? "text-ink-2" : "text-on-ink opacity-90"}`}
    strokeWidth={1.6}
  />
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
            icon={<GridIcon tinted={activeView !== "all"} />}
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
          icon={<StarIcon tinted={activeView !== "favorites"} />}
          label="Favorites"
          onSelect={() => {
            onSelect("favorites");
          }}
        />
        <LibraryRow
          active={activeView === "archive"}
          count={counts.trashed}
          data-id="view-archive"
          icon={<ArchiveIcon tinted={activeView !== "archive"} />}
          label="Archived"
          onSelect={() => {
            onSelect("archive");
          }}
        />
        <LibraryRow
          active={activeView === "unsorted"}
          count={counts.unsorted}
          data-id="view-unsorted"
          icon={<UnsortedIcon tinted={activeView !== "unsorted"} />}
          label="Unsorted"
          onSelect={() => {
            onSelect("unsorted");
          }}
        />
      </AnimatedBackground>
    </div>
  </section>
);
