// Labeled sheet field row — mirrors the Doop `FieldRow` (c8tbz6q95s), desktop
// variant. Visuals in the .frow rules in index.css.
import type { ReactNode } from "react";

interface FieldRowProps {
  readonly children: ReactNode;
  readonly first?: boolean;
  readonly label: string;
}

export const FieldRow = ({ children, first = false, label }: FieldRowProps) => (
  <div className="frow" data-first={first ? "true" : "false"}>
    <div className="flabel">{label}</div>
    <div className="fctrl">{children}</div>
  </div>
);

FieldRow.displayName = "FieldRow";
