// EmptyState — dashed tile with glyph (or TagChip media slot), title, hint and
// optional accent action. Mirrors the Doop `EmptyState` (cu7zjpgkk3).
import type { ReactElement, ReactNode } from "react";
import { tv } from "tailwind-variants";

const emptyStateVariants = tv({
  slots: {
    action:
      "bg-accent text-on-accent mt-2 cursor-pointer rounded-full border-0 px-3.25 py-1.75 font-sans text-xs leading-none font-medium transition duration-150 ease-out hover:brightness-108",
    hint: "text-ink-3 max-w-62.5 font-sans text-xs leading-normal font-normal",
    media: "mx-auto block opacity-85 [&>svg]:size-6.5",
    root: "border-line bg-surface flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center",
    title: "text-ink text-md font-sans leading-tight font-semibold",
  },
});

interface EmptyStateProps {
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
  };
  readonly glyph?: ReactElement;
  readonly media?: ReactNode;
  readonly title: string;
  readonly hint: string;
}

export const EmptyState = ({
  action,
  glyph,
  hint,
  media,
  title,
}: EmptyStateProps) => {
  const styles = emptyStateVariants();
  return (
    <div className={styles.root()}>
      {media === undefined && glyph === undefined ? null : (
        <div className={styles.media()}>
          {glyph}
          {media}
        </div>
      )}
      <div className={styles.title()}>{title}</div>
      <div className={styles.hint()}>{hint}</div>
      {action === undefined ? null : (
        <button
          className={styles.action()}
          onClick={action.onClick}
          type="button"
        >
          {action.label}
        </button>
      )}
    </div>
  );
};

EmptyState.displayName = "EmptyState";
