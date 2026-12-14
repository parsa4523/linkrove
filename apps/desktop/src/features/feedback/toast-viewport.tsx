// ToastViewport: renders the current toast (message + action) at the bottom
// center. Pure presentation; App owns the toast state and its timeout.
import { AnimatePresence, motion } from "motion/react";
import { tv } from "tailwind-variants";

import { POP_SPRING } from "../../ui/motion";
import type { ToastSpec } from "./toast";

const TOAST_TIMEOUT_MS = 6000;

const toastVariants = tv({
  slots: {
    action:
      "bg-accent-soft text-accent-deep cursor-pointer rounded-lg border-0 px-3 py-1.5 font-sans text-xs leading-none font-semibold hover:brightness-97",
    card: "border-line bg-surface text-ink shadow-float pointer-events-auto flex max-w-130 items-center gap-3 rounded-md border py-2.5 pr-2.5 pl-4 font-sans text-sm leading-snug font-medium",
    viewport:
      "pointer-events-none fixed bottom-6 left-1/2 z-80 flex -translate-x-1/2 flex-col items-center gap-2",
  },
});

interface ToastViewportProps {
  readonly onExpire: () => void;
  readonly toast: ToastSpec | null;
}

/** Auto-expire: clear the toast once its lifetime passes. */
const ToastViewport = ({ onExpire, toast }: ToastViewportProps) => {
  const key = toast === null ? null : String(toast.id ?? toast.message);
  const styles = toastVariants();
  return (
    <div aria-live="polite" className={styles.viewport()} role="status">
      <AnimatePresence>
        {toast === null ? null : (
          <motion.div
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className={styles.card()}
            exit={{ opacity: 0, y: 8 }}
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            key={key}
            transition={POP_SPRING}
          >
            <span>{toast.message}</span>
            {toast.actionLabel === undefined ||
            toast.onAction === undefined ? null : (
              <button
                className={styles.action()}
                onClick={() => {
                  toast.onAction?.();
                  onExpire();
                }}
                type="button"
              >
                {toast.actionLabel}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export { TOAST_TIMEOUT_MS };
export { ToastViewport };
