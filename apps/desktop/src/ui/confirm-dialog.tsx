// ConfirmDialog — accessible modal confirmation built on Base UI AlertDialog.
// Used for Archive confirmations (with synced-browser impact & skip toggle),
// Permanent Delete / Empty Archive destructive prompts, and unsaved-draft
// discard checks.
import { AlertDialog } from "@base-ui/react/alert-dialog";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { Button } from "./button";

export interface ConfirmDialogProps {
  readonly cancelLabel?: string;
  readonly checkboxLabel?: string;
  readonly confirmLabel: string;
  readonly description: ReactNode;
  readonly onConfirm: (checkboxChecked: boolean) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly preview?: ReactNode;
  readonly syncTargets?: readonly string[];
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
  syncTargets,
  title,
  variant = "accent",
}: ConfirmDialogProps) => {
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (open) {
      setChecked(false);
    }
  }, [open]);

  return (
    <AlertDialog.Root onOpenChange={onOpenChange} open={open}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="app-no-drag fixed inset-0 z-[70] bg-black/30 backdrop-blur-[2px]" />
        <AlertDialog.Popup
          className={`app-no-drag bg-surface shadow-float fixed top-1/2 left-1/2 z-[71] flex w-[min(420px,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-2xl border p-5 outline-none ${
            variant === "danger" ? "border-danger/40" : "border-line"
          }`}
        >
          <AlertDialog.Title
            className={`font-display text-base leading-tight font-semibold ${
              variant === "danger" ? "text-danger" : "text-ink"
            }`}
          >
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-ink-2 text-[13px] leading-relaxed">
            {description}
          </AlertDialog.Description>
          {preview === undefined ? null : <div>{preview}</div>}
          {syncTargets !== undefined && syncTargets.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {syncTargets.map((target) => (
                <span
                  className="border-line bg-sunk text-ink-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                  key={target}
                >
                  <span aria-hidden className="bg-warn size-1.5 rounded-full" />
                  {target}
                </span>
              ))}
            </div>
          ) : null}
          {checkboxLabel === undefined ? null : (
            <label className="text-ink-2 flex cursor-pointer items-center gap-2 text-xs select-none">
              <input
                checked={checked}
                className="accent-[var(--color-accent)]"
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
