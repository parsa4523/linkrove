// Toast hook: App's single-toast surface. Latest toast wins; auto-expires
// after TOAST_TIMEOUT_MS; dismiss/expire clears the timer first.
import { useCallback, useEffect, useRef, useState } from "react";

import type { ToastSpec } from "./toast";
import { TOAST_TIMEOUT_MS } from "./toast-viewport";

export const useToast = (): {
  readonly dismissToast: () => void;
  readonly showToast: (spec: ToastSpec) => void;
  readonly toast: ToastSpec | null;
} => {
  const [toast, setToast] = useState<ToastSpec | null>(null);
  const timerRef = useRef<number | null>(null);
  const nextIdRef = useRef(0);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    []
  );

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const dismissToast = useCallback((): void => {
    clearTimer();
    setToast(null);
  }, []);

  const showToast = useCallback((spec: ToastSpec): void => {
    clearTimer();
    nextIdRef.current += 1;
    setToast({ ...spec, id: spec.id ?? nextIdRef.current });
    timerRef.current = window.setTimeout(() => {
      setToast(null);
    }, TOAST_TIMEOUT_MS);
  }, []);

  return { dismissToast, showToast, toast };
};
