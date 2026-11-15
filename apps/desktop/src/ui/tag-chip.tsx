// Tag chip — mirrors the Doop `TagChip` (cuklxuijfk): rest|active|add variants.
// Visuals in the .tc rules in index.css.
interface TagChipProps {
  readonly label: string;
  readonly onClick?: () => void;
  readonly variant?: "rest" | "active" | "add";
}

export const TagChip = ({ label, onClick, variant = "rest" }: TagChipProps) => (
  <button
    className="tc app-no-drag"
    data-variant={variant}
    onClick={onClick}
    type="button"
  >
    <span aria-hidden className="tc-dot" />
    <span>{label}</span>
  </button>
);

TagChip.displayName = "TagChip";
