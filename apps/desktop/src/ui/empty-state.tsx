// EmptyState — dashed tile with glyph (or TagChip media slot), title, hint and
// optional accent action. Mirrors the Doop `EmptyState` (cu7zjpgkk3). Visuals
// in the .etile rules in index.css.
import type { ReactElement, ReactNode } from "react";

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
}: EmptyStateProps) => (
  <div className="etile">
    {media === undefined && glyph === undefined ? null : (
      <div className="emedia">
        {glyph}
        {media}
      </div>
    )}
    <div className="etitle">{title}</div>
    <div className="ehint">{hint}</div>
    {action === undefined ? null : (
      <button className="eact" onClick={action.onClick} type="button">
        {action.label}
      </button>
    )}
  </div>
);

EmptyState.displayName = "EmptyState";
