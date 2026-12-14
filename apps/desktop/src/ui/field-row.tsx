// Labeled sheet field row — mirrors the Doop `FieldRow` (c8tbz6q95s), desktop
// variant.
import type { ReactNode } from "react";
import { tv } from "tailwind-variants";

const fieldRowVariants = tv({
  defaultVariants: {
    first: false,
  },
  slots: {
    control: "flex min-w-0 flex-wrap gap-2",
    label:
      "text-ink-3 tracking-label mb-2 block font-sans text-xs leading-none font-semibold uppercase",
    root: "mt-5",
  },
  variants: {
    first: {
      false: {
        root: "mt-5",
      },
      true: {
        root: "mt-6",
      },
    },
  },
});

interface FieldRowProps {
  readonly children: ReactNode;
  readonly first?: boolean;
  readonly htmlFor?: string;
  readonly label: string;
}

export const FieldRow = ({
  children,
  first = false,
  htmlFor,
  label,
}: FieldRowProps) => {
  const styles = fieldRowVariants({ first });
  return (
    <div className={styles.root()}>
      {htmlFor === undefined ? (
        <div className={styles.label()}>{label}</div>
      ) : (
        <label className={styles.label()} htmlFor={htmlFor}>
          {label}
        </label>
      )}
      <div className={styles.control()}>{children}</div>
    </div>
  );
};

FieldRow.displayName = "FieldRow";
