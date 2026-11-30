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

const chevronClassOf = (expanded: boolean): string =>
  `text-ink-faint size-3.5 transition-transform duration-150 ${
    expanded ? "rotate-90" : ""
  }`;

const stateClassOf = (dropping: boolean, active: boolean): string => {
  if (dropping) {
    return "ring-accent/60 bg-accent-soft text-ink ring-2";
  }
  if (active) {
    return "bg-surface text-ink shadow-card relative before:bg-accent before:absolute before:inset-y-1.5 before:left-0.5 before:w-[2.5px] before:rounded-full";
  }
  return "text-ink-2 hover:bg-ink/5 hover:text-ink";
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
      className={`app-no-drag rounded-row flex h-7 w-full items-center pr-2 text-left text-[12.5px] font-medium transition-colors ${stateClassOf(dropping, active)}`}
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
        <ChevronRight className={chevronClassOf(expanded)} />
      </span>
      <Folder
        className="mx-1 size-[15px] shrink-0"
        fill={toneColor}
        strokeWidth={0}
      />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span
        className={`text-[11px] font-medium tabular-nums group-hover/fr:hidden ${
          active ? "text-ink-soft" : "text-ink-faint"
        }`}
      >
        {String(count)}
      </span>
    </button>
    <span className="app-no-drag absolute inset-y-0 right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/fr:opacity-100 focus-within:opacity-100">
      <button
        aria-label={`Rename collection ${title}`}
        className="text-ink-faint hover:bg-ink/5 hover:text-ink rounded-md p-1"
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
