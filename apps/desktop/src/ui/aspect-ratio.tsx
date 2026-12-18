import type { NodeAspectValue } from "@linkrove/schema/schema";
// AspectRatioPicker — Bencho's segmented control ported onto the schema's
// NodeAspect values plus the null id (Dynamic): one track, four shape tabs,
// one thumb sliding behind the checked tab. ASPECT_CSS + DEFAULT_COVER_RATIO
// stay the shared token map the SaveCard cover morph consumes.
import { useRef } from "react";
import { tv } from "tailwind-variants";

const aspectPickerVariants = tv({
  slots: {
    root: "bg-ink/6 relative grid w-max rounded-full p-0.5",
    tab: "text-ink-3 ease-bencho hover:text-ink aria-checked:text-ink relative z-1 grid size-10 cursor-pointer place-items-center rounded-full border-0 bg-transparent transition duration-280 active:scale-96 [&>svg]:size-4.5",
    thumb:
      "bg-surface shadow-pill ease-bencho pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 rounded-full transition duration-280",
  },
  variants: {
    on: {
      false: {
        thumb: "opacity-0",
      },
      true: {
        thumb: "opacity-100",
      },
    },
  },
});

// null id = Dynamic: the cover's natural ratio (clamped), the default.
type ShapeId = NodeAspectValue | null;

interface ShapeOption {
  readonly id: ShapeId;
  readonly label: string;
}

export const SHAPES: readonly ShapeOption[] = [
  { id: null, label: "Dynamic, match cover image" },
  { id: "landscape", label: "Landscape, 4 by 3" },
  { id: "square", label: "Square, 1 by 1" },
  { id: "portrait", label: "Portrait, 3 by 4" },
];

export const ASPECT_CSS: Readonly<Record<NodeAspectValue, string>> = {
  landscape: "4 / 3",
  portrait: "3 / 4",
  square: "1 / 1",
};

export const DEFAULT_COVER_RATIO = "1200 / 630";

interface MarkBounds {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

// Equal-area marks on an 18-grid: the 13×13 square is the reference area;
// landscape and portrait hold that area at 4:3 and 3:4. Dynamic is the 16x9
// the band's wide edge suggests.
const MARKS: Readonly<Record<string, MarkBounds>> = {
  dynamic: { height: 9, width: 16, x: 1, y: 4.5 },
  landscape: { height: 11.25, width: 15, x: 1.5, y: 3.38 },
  portrait: { height: 15, width: 11.25, x: 3.38, y: 1.5 },
  square: { height: 13, width: 13, x: 2.5, y: 2.5 },
};

const markKeyOf = (id: ShapeId): string => id ?? "dynamic";

interface AspectRatioPickerProps {
  readonly aspect: string | null;
  readonly onPick: (aspect: NodeAspectValue | null) => void;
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
  const styles = aspectPickerVariants({ on: checked !== -1 });
  return (
    <div
      aria-label="Aspect ratio"
      className={styles.root()}
      onKeyDown={handleKeyDown}
      role="radiogroup"
      style={{ gridTemplateColumns: `repeat(${String(SHAPES.length)}, 40px)` }}
    >
      {/* The thumb slides, it never fades per-option — and the control leads
          the thing it controls: the cover morph settles 520ms behind it. */}
      <span
        aria-hidden
        className={styles.thumb()}
        style={{
          transform: `translateX(${String(thumbAt * 100)}%)`,
          width: `calc((100% - 4px) / ${String(SHAPES.length)})`,
        }}
      />
      {SHAPES.map((shape, index) => (
        <button
          aria-checked={checked === index}
          aria-label={shape.label}
          className={styles.tab()}
          key={markKeyOf(shape.id)}
          onClick={() => {
            pick(index);
          }}
          ref={(el) => {
            tabs.current[index] = el;
          }}
          role="radio"
          // Roving tabindex; unset keeps every tab Tab-reachable.
          tabIndex={checked === -1 || checked === index ? 0 : -1}
          type="button"
        >
          <svg aria-hidden fill="none" viewBox="0 0 18 18">
            <rect
              height={MARKS[markKeyOf(shape.id)].height}
              rx={2}
              // Dashed outline: dynamic is no fixed ratio, so its mark is
              // deliberately indeterminate (the placeholder idiom).
              strokeDasharray={shape.id === null ? "3 2.4" : undefined}
              stroke="currentColor"
              strokeWidth={1.5}
              width={MARKS[markKeyOf(shape.id)].width}
              x={MARKS[markKeyOf(shape.id)].x}
              y={MARKS[markKeyOf(shape.id)].y}
            />
          </svg>
        </button>
      ))}
    </div>
  );
};
