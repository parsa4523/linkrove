// Flow-masonry layout tests: pure geometry, no DOM. Expectations derive from
// the greedy shortest-column contract (ties → lowest column index) and the
// 420px estimate that covers cards the ResizeObserver has not measured yet.
import { describe, expect, it } from "vitest";

import {
  ESTIMATED_CARD_HEIGHT,
  MAX_COLUMNS,
  MIN_COLUMNS,
  SECTION_HEADER_HEIGHT,
  TARGET_CARD_WIDTH,
  WALL_GAP,
  columnCountOf,
  columnWidthOf,
  layoutSectionedWall,
  layoutWall,
  sectionOfOrder,
} from "./wall-layout";

const heightMap = (entries: Record<string, number>): Map<string, number> =>
  new Map(Object.entries(entries));

const arrayMove = <T>(
  items: readonly T[],
  from: number,
  to: number
): readonly T[] => {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) {
    next.splice(to, 0, moved);
  }
  return next;
};

describe("columnCountOf", () => {
  it("seats zero and negative widths in one column", () => {
    expect(columnCountOf(0)).toBe(MIN_COLUMNS);
    expect(columnCountOf(-1)).toBe(MIN_COLUMNS);
    expect(columnCountOf(-200)).toBe(MIN_COLUMNS);
  });

  it("clamps a width that rounds to zero steps up to one column", () => {
    // 132 + WALL_GAP is just under half a 294px step, so the derived count is 0.
    expect(columnCountOf(132)).toBe(1);
  });

  it("gives a wall roughly one target step wide a single column", () => {
    expect(columnCountOf(TARGET_CARD_WIDTH)).toBe(1);
  });

  it("splits a two-step wall into two columns", () => {
    expect(columnCountOf(560)).toBe(2);
  });

  it("flips from three to four columns at the exact rounding boundary", () => {
    // The half-step boundary sits at width 1015: (1015 + WALL_GAP) / step = 3.5.
    expect(columnCountOf(1014)).toBe(3);
    expect(columnCountOf(1015)).toBe(4);
  });

  it("never decreases as the container widens", () => {
    let previous = MIN_COLUMNS;
    for (let width = 0; width <= 4000; width += 1) {
      const count = columnCountOf(width);
      expect(count).toBeGreaterThanOrEqual(previous);
      previous = count;
    }
  });

  it("clamps huge widths to MAX_COLUMNS", () => {
    expect(columnCountOf(4000)).toBe(MAX_COLUMNS);
    expect(columnCountOf(10_000)).toBe(MAX_COLUMNS);
  });

  it("splits a 1280px wall into four columns of near-target width", () => {
    // The motivating case: the former ladder seated 1280px in three fat columns.
    expect(columnCountOf(1280)).toBe(4);
    expect(columnWidthOf(1280, columnCountOf(1280), WALL_GAP)).toBe(
      (1280 - 3 * WALL_GAP) / 4
    );
  });

  it("splits the container width minus inter-column gaps", () => {
    expect(columnWidthOf(1600, 4, WALL_GAP)).toBe((1600 - 3 * WALL_GAP) / 4);
    expect(columnWidthOf(0, 4, WALL_GAP)).toBe(0);
    expect(columnWidthOf(600, 0, WALL_GAP)).toBe(0);
  });
});

