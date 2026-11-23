// CardActions: the design's hover-revealed circular blur actions (favorite /
// edit / trash).
import { Pencil, Star, Trash } from "lucide-react";

/** Circular blur action button (hover-revealed), per the design's sc-actions. */
export const ACTION_CLASS =
  "app-no-drag flex size-7 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65";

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
        <Star
          className="size-3.5"
          fill={favorited ? "currentColor" : "none"}
          strokeWidth={1.6}
        />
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
          <Pencil className="size-3.5" strokeWidth={1.6} />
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
        <Trash className="size-3.5" strokeWidth={1.6} />
      </button>
    </div>
  );
};
