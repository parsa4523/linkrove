// StatusRow — settings row-card: status dot + bold name + status text +
// optional ellipsized path, trailing timestamp and pill actions.
import { tv } from "tailwind-variants";
import type { VariantProps } from "tailwind-variants";

export const statusRowVariants = tv({
  slots: {
    dot: "bg-fresh size-1.75 flex-none rounded-full",
    name: "text-ink flex-none font-semibold whitespace-nowrap",
    path: "text-ink-3 truncate",
    pill: "bg-surface text-ink shadow-pill hover:bg-accent-soft flex-none cursor-pointer rounded-lg border-0 px-2.5 py-1.5 font-sans text-xs leading-none font-medium",
    root: "bg-sunk flex items-center gap-2.5 rounded-xl px-3 py-2.5 font-sans text-xs leading-snug",
    status: "text-ink-2",
    when: "text-ink-3 ml-auto flex-none",
  },
  variants: {
    dot: {
      idle: {
        dot: "bg-dot",
      },
      none: {
        dot: "hidden",
      },
      ok: {},
    },
  },
});

type StatusRowDot = NonNullable<VariantProps<typeof statusRowVariants>["dot"]>;

interface StatusRowAction {
  readonly label: string;
  readonly onClick: () => void;
}

interface StatusRowProps {
  readonly action?: StatusRowAction;
  readonly dot: StatusRowDot;
  readonly name: string;
  readonly path?: string;
  readonly secondaryAction?: StatusRowAction;
  readonly status: string;
  readonly when?: string;
}

export const StatusRow = ({
  action,
  dot,
  name,
  path,
  secondaryAction,
  status,
  when,
}: StatusRowProps) => {
  const styles = statusRowVariants({ dot });
  return (
    <div className={styles.root()} data-dot={dot}>
      <span aria-hidden className={styles.dot()} />
      <span className={styles.name()}>{name}</span>
      <span className={styles.status()}>{status}</span>
      {path === undefined ? null : (
        <span className={styles.path()}>{path}</span>
      )}
      {when === undefined ? null : (
        <span className={styles.when()}>{when}</span>
      )}
      {action === undefined ? null : (
        <button
          className={styles.pill()}
          onClick={action.onClick}
          type="button"
        >
          {action.label}
        </button>
      )}
      {secondaryAction === undefined ? null : (
        <button
          className={styles.pill()}
          onClick={secondaryAction.onClick}
          type="button"
        >
          {secondaryAction.label}
        </button>
      )}
    </div>
  );
};

StatusRow.displayName = "StatusRow";
