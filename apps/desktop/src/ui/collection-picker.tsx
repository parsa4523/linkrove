// CollectionPicker — the sheet's collection row, mirroring the Doop
// `CollectionPicker` (cjp6cb9hdr). Visuals in the Doop-port CSS in index.css.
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
}: CollectionPickerProps) => (
  <button
    aria-expanded={expanded}
    aria-haspopup="listbox"
    className="cpick app-no-drag"
    onClick={onClick}
    type="button"
  >
    <span aria-hidden className="cdot2" style={{ background: toneColor }} />
    <span className="cpick-lb">{label}</span>
    {typeof count === "number" ? (
      <span className="ccnt">· {String(count)}</span>
    ) : null}
    <svg
      aria-hidden
      className="cchev"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  </button>
);

CollectionPicker.displayName = "CollectionPicker";