describe("layoutWall", () => {
  it("greedily fills the currently-shortest column and breaks ties toward the lowest index", () => {
    const layout = layoutWall(
      ["a", "b", "c", "d"],
      heightMap({ a: 100, b: 100, c: 100, d: 100 }),
      100,
      0,
      2
    );
    expect(layout.positions.get("a")).toEqual({ x: 0, y: 0 });
    expect(layout.positions.get("b")).toEqual({ x: 100, y: 0 });
    // a/b tied the columns at 100/100 — c lands in column 0.
    expect(layout.positions.get("c")).toEqual({ x: 0, y: 100 });
    expect(layout.positions.get("d")).toEqual({ x: 100, y: 100 });
    expect(layout.wallHeight).toBe(200);
  });

  it("sends the first card to column 0 when every column ties", () => {
    const layout = layoutWall(["only"], heightMap({ only: 50 }), 80, 10, 3);
    expect(layout.positions.get("only")).toEqual({ x: 0, y: 0 });
    expect(layout.wallHeight).toBe(50);
  });

  it("lets a measured height drive the column choice", () => {
    const layout = layoutWall(
      ["a", "b", "c"],
      heightMap({ a: 200, b: 50, c: 10 }),
      100,
      0,
      2
    );
    // b left column 1 at 50 — c must join it there, not stack under a.
    expect(layout.positions.get("c")).toEqual({ x: 100, y: 50 });
    expect(layout.wallHeight).toBe(200);
  });

  it("stacks every card in one column", () => {
    const layout = layoutWall(
      ["a", "b"],
      heightMap({ a: 100, b: 50 }),
      300,
      20,
      1
    );
    expect(layout.positions.get("a")).toEqual({ x: 0, y: 0 });
    expect(layout.positions.get("b")).toEqual({ x: 0, y: 120 });
    expect(layout.wallHeight).toBe(170);
  });

  it("seats ids missing from heights (trashed rows included) with the estimate", () => {
    const layout = layoutWall(
      ["live", "trashed"],
      heightMap({ live: 100 }),
      200,
      0,
      2
    );
    expect(layout.positions.get("trashed")).toEqual({
      x: 200,
      y: 0,
    });
    expect(layout.wallHeight).toBe(ESTIMATED_CARD_HEIGHT);
  });

  it("uses per-card estimatedHeights when provided before ResizeObserver measures", () => {
    const layout = layoutWall(
      ["short", "tall", "next"],
      new Map(),
      200,
      0,
      2,
      heightMap({ next: 120, short: 90, tall: 300 })
    );
    expect(layout.positions.get("short")).toEqual({ x: 0, y: 0 });
    expect(layout.positions.get("tall")).toEqual({ x: 200, y: 0 });
    expect(layout.positions.get("next")).toEqual({ x: 0, y: 90 });
    expect(layout.wallHeight).toBe(300);
  });

  it("returns an empty layout for an empty order", () => {
    expect(layoutWall([], new Map(), 200, WALL_GAP, 4)).toEqual({
      positions: new Map(),
      wallHeight: 0,
    });
  });

  it("re-seats the tail monotonically after an arrayMove reorder", () => {
    const heights = heightMap({ a: 100, b: 100, c: 100, d: 100, e: 100 });
    const before = layoutWall(["a", "b", "c", "d", "e"], heights, 100, 0, 2);
    expect(before.positions.get("e")).toEqual({ x: 0, y: 200 });

    const after = layoutWall(
      arrayMove(["a", "b", "c", "d", "e"], 0, 2),
      heights,
      100,
      0,
      2
    );
    // New order b,c,a,d,e: b and c keep their relative order, a lands at the
    // hover slot, and the displaced tail d,e each re-seat exactly one slot.
    expect(after.positions.get("b")).toEqual({ x: 0, y: 0 });
    expect(after.positions.get("c")).toEqual({ x: 100, y: 0 });
    expect(after.positions.get("a")).toEqual({ x: 0, y: 100 });
    expect(after.positions.get("d")).toEqual({ x: 100, y: 100 });
    expect(after.positions.get("e")).toEqual({ x: 0, y: 200 });
    expect(after.wallHeight).toBe(300);
  });

  it("shifts each displaced card by exactly one slot in a single column", () => {
    const heights = heightMap({ a: 100, b: 100, c: 100, d: 100 });
    const after = layoutWall(
      arrayMove(["a", "b", "c", "d"], 0, 3),
      heights,
      300,
      0,
      1
    );
    expect(after.positions.get("b")).toEqual({ x: 0, y: 0 });
    expect(after.positions.get("c")).toEqual({ x: 0, y: 100 });
    expect(after.positions.get("d")).toEqual({ x: 0, y: 200 });
    expect(after.positions.get("a")).toEqual({ x: 0, y: 300 });
  });
});

