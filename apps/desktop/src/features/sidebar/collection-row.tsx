// CollectionRow: the design's sidebar collection row — disclosure chevron, tone-
// colored collection glyph, name, subtree count, hover rename/add-child actions.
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
    active ? "text-canvas/70" : "text-ink-faint",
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
    return "bg-ink text-canvas shadow-float";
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
        <svg
          className={chevronClassOf(active, expanded)}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
          width="16"
          height="16"
        >
          <path d="m9 6 6 6-6 6" />
        </svg>
      </span>
      <svg
        aria-hidden
        className="mx-1 size-[18px] shrink-0"
        style={{ fill: toneColor }}
        viewBox="0 0 24 24"
      >
        <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.6a1.5 1.5 0 0 1 1.06.44l1.4 1.4a.5.5 0 0 0 .35.16H19A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z" />
      </svg>
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span
        className={`text-xs font-medium group-hover/fr:hidden ${
          active ? "text-canvas/70" : "text-ink-faint"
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
        <svg
          aria-hidden
          className="size-3"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
          viewBox="0 0 24 24"
        >
          <path d="m16.5 4.5 3 3M4 20l.9-3.6L15.6 5.7a1.5 1.5 0 0 1 2.12 0l.58.58a1.5 1.5 0 0 1 0 2.12L7.6 19.1 4 20Z" />
        </svg>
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
        <svg
          aria-hidden
          className="size-3"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </span>
  </div>
);
