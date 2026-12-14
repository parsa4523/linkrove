// CardActions: the hover-revealed circular blur actions (favorite / edit /
// archive) on the top-right plus an independent top-left selection checkbox
// (revealed on hover or while selecting). Archived cards expose Restore +
// Permanent Delete without requiring hover.
import { Archive, Check, Pencil, Star, Trash2 } from "lucide-react";
import { tv } from "tailwind-variants";

/** Circular blur action button (hover-revealed). */
export const ACTION_CLASS =
  "app-no-drag flex size-7 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65";

const cardCheckVariants = tv({
  base: "app-no-drag absolute top-2.5 left-2.5 z-10 grid size-5.5 cursor-pointer place-items-center rounded-full border-2 border-white/80 bg-black/45 text-white backdrop-blur-sm transition-opacity focus-visible:opacity-100",
  defaultVariants: {
    checked: false,
    visible: false,
  },
  variants: {
    checked: {
      false: "",
      true: "border-accent bg-accent text-on-accent opacity-100",
    },
    visible: {
      false: "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
      true: "opacity-100",
    },
  },
});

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
          className="app-no-drag hover:bg-fresh hover:text-on-fresh rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-md transition-colors"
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
            className="app-no-drag hover:bg-danger hover:text-on-danger flex size-7 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors"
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
  const alwaysShowCheck = selectionMode === true || selected === true;
  return (
    <>
      {onToggleSelect === undefined ? null : (
        <button
          aria-label={selected ? "Deselect bookmark" : "Select bookmark"}
          aria-pressed={selected === true}
          className={cardCheckVariants({
            checked: selected === true,
            visible: alwaysShowCheck,
          })}
          data-checked={selected === true ? "true" : "false"}
          data-slot="card-check"
          onClick={(event) => {
            event.stopPropagation();
            onToggleSelect(rowId, true);
          }}
          type="button"
        >
          {selected === true ? <Check size={12} strokeWidth={3} /> : null}
        </button>
      )}
      <div className="absolute top-3 right-3 z-10 flex translate-y-1 gap-1.5 opacity-0 transition duration-150 ease-out group-hover:translate-y-0 group-hover:opacity-100 focus-within:translate-y-0 focus-within:opacity-100">
        <button
          aria-label={favorited ? "Remove from favorites" : "Add to favorites"}
          className={`${ACTION_CLASS} ${favorited ? "text-warn" : ""}`}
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
          className={`${ACTION_CLASS} hover:bg-danger/80`}
          onClick={() => {
            onTrash(rowId);
          }}
          type="button"
        >
          <Archive className="size-3.5" strokeWidth={1.6} />
        </button>
      </div>
    </>
  );
};
