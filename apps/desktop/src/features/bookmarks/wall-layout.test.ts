// Flow-masonry layout tests: pure geometry, no DOM. Expectations derive from
// the greedy shortest-column contract (ties → lowest column index) and the
// 420px estimate that covers cards the ResizeObserver has not measured yet.
import { arrayMove } from "@dnd-kit/sortable";
import { describe, expect, it } from "vitest";

import {
  ESTIMATED_CARD_HEIGHT,
  WALL_GAP,
  columnCountOf,
  columnWidthOf,
  layoutWall,
} from "./wall-layout";

const heightMap = (entries: Record<string, number>): Map<string, number> =>
  new Map(Object.entries(entries));

describe("columnCountOf", () => {
  it("matches the former columns-1 sm:2 lg:3 2xl:4 breakpoints", () => {
    expect(columnCountOf(639)).toBe(1);
    expect(columnCountOf(640)).toBe(2);
    expect(columnCountOf(1023)).toBe(2);
    expect(columnCountOf(1024)).toBe(3);
    expect(columnCountOf(1535)).toBe(3);
    expect(columnCountOf(1536)).toBe(4);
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
