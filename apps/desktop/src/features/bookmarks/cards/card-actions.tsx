// CardActions: the hover-revealed circular blur actions (favorite / edit /
// archive) plus the selection check when a selection exists. Archived cards
// expose Restore + Permanent Delete.
import { Archive, Check, Pencil, Star, Trash2 } from "lucide-react";

/** Circular blur action button (hover-revealed). */
export const ACTION_CLASS =
  "app-no-drag flex size-7 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65";

interface CardActionsProps {
  readonly favorited: boolean;
  readonly onEdit?: (nodeId: string) => void;
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rowId: string;
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly trashed: boolean;
}

export const CardActions = ({
  favorited,
  onEdit,
  onPermanentDelete,
  onRestore,
  onToggleFavorite,
  onToggleSelect,
  onTrash,
  rowId,
  selected,
  selectionMode,
  trashed,
}: CardActionsProps) => {
  if (trashed) {
    return (
      <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5">
        <button
          className="app-no-drag rounded-full bg-black/45 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-md hover:bg-[var(--color-fresh)]"
          onClick={() => {
            onRestore(rowId);
          }}
          type="button"
        >
          Restore
        </button>
        {onPermanentDelete === undefined ? null : (
          <button
            aria-label="Delete bookmark permanently"
            className="app-no-drag flex size-7 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-[var(--color-danger)]"
            onClick={() => {
              onPermanentDelete(rowId);
            }}
            type="button"
          >
            <Trash2 className="size-3.5" strokeWidth={1.7} />
          </button>
        )}
      </div>
    );
  }
  const showCheck = selectionMode === true || selected === true;
  return (
    <div className="absolute top-3 right-3 z-10 flex translate-y-1 gap-1.5 opacity-0 transition-[opacity,transform] duration-150 ease-out group-hover:translate-y-0 group-hover:opacity-100 focus-within:translate-y-0 focus-within:opacity-100">
      {showCheck && onToggleSelect !== undefined ? (
        <button
          aria-label={selected ? "Deselect bookmark" : "Select bookmark"}
          className={`card-check ${
            selected === true ? "opacity-100" : ""
          } transition-opacity`}
          data-checked={selected === true ? "true" : "false"}
          onClick={(event) => {
            event.stopPropagation();
            onToggleSelect(
              rowId,
              event.shiftKey || event.metaKey || event.ctrlKey
            );
          }}
          type="button"
        >
          {selected === true ? <Check size={12} strokeWidth={3} /> : null}
        </button>
      ) : null}
      <button
        aria-label={favorited ? "Remove from favorites" : "Add to favorites"}
        className={`${ACTION_CLASS} ${favorited ? "text-[var(--color-warn)]" : ""}`}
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
        aria-label="Archive bookmark"
        className={`${ACTION_CLASS} hover:bg-[var(--color-danger)]/80`}
        onClick={() => {
          onTrash(rowId);
        }}
        type="button"
      >
        <Archive className="size-3.5" strokeWidth={1.6} />
      </button>
    </div>
  );
};
