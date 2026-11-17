// CardActions: the design's hover-revealed circular blur actions (favorite /
// edit / trash) and glyphs shared by the card + sidebar.

/** Circular blur action button (hover-revealed), per the design's sc-actions. */
export const ACTION_CLASS =
  "app-no-drag flex size-7 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65";

const StarGlyph = ({ filled = false }: { readonly filled?: boolean }) => (
  <svg
    aria-hidden
    className="size-3.5"
    fill={filled ? "currentColor" : "none"}
    stroke="currentColor"
    strokeLinejoin="round"
    strokeWidth="1.6"
    viewBox="0 0 24 24"
  >
    <path d="m12 3.6 2.6 5.4 5.9.8-4.3 4.1 1.05 5.9L12 17l-5.25 2.8 1.05-5.9L3.5 9.8l5.9-.8L12 3.6Z" />
  </svg>
);

export const PencilGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    viewBox="0 0 24 24"
  >
    <path
      d="m16.5 4.5 3 3M4 20l.9-3.6L15.6 5.7a1.5 1.5 0 0 1 2.12 0l.58.58a1.5 1.5 0 0 1 0 2.12L7.6 19.1 4 20Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const TrashGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    viewBox="0 0 24 24"
  >
    <path
      d="M6 7.5h12M9.5 7.5V6a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 6v1.5m-7 0 .6 10a1.5 1.5 0 0 0 1.5 1.4h4.8a1.5 1.5 0 0 0 1.5-1.4l.6-10"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

interface CardActionsProps {
  readonly favorited: boolean;
  readonly onEdit?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rowId: string;
  readonly trashed: boolean;
}

export const CardActions = ({
  favorited,
  onEdit,
  onRestore,
  onToggleFavorite,
  onTrash,
  rowId,
  trashed,
}: CardActionsProps) => {
  if (trashed) {
    return (
      <div className="absolute top-3 right-3 z-10">
        <button
          className="app-no-drag rounded-full bg-black/45 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-md hover:bg-emerald-500"
          onClick={() => {
            onRestore(rowId);
          }}
          type="button"
        >
          Restore
        </button>
      </div>
    );
  }
  return (
    <div className="absolute top-3 right-3 z-10 flex translate-y-1 gap-1.5 opacity-0 transition-[opacity,transform] duration-150 ease-out group-hover:translate-y-0 group-hover:opacity-100 focus-within:translate-y-0 focus-within:opacity-100">
      <button
        aria-label={favorited ? "Remove from favorites" : "Add to favorites"}
        className={`${ACTION_CLASS} ${favorited ? "text-amber-300" : ""}`}
        onClick={() => {
          onToggleFavorite(rowId, !favorited);
        }}
        type="button"
      >
        <StarGlyph filled={favorited} />
      </button>
      {onEdit === undefined ? null : (
        <button
          aria-label="Edit bookmark"
          className={ACTION_CLASS}
          onClick={() => {
            onEdit(rowId);
          }}
          type="button"
        >
          <PencilGlyph />
        </button>
      )}
      <button
        aria-label="Trash bookmark"
        className={`${ACTION_CLASS} hover:bg-red-500/80`}
        onClick={() => {
          onTrash(rowId);
        }}
        type="button"
      >
        <TrashGlyph />
      </button>
    </div>
  );
};
