// CollectionRow: Linear Precision sidebar collection row — keyboard-accessible
// disclosure chevron button, duotone tone-colored folder glyph, name, subtree
// count, and inline hover rename/add-child actions that swap cleanly with count.
import { ChevronRight, Pencil, Plus } from "lucide-react";

export interface CollectionRowProps {
  readonly active: boolean;
  readonly count: number;
  readonly depth?: number;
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
  `text-ink-faint size-3 transition-transform duration-150 ${
    expanded ? "rotate-90" : ""
  }`;

const stateClassOf = (dropping: boolean, active: boolean): string => {
  if (dropping) {
    return "border-accent/60 bg-accent-soft text-ink ring-1 ring-accent/50";
  }
  if (active) {
    return "border-line/90 bg-surface text-ink font-semibold shadow-card before:bg-accent before:absolute before:inset-y-1.5 before:left-0.5 before:w-0.5 before:rounded-full";
  }
  return "border-transparent text-ink-2 hover:bg-ink/5 hover:text-ink";
};

const DuotoneFolder = ({ toneColor }: { readonly toneColor: string }) => (
  <svg
    aria-hidden
    className="size-3.5 shrink-0"
    fill="none"
    viewBox="0 0 16 16"
  >
    <path
      d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.5c.4 0 .8.2 1.1.5l.8.8c.2.2.5.4.8.4h3.8A1.5 1.5 0 0 1 14 6.2v5.3A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-7z"
      style={{
        fill: `color-mix(in srgb, ${toneColor} 22%, transparent)`,
        stroke: toneColor,
      }}
      strokeWidth={1.35}
    />
  </svg>
);

export const CollectionRow = ({
  active,
  count,
  depth = 0,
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
  <div
    className={`group/fr rounded-control text-caption relative flex h-7.25 w-full items-center gap-1 border pr-2 font-medium transition-colors ${stateClassOf(dropping, active)}`}
    style={{ paddingLeft: `${String(depth * 12 + 6)}px` }}
  >
    {hasChildren ? (
      <button
        aria-expanded={expanded}
        aria-label={expanded ? `Collapse ${title}` : `Expand ${title}`}
        className="app-no-drag text-ink-faint hover:text-ink inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-xs"
        onClick={onToggle}
        type="button"
      >
        <ChevronRight className={chevronClassOf(expanded)} />
      </button>
    ) : (
      <span aria-hidden className="inline-flex size-4 shrink-0" />
    )}
    <button
      aria-current={active ? "page" : undefined}
      className="app-no-drag flex min-w-0 flex-1 items-center gap-1.5 text-left"
      onClick={onSelect}
      type="button"
    >
      <DuotoneFolder toneColor={toneColor} />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span
        className={`text-xs font-medium tabular-nums group-focus-within/fr:hidden group-hover/fr:hidden ${
          active ? "text-ink-soft" : "text-ink-faint"
        }`}
      >
        {String(count)}
      </span>
    </button>
    <span className="app-no-drag absolute inset-y-0 right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/fr:opacity-100 group-hover/fr:opacity-100">
      <button
        aria-label={`Rename collection ${title}`}
        className="text-ink-faint hover:bg-ink/8 hover:text-ink flex size-5 items-center justify-center rounded-xs"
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
        className="text-ink-faint hover:bg-ink/8 hover:text-ink flex size-5 items-center justify-center rounded-xs"
        onClick={(event) => {
          event.stopPropagation();
          onCreateChild();
        }}
        type="button"
      >
        <Plus className="size-3" strokeWidth={1.8} />
      </button>
    </span>
  </div>
);
