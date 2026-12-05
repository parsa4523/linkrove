// ConfirmDialog — accessible modal confirmation built on Base UI AlertDialog.
// Used for Archive confirmations (with skip toggle), Permanent Delete / Empty
// Archive destructive prompts, and unsaved-draft discard checks.
import { AlertDialog } from "@base-ui/react/alert-dialog";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { tv } from "tailwind-variants";

import { Button } from "./button";

const confirmDialogVariants = tv({
  defaultVariants: {
    variant: "accent",
  },
  slots: {
    backdrop: "app-no-drag fixed inset-0 z-70 bg-black/30 backdrop-blur-xs",
    checkbox: "accent-accent",
    description: "text-ink-2 text-sm leading-relaxed",
    popup:
      "app-no-drag bg-surface shadow-float fixed top-1/2 left-1/2 z-70 flex w-105 max-w-11/12 -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-2xl border p-5 outline-none",
    title: "font-display text-base leading-tight font-semibold",
  },
  variants: {
    variant: {
      accent: {
        popup: "border-line",
        title: "text-ink",
      },
      danger: {
        popup: "border-danger/40",
        title: "text-danger",
      },
    },
  },
});

export interface ConfirmDialogProps {
  readonly cancelLabel?: string;
  readonly checkboxLabel?: string;
  readonly confirmLabel: string;
  readonly description: ReactNode;
  readonly onConfirm: (checkboxChecked: boolean) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly preview?: ReactNode;
  readonly title: string;
  readonly variant?: "accent" | "danger";
}

export const ConfirmDialog = ({
  cancelLabel = "Cancel",
  checkboxLabel,
  confirmLabel,
  description,
  onConfirm,
  onOpenChange,
  open,
  preview,
  title,
  variant = "accent",
}: ConfirmDialogProps) => {
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (open) {
      setChecked(false);
    }
  }, [open]);

  const styles = confirmDialogVariants({ variant });

  return (
    <AlertDialog.Root onOpenChange={onOpenChange} open={open}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={styles.backdrop()} />
        <AlertDialog.Popup className={styles.popup()}>
          <AlertDialog.Title className={styles.title()}>
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className={styles.description()}>
            {description}
          </AlertDialog.Description>
          {preview === undefined ? null : <div>{preview}</div>}
          {checkboxLabel === undefined ? null : (
            <label className="text-ink-2 flex cursor-pointer items-center gap-2 text-xs select-none">
              <input
                checked={checked}
                className={styles.checkbox()}
                onChange={(event) => {
                  setChecked(event.target.checked);
                }}
                type="checkbox"
              />
              <span>{checkboxLabel}</span>
            </label>
          )}
          <div className="mt-1 flex items-center justify-end gap-2">
            <AlertDialog.Close
              render={(props) => (
                <Button
                  {...props}
                  autoFocus={variant === "danger"}
                  size="md"
                  variant="ghost"
                >
                  {cancelLabel}
                </Button>
              )}
            />
            <Button
              autoFocus={variant !== "danger"}
              onClick={() => {
                onConfirm(checked);
                onOpenChange(false);
              }}
              size="md"
              variant={variant === "danger" ? "danger" : "accent"}
            >
              {confirmLabel}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
};
