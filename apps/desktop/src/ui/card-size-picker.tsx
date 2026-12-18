import type { NodeSizeValue } from "@linkrove/schema/schema";
// CardSizePicker — 4-way segmented control for per-bookmark card size
// override (Auto | Compact | Standard | Tall), matching AspectRatioPicker's
// roving-tabindex radiogroup keyboard contract.
import { motion } from "motion/react";
import { useId, useRef } from "react";
import { tv } from "tailwind-variants";

import { POP_SPRING } from "./motion";

const cardSizePickerVariants = tv({
  slots: {
    pill: "bg-surface shadow-card absolute inset-0 rounded-full",
    root: "bg-ink/6 inline-grid grid-cols-4 rounded-full p-0.75",
    tab: "relative rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
  },
  variants: {
    checked: {
      false: {
        tab: "text-ink-3 hover:text-ink",
      },
      true: {
        tab: "text-ink",
      },
    },
  },
});

type SizeId = NodeSizeValue | null;

interface SizeOption {
  readonly id: SizeId;
  readonly label: string;
}

const SIZES: readonly SizeOption[] = [
  { id: null, label: "Auto" },
  { id: "compact", label: "Compact" },
  { id: "standard", label: "Standard" },
  { id: "tall", label: "Tall" },
];

interface CardSizePickerProps {
  readonly onPick: (size: NodeSizeValue | null) => void;
  readonly size: NodeSizeValue | null;
}

export const CardSizePicker = ({ onPick, size }: CardSizePickerProps) => {
  const pillLayoutId = useId();
  const checked = SIZES.findIndex((option) => option.id === size);
  const activeIndex = checked === -1 ? 0 : checked;
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (event: {
    readonly key: string;
    readonly preventDefault: () => void;
  }): void => {
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !backward) {
      return;
    }
    event.preventDefault();
    const delta = forward ? 1 : -1;
    const next = (activeIndex + delta + SIZES.length) % SIZES.length;
    onPick(SIZES[next].id);
    tabs.current[next]?.focus();
  };

  const rootStyles = cardSizePickerVariants();
  return (
    <div
      aria-label="Card size"
      className={rootStyles.root()}
      onKeyDown={handleKeyDown}
      role="radiogroup"
    >
      {SIZES.map((option, index) => {
        const isChecked = activeIndex === index;
        const tabStyles = cardSizePickerVariants({ checked: isChecked });
        return (
          <button
            aria-checked={isChecked}
            className={tabStyles.tab()}
            key={option.id ?? "auto"}
            onClick={() => {
              onPick(option.id);
            }}
            ref={(el) => {
              tabs.current[index] = el;
            }}
            role="radio"
            tabIndex={isChecked ? 0 : -1}
            type="button"
          >
            {isChecked ? (
              <motion.span
                className={tabStyles.pill()}
                layoutId={pillLayoutId}
                transition={POP_SPRING}
              />
            ) : null}
            <span className="relative z-10">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
};
