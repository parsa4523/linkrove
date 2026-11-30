import { X } from "lucide-react";
// SheetShell — the 460px right side sheet, mirroring the Doop `SheetShell`
// (cvsmk9ccyo). Visuals in the Doop-port CSS in index.css. Escape closes the
// sheet unless a descendant consumed the key (defaultPrevented); Tab is
// trapped inside and focus returns to the opener on unmount.
import { motion } from "motion/react";
import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

import { SLIDE_SPRING } from "./motion";

interface SheetShellProps {
  readonly children: ReactNode;
  readonly footer: ReactNode;
  readonly headerActions?: ReactNode;
  readonly onClose: () => void;
  readonly title: string;
}

const FOCUSABLE_SELECTOR =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

const focusablesIn = (shell: HTMLElement): HTMLElement[] =>
  [...shell.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (element) => element.offsetParent !== null
  );

export const SheetShell = ({
  children,
  footer,
  headerActions,
  onClose,
  title,
}: SheetShellProps) => {
  const headingId = useId();
  const shellRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement;
    const shell = shellRef.current;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        document.querySelector('[role="alertdialog"]') === null
      ) {
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab" && shell !== null) {
        const focusables = focusablesIn(shell);
        const [first] = focusables;
        const last = focusables.at(-1);
        if (first === undefined || last === undefined) {
          event.preventDefault();
          return;
        }
        const active = document.activeElement;
        // The shell container itself (initial focus) counts as "before
        // first" so a backward Tab wraps to the last control, not out.
        const atEdge = event.shiftKey
          ? active === first || active === shell
          : active === last;
        if (!(active instanceof Node) || !shell.contains(active) || atEdge) {
          event.preventDefault();
          if (event.shiftKey) {
            last.focus();
          } else {
            first.focus();
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    if (shell !== null && !shell.contains(document.activeElement)) {
      shell.focus();
    }
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (opener instanceof HTMLElement) {
        opener.focus();
      }
    };
  }, []);

  return (
    <motion.div
      animate={{ x: 0 }}
      aria-labelledby={headingId}
      aria-modal="true"
      className="bshell app-no-drag"
      exit={{ x: "100%" }}
      initial={{ x: "100%" }}
      ref={shellRef}
      role="dialog"
      tabIndex={-1}
      transition={SLIDE_SPRING}
    >
      <div className="bhead">
        <h2 id={headingId}>{title}</h2>
        <div className="flex items-center gap-1">
          {headerActions}
          <button
            aria-label="Close"
            className="bicon"
            onClick={onClose}
            type="button"
          >
            <X className="size-[18px]" />
          </button>
        </div>
      </div>
      <div className="bbody">{children}</div>
      <div className="bfoot">{footer}</div>
    </motion.div>
  );
};