describe("sectionOfOrder", () => {
  const now = Date.now();
  const DAY = 86_400_000;
  const age = (days: number): Date => new Date(now - days * DAY);

  it("bands recency into Today / This week / Earlier", () => {
    const bands = sectionOfOrder(
      ["a", "b", "c", "d"],
      new Map([
        ["a", age(0.1)],
        ["b", age(2)],
        ["c", age(30)],
        ["d", age(0.5)],
      ])
    );
    expect(bands).toEqual([
      { ids: ["a", "d"], key: "today", label: "Today" },
      { ids: ["b"], key: "week", label: "This week" },
      { ids: ["c"], key: "earlier", label: "Earlier" },
    ]);
  });

  it("labels Earlier accurately when Today and Earlier exist with empty This week", () => {
    const bands = sectionOfOrder(
      ["today-1", "older-1"],
      new Map([
        ["today-1", age(0.2)],
        ["older-1", age(30)],
      ])
    );
    expect(bands).toEqual([
      { ids: ["today-1"], key: "today", label: "Today" },
      { ids: ["older-1"], key: "earlier", label: "Earlier" },
    ]);
  });

  it("sections This week and Earlier when Today is empty", () => {
    const bands = sectionOfOrder(
      ["week-1", "older-1"],
      new Map([
        ["week-1", age(3)],
        ["older-1", age(20)],
      ])
    );
    expect(bands).toEqual([
      { ids: ["week-1"], key: "week", label: "This week" },
      { ids: ["older-1"], key: "earlier", label: "Earlier" },
    ]);
  });

  it("returns a single unlabelled band when all items fall in one band", () => {
    const bands = sectionOfOrder(
      ["a", "b"],
      new Map([
        ["a", age(10)],
        ["b", age(40)],
      ])
    );
    expect(bands).toEqual([{ ids: ["a", "b"], key: "all", label: null }]);
  });

  it("routes rows without a date to the Earlier band", () => {
    const bands = sectionOfOrder(
      ["a", "b"],
      new Map([
        ["a", null],
        ["b", age(0.2)],
      ])
    );
    expect(bands).toEqual([
      { ids: ["b"], key: "today", label: "Today" },
      { ids: ["a"], key: "earlier", label: "Earlier" },
    ]);
  });
});

describe("layoutSectionedWall", () => {
  it("reserves the header band above each labelled section's cards", () => {
    const laid = layoutSectionedWall(
      [
        { ids: ["a", "b"], key: "today", label: "Today" },
        { ids: ["c"], key: "earlier", label: "Earlier" },
      ],
      heightMap({ a: 100, b: 100, c: 100 }),
      100,
      0,
      1
    );
    expect(laid.sections).toHaveLength(2);
    expect(laid.sections[0]?.key).toBe("today");
    expect(laid.sections[0]?.label).toBe("Today");
    expect(laid.sections[0]?.top).toBe(0);
    expect(laid.sections[0]?.positions.get("a")).toEqual({
      x: 0,
      y: SECTION_HEADER_HEIGHT,
    });
    expect(laid.sections[0]?.positions.get("b")).toEqual({
      x: 0,
      y: SECTION_HEADER_HEIGHT + 100,
    });
    const secondTop = SECTION_HEADER_HEIGHT + 200;
    expect(laid.sections[1]?.key).toBe("earlier");
    expect(laid.sections[1]?.label).toBe("Earlier");
    expect(laid.sections[1]?.top).toBe(secondTop);
    expect(laid.sections[1]?.positions.get("c")).toEqual({
      x: 0,
      y: secondTop + SECTION_HEADER_HEIGHT,
    });
    expect(laid.wallHeight).toBe(secondTop + SECTION_HEADER_HEIGHT + 100);
  });

  it("lays an unlabelled single group flat from the top", () => {
    const laid = layoutSectionedWall(
      [{ ids: ["a", "b"], key: "all", label: null }],
      heightMap({ a: 100, b: 100 }),
      100,
      0,
      1
    );
    expect(laid.sections[0]?.positions.get("a")).toEqual({ x: 0, y: 0 });
    expect(laid.sections[0]?.positions.get("b")).toEqual({ x: 0, y: 100 });
    expect(laid.wallHeight).toBe(200);
  });

  it("returns an empty layout for zero columns", () => {
    const laid = layoutSectionedWall(
      [{ ids: ["a"], key: "today", label: "Today" }],
      heightMap({}),
      100,
      0,
      0
    );
    expect(laid.wallHeight).toBe(0);
    expect(laid.sections).toHaveLength(0);
  });
});
