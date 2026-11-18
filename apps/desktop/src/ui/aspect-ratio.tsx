import type { NodeAspectValue } from "@bookmark/schema/livestore/tables";
// AspectRatioPicker — Bencho's segmented control ported onto the schema's
// NodeAspect values: one track, three shape tabs, one thumb sliding behind
// the checked tab. ASPECT_CSS + DEFAULT_COVER_RATIO stay the shared token
// map the SaveCard cover morph consumes.
import { useRef } from "react";

interface ShapeOption {
  readonly id: NodeAspectValue;
  readonly label: string;
}

export const SHAPES: readonly ShapeOption[] = [
  { id: "landscape", label: "Landscape, 4 by 3" },
  { id: "square", label: "Square, 1 by 1" },
  { id: "portrait", label: "Portrait, 3 by 4" },
];

export const ASPECT_CSS: Readonly<Record<NodeAspectValue, string>> = {
  landscape: "4 / 3",
  portrait: "3 / 4",
  square: "1 / 1",
};

export const DEFAULT_COVER_RATIO = "4 / 4.8";

interface MarkBounds {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

// Equal-area marks on an 18-grid: the 13×13 square is the reference area;
// landscape and portrait hold that area at 4:3 and 3:4.
const MARKS: Readonly<Record<NodeAspectValue, MarkBounds>> = {
  landscape: { height: 11.25, width: 15, x: 1.5, y: 3.38 },
  portrait: { height: 15, width: 11.25, x: 3.38, y: 1.5 },
  square: { height: 13, width: 13, x: 2.5, y: 2.5 },
};

interface AspectRatioPickerProps {
  readonly aspect: string | null;
  readonly onPick: (aspect: NodeAspectValue) => void;
}

export const AspectRatioPicker = ({
  aspect,
  onPick,
}: AspectRatioPickerProps) => {
  const checked = SHAPES.findIndex((shape) => shape.id === aspect);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const pick = (index: number): void => {
    onPick(SHAPES[index].id);
  };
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
    // Unset: Right/Down enters at the first tab, Left/Up at the last.
    const delta = forward ? 1 : -1;
    let next: number;
    if (checked === -1) {
      next = forward ? 0 : SHAPES.length - 1;
    } else {
      next = (checked + delta + SHAPES.length) % SHAPES.length;
    }
    pick(next);
    // Arrows move focus with the choice (roving-tabindex contract).
    tabs.current[next]?.focus();
  };
  const thumbAt = checked === -1 ? -1 : checked;
  return (
    <div
      aria-label="Aspect ratio"
      className="asp"
      onKeyDown={handleKeyDown}
      role="radiogroup"
    >
      {/* The thumb slides, it never fades per-option — and the control leads
          the thing it controls: the cover morph settles 520ms behind it. */}
      <span
        aria-hidden
        className="asp-thumb"
        data-on={checked === -1 ? "false" : "true"}
        style={{ transform: `translateX(${String(thumbAt * 100)}%)` }}
      />
      {SHAPES.map((shape, index) => (
        <button
          aria-checked={checked === index}
          aria-label={shape.label}
          className="asp-tab"
          key={shape.id}
          onClick={() => {
            pick(index);
          }}
          ref={(el) => {
            tabs.current[index] = el;
          }}
          // Roving tabindex; unset keeps every tab Tab-reachable.
          tabIndex={checked === -1 || checked === index ? 0 : -1}
          type="button"
        >
          <svg aria-hidden fill="none" viewBox="0 0 18 18">
            <rect
              height={MARKS[shape.id].height}
              rx={2}
              stroke="currentColor"
              strokeWidth={1.5}
              width={MARKS[shape.id].width}
              x={MARKS[shape.id].x}
              y={MARKS[shape.id].y}
            />
          </svg>
        </button>
      ))}
    </div>
  );
};
