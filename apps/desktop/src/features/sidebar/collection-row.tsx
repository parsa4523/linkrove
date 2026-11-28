// CollectionRow: the design's sidebar collection row — disclosure chevron, tone-
// colored collection glyph, name, subtree count, hover rename/add-child actions.
import { ChevronRight, Folder, Pencil, Plus } from "lucide-react";

export interface CollectionRowProps {
  readonly active: boolean;
  readonly count: number;
  readonly depth: number;
  readonly dropping: boolean;
  readonly expanded: boolean;
  readonly hasChildren: boolean;
  readonly onCreateChild: () => void;
  readonly onRename: () => void;
  readonly onSelect: () => void;
  readonly onToggle: () => void;
  readonly toneColor: string;
  readonly title: string;
}

const chevronClassOf = (active: boolean, expanded: boolean): string =>
  [
    "size-4",
    active ? "text-on-ink-soft" : "text-ink-faint",
    expanded ? "rotate-90" : "",
    "transition-transform",
  ]
    .filter(Boolean)
    .join(" ");

const stateClassOf = (dropping: boolean, active: boolean): string => {
  if (dropping) {
    return "ring-accent/60 bg-accent-soft ring-2";
  }
  if (active) {
    return "bg-ink text-on-ink shadow-float";
  }
  return "text-ink-2 hover:text-ink";
};

export const CollectionRow = ({
  active,
  count,
  depth,
  dropping,
  expanded,
  hasChildren,
  onCreateChild,
  onRename,
  onSelect,
  onToggle,
  toneColor,
  title,
}: CollectionRowProps) => (
  <div className="group/fr relative">
    <button
      className={`app-no-drag rounded-row flex w-full items-center py-1.5 pr-2 text-left text-[13px] font-medium ${stateClassOf(dropping, active)}`}
      onClick={onSelect}
      style={{ paddingLeft: `${String(depth * 12 + 6)}px` }}
      type="button"
    >
      <span
        aria-hidden
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        className={hasChildren ? "cursor-pointer" : "invisible"}
      >
        <ChevronRight className={chevronClassOf(active, expanded)} />
      </span>
      <Folder
        className="mx-1 size-[18px] shrink-0"
        fill={toneColor}
        strokeWidth={0}
      />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span
        className={`text-xs font-medium group-hover/fr:hidden ${
          active ? "text-on-ink-soft" : "text-ink-faint"
        }`}
      >
        {String(count)}
      </span>
    </button>
    <span className="absolute inset-y-0 right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/fr:opacity-100 focus-within:opacity-100">
      <button
        aria-label={`Rename collection ${title}`}
        className="text-ink-faint hover:text-ink rounded-md p-1"
        onClick={(event) => {
          event.stopPropagation();
          onRename();
        }}
        type="button"
      >
        <Pencil className="size-3" strokeWidth={1.6} />
      </button>
      <button
        aria-label={`New collection inside ${title}`}
        className="bg-accent/12 text-accent hover:bg-accent/25 flex items-center justify-center rounded-md p-1"
        onClick={(event) => {
          event.stopPropagation();
          onCreateChild();
        }}
        type="button"
      >
        <Plus className="size-3" />
      </button>
    </span>
  </div>
);
