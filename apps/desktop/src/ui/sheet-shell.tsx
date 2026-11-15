// SheetShell — the 460px right side sheet, mirroring the Doop `SheetShell`
// (cvsmk9ccyo). Visuals in the Doop-port CSS in index.css. Escape closes.
import { useEffect } from "react";
import type { ReactNode } from "react";

interface SheetShellProps {
  readonly children: ReactNode;
  readonly footer: ReactNode;
  readonly onClose: () => void;
  readonly title: string;
}

export const SheetShell = ({
  children,
  footer,
  onClose,
  title,
}: SheetShellProps) => {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return (
    <div className="bshell app-no-drag">
      <div className="bhead">
        <h2>{title}</h2>
        <button
          aria-label="Close"
          className="bicon"
          onClick={onClose}
          type="button"
        >
          <svg
            aria-hidden
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.6"
            viewBox="0 0 24 24"
            width="18"
            height="18"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="bbody">{children}</div>
      <div className="bfoot">{footer}</div>
    </div>
  );
};
