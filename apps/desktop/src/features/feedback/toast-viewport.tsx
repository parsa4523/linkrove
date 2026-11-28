// ToastViewport: renders the current toast (message + action) at the bottom
// center. Pure presentation; App owns the toast state and its timeout.
import { AnimatePresence, motion } from "motion/react";

import { POP_SPRING } from "../../ui/motion";
import type { ToastSpec } from "./toast";

const TOAST_TIMEOUT_MS = 6000;

interface ToastViewportProps {
  readonly onExpire: () => void;
  readonly toast: ToastSpec | null;
}

/** Auto-expire: clear the toast once its lifetime passes. */
const ToastViewport = ({ onExpire, toast }: ToastViewportProps) => {
  const key = toast === null ? null : toast.message;
  return (
    <div aria-live="polite" className="toast-viewport" role="status">
      <AnimatePresence>
        {toast === null ? null : (
          <motion.div
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="toast"
            exit={{ opacity: 0, y: 8 }}
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            key={key}
            transition={POP_SPRING}
          >
            <span>{toast.message}</span>
            {toast.actionLabel === undefined ||
            toast.onAction === undefined ? null : (
              <button
                className="toast-action"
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
