// OnboardingCard: the first-run checklist card inside the bookmark wall.
// Renders three onboarding steps (pair / import / first save) driven by
// plain counts, not store access — app.tsx owns the wiring. All three done
// → null (the card disappears); total-empty first run still renders.
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { tv } from "tailwind-variants";

const onboardingVariants = tv({
  slots: {
    card: "border-line bg-surface shadow-card mx-4 mb-4 flex flex-col gap-3.5 rounded-lg border px-6 py-5",
    dot: "grid size-5 flex-none place-items-center rounded-full font-sans text-xs leading-none font-semibold",
    heading: "font-display text-ink text-lg leading-tight font-semibold",
    row: "text-ink-2 flex items-center gap-3 font-sans text-sm leading-snug",
    rowButton: "w-full cursor-pointer border-0 bg-transparent p-0 text-left",
  },
  variants: {
    done: {
      false: {
        dot: "border-line text-ink-faint border",
      },
      true: {
        dot: "bg-fresh text-white",
      },
    },
  },
});

export interface OnboardingCardProps {
  readonly bookmarkCount: number;
  readonly onAddBookmark: () => void;
  readonly onOpenSettings: () => void;
  readonly pairedBrowsers: number;
  readonly sourcesHealthy: boolean;
}

export interface OnboardingStep {
  readonly done: boolean;
  readonly id: "pair" | "imported" | "saved";
  readonly label: string;
  readonly onClick?: () => void;
}

// A handful of smoke-test rows shouldn't pass for "imported".
const IMPORT_DONE_MIN = 20;

const StepDot = ({ done }: { readonly done: boolean }) => {
  const styles = onboardingVariants({ done });
  return done ? (
    <Check aria-hidden className={styles.dot()} size={12} strokeWidth={3} />
  ) : (
    <span aria-hidden className={styles.dot()} />
  );
};

// Done rows are inert <div>s; actionable rows become <button>s so the step
// is keyboard-focusable.
const OnboardingRow = (step: OnboardingStep): ReactNode => {
  const styles = onboardingVariants({ done: step.done });
  const inner = (
    <>
      <StepDot done={step.done} />
      <span>{step.label}</span>
    </>
  );
  if (step.onClick !== undefined && !step.done) {
    return (
      <button
        className={styles.row({ className: styles.rowButton() })}
        data-state="todo"
        key={step.id}
        onClick={step.onClick}
        type="button"
      >
        {inner}
      </button>
    );
  }
  return (
    <div
      className={styles.row()}
      data-state={step.done ? "done" : "todo"}
      key={step.id}
    >
      {inner}
    </div>
  );
};

export const OnboardingCard = ({
  bookmarkCount,
  onAddBookmark,
  onOpenSettings,
  pairedBrowsers,
}: OnboardingCardProps): ReactNode => {
  const steps: readonly OnboardingStep[] = [
    {
      done: pairedBrowsers > 0,
      id: "pair",
      label: "Pair a browser or import bookmarks",
      onClick: onOpenSettings,
    },
    {
      done: bookmarkCount > IMPORT_DONE_MIN,
      id: "imported",
      label: "Import your existing bookmarks",
    },
    {
      done: bookmarkCount > 0,
      id: "saved",
      label: "Save your first link",
      onClick: onAddBookmark,
    },
  ];
  if (steps.every((step) => step.done)) {
    return null;
  }
  const styles = onboardingVariants();
  return (
    <section aria-label="Set up your library" className={styles.card()}>
      <h2 className={styles.heading()}>Set up your library</h2>
      {steps.map(OnboardingRow)}
    </section>
  );
};
