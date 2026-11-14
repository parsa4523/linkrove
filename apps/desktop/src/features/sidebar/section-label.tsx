// SectionLabel: uppercase sidebar section header (design's .sec).
import type { ReactNode } from "react";

export const SectionLabel = ({
  children,
}: {
  readonly children: ReactNode;
}) => (
  <p className="text-ink-faint px-2.5 pt-4 pb-1.5 text-[10px] font-semibold tracking-[0.09em] uppercase">
    {children}
  </p>
);
