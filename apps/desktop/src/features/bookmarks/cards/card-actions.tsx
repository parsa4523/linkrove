// CardActions: the design's hover-revealed circular blur actions (favorite /
// tags / edit / move / trash) and glyphs shared by the card + sidebar.
import type { ReactNode } from "react";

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

export const TagGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    viewBox="0 0 24 24"
  >
    <path
      d="M3.7 10.7V5.2a1.5 1.5 0 0 1 1.5-1.5h5.5a2 2 0 0 1 1.42.59l7.79 7.79a2 2 0 0 1 0 2.83l-5.6 5.6a2 2 0 0 1-2.83 0l-7.79-7.79a2 2 0 0 1-.59-1.42Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="8.3" cy="8.3" r="1.2" fill="currentColor" stroke="none" />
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

export const MoveGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    viewBox="0 0 24 24"
  >
    <path
      d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.6a1.5 1.5 0 0 1 1.06.44l1.4 1.4a.5.5 0 0 0 .35.16H19A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M9 12h6.5m0 0-2.2-2.2M15.5 12l-2.2 2.2"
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

const PlayGlyph = () => (
  <svg aria-hidden className="size-3" fill="currentColor" viewBox="0 0 24 24">
    <path d="M8 5.5v13l11-6.5-11-6.5Z" />
  </svg>
);

interface CardActionsProps {
  readonly favorited: boolean;
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rowId: string;
  readonly trashed: boolean;
}

export const CardActions = ({
  favorited,
  onEdit,
  onEditTags,
  onMoveTo,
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
      {onEditTags === undefined ? null : (
        <button
          aria-label="Edit tags"
          className={ACTION_CLASS}
          onClick={() => {
            onEditTags(rowId);
          }}
          type="button"
        >
          <TagGlyph />
        </button>
      )}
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
      {onMoveTo === undefined ? null : (
        <button
          aria-label="Move bookmark"
          className={ACTION_CLASS}
          onClick={() => {
            onMoveTo(rowId);
          }}
          type="button"
        >
          <MoveGlyph />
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

/** Badge pill for media covers (play glyph + brand for video sources). */
export const MediaBadge = ({ children }: { readonly children: ReactNode }) => (
  <span className="absolute top-3 left-3 z-[3] inline-flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur-md">
    {children}
  </span>
);

export const PlayBadge = ({ brand }: { readonly brand: string }) => (
  <span className="absolute top-3 left-3 z-[3] inline-flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur-md">
    <PlayGlyph />
    {brand}
  </span>
);
