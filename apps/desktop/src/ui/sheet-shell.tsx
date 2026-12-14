import { X } from "lucide-react";
// SheetShell — the 460px right side sheet, mirroring the Doop `SheetShell`
// (cvsmk9ccyo). Escape closes the sheet unless a descendant consumed the key
// (defaultPrevented); Tab is trapped inside and focus returns to the opener on
// unmount.
import { motion } from "motion/react";
import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { tv } from "tailwind-variants";

import { SLIDE_SPRING } from "./motion";

export const sheetShellVariants = tv({
  slots: {
    // The body is the sheet's scroll container, so it clips focus rings
    // painted outside a control. The padding widens the clip box past the
    // widest ring (2px offset + 2px width) and the matching negative margin
    // keeps content in place; overflow-clip-margin does not apply to scroll
    // containers.
    body: "-m-1.5 flex min-h-0 flex-col overflow-y-auto p-1.5",
    closeButton:
      "text-ink-3 hover:bg-sunk grid size-7 cursor-pointer place-items-center rounded-full border-0 bg-transparent",
    footer: "border-line mt-auto flex items-center gap-2 border-t pt-3",
    header: "flex items-center justify-between",
    heading: "font-display text-ink text-lg leading-tight font-semibold",
    root: "app-no-drag border-line bg-surface shadow-sheet fixed top-0 right-0 bottom-0 z-50 flex w-115 flex-col rounded-l-lg border-l px-5 pt-5 pb-4",
  },
});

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

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const opener = document.activeElement;
    const shell = shellRef.current;
    const onKeyDown = (event: KeyboardEvent): void => {
      const alertOpen = document.querySelector('[role="alertdialog"]') !== null;
      if (event.key === "Escape" && !event.defaultPrevented && !alertOpen) {
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab" && shell !== null && !alertOpen) {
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
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  const styles = sheetShellVariants();

  return (
    <motion.div
      animate={{ x: 0 }}
      aria-labelledby={headingId}
      aria-modal="true"
      className={styles.root()}
      data-slot="sheet-shell"
      exit={{ x: "100%" }}
      initial={{ x: "100%" }}
      ref={shellRef}
      role="dialog"
      tabIndex={-1}
      transition={SLIDE_SPRING}
    >
      <div className={styles.header()}>
        <h2 className={styles.heading()} id={headingId}>
          {title}
        </h2>
        <div className="flex items-center gap-1">
          {headerActions}
          <button
            aria-label="Close"
            className={styles.closeButton()}
            onClick={onClose}
            type="button"
          >
            <X className="size-4.5" />
          </button>
        </div>
      </div>
      <div className={styles.body()}>{children}</div>
      <div className={styles.footer()} data-slot="sheet-footer">
        {footer}
      </div>
    </motion.div>
  );
};
