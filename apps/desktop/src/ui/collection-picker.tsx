// CollectionPicker — the sheet's collection row, mirroring the Doop
// `CollectionPicker` (cjp6cb9hdr).
import { ChevronDown } from "lucide-react";
import { tv } from "tailwind-variants";

const collectionPickerVariants = tv({
  slots: {
    chevron: "text-ink-3 ml-auto size-3.5 flex-none",
    count: "text-ink-3",
    dot: "size-2.5 flex-none rounded-full",
    label: "min-w-0 flex-1 truncate text-left",
    root: "app-no-drag border-line bg-sunk text-ink hover:bg-line/50 flex w-full cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 font-sans text-sm leading-none",
  },
});

interface CollectionPickerProps {
  readonly count?: number;
  /** Combobox semantics: whether the options popover is open. */
  readonly expanded?: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly toneColor: string;
}

export const CollectionPicker = ({
  count,
  expanded = false,
  label,
  onClick,
  toneColor,
}: CollectionPickerProps) => {
  const styles = collectionPickerVariants();
  return (
    <button
      aria-expanded={expanded}
      aria-haspopup="listbox"
      className={styles.root()}
      onClick={onClick}
      type="button"
    >
      <span
        aria-hidden
        className={styles.dot()}
        style={{ background: toneColor }}
      />
      <span className={styles.label()}>{label}</span>
      {typeof count === "number" ? (
        <span className={styles.count()}>· {String(count)}</span>
      ) : null}
      <ChevronDown className={styles.chevron()} />
    </button>
  );
};

CollectionPicker.displayName = "CollectionPicker";
