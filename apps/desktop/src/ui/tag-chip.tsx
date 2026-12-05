// Tag chip — mirrors the Doop `TagChip` (cuklxuijfk): rest|active|add variants.
import { tv } from "tailwind-variants";
import type { VariantProps } from "tailwind-variants";

export const tagChipVariants = tv({
  defaultVariants: {
    variant: "rest",
  },
  slots: {
    dot: "bg-dot size-1.5 flex-none rounded-full",
    root: "app-no-drag rounded-pill bg-sunk text-ink-2 inline-flex h-6.5 cursor-pointer items-center gap-1.5 border-0 px-2.75 font-sans text-xs leading-none font-medium whitespace-nowrap",
  },
  variants: {
    variant: {
      active: {
        dot: "bg-accent",
        root: "bg-accent-soft text-accent-deep",
      },
      add: {
        dot: "hidden",
        root: "border-line text-ink-3 border border-dashed bg-transparent",
      },
      rest: {},
    },
  },
});

type TagChipVariants = VariantProps<typeof tagChipVariants>;

interface TagChipProps extends TagChipVariants {
  readonly label: string;
  readonly onClick?: () => void;
}

export const TagChip = ({ label, onClick, variant }: TagChipProps) => {
  const styles = tagChipVariants({ variant });
  return (
    <button
      className={styles.root()}
      data-variant={variant ?? "rest"}
      onClick={onClick}
      type="button"
    >
      <span aria-hidden className={styles.dot()} />
      <span>{label}</span>
    </button>
  );
};

TagChip.displayName = "TagChip";
