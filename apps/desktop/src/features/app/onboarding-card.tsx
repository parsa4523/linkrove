// OnboardingCard: the first-run checklist card inside the bookmark wall.
// Renders three .onboard-row steps (pair / import / first save) driven by
// plain counts, not store access — app.tsx owns the wiring. All three done
// → null (the card disappears); total-empty first run still renders.
import { Check } from "lucide-react";
import type { ReactNode } from "react";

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

const StepDot = ({ done }: { readonly done: boolean }) =>
  done ? (
    <Check aria-hidden className="ob-dot" size={12} strokeWidth={3} />
  ) : (
    <span aria-hidden className="ob-dot" />
  );

// Done rows are inert <div>s; actionable rows become <button>s so the step
// is keyboard-focusable. The button reset lives in index.css (.onboard-row-btn).
const OnboardingRow = (step: OnboardingStep): ReactNode => {
  const inner = (
    <>
      <StepDot done={step.done} />
      <span>{step.label}</span>
    </>
  );
  if (step.onClick !== undefined && !step.done) {
    return (
      <button
        className="onboard-row onboard-row-btn"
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
      className="onboard-row"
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
  return (
    <section aria-label="Set up your library" className="onboard">
      <h2>Set up your library</h2>
      {steps.map(OnboardingRow)}
    </section>
  );
};
