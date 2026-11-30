// AccordionHeader: collapsible uppercase sidebar section toggle with optional
// item count and trailing action (e.g. "+" new collection), plus persisted open
// state helpers shared across sidebar accordion sections.
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export const readAccordionOpenPref = (key: string): boolean => {
  try {
    return localStorage.getItem(key) !== "false";
  } catch {
    return true;
  }
};

export const writeAccordionOpenPref = (key: string, open: boolean): void => {
  try {
    localStorage.setItem(key, String(open));
  } catch {
    // Persistence is best-effort; the accordion stays usable without it.
  }
};

interface AccordionHeaderProps {
  readonly count?: number;
  readonly onToggle: () => void;
  readonly open: boolean;
  readonly title: string;
  readonly trailing?: ReactNode;
}

export const AccordionHeader = ({
  count,
  onToggle,
  open,
  title,
  trailing,
}: AccordionHeaderProps) => (
  <div className="flex items-center gap-0.5 px-1 pt-2.5 pb-1">
    <button
      aria-expanded={open}
      className="app-no-drag text-ink-faint hover:text-ink flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-[10px] font-semibold tracking-[0.08em] uppercase"
      onClick={onToggle}
      type="button"
    >
      <ChevronRight
        aria-hidden
        className={`size-3 shrink-0 transition-transform duration-150 ${
          open ? "rotate-90" : ""
        }`}
      />
      <span className="truncate">{title}</span>
      {count === undefined ? null : (
        <span className="ml-auto font-medium tabular-nums opacity-80">
          {String(count)}
        </span>
      )}
    </button>
    {trailing}
  </div>
);
