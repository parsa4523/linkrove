import { describe, expect, it } from "vitest";

import {
  EMPTY_SELECTION,
  addRange,
  clearSelection,
  pruneTo,
  rangeTo,
  selectAll,
  toggleOne,
} from "./selection";

describe("selection", () => {
  it("toggles one id and tracks the anchor", () => {
    const after = toggleOne(EMPTY_SELECTION, "a");
    expect([...after.ids]).toEqual(["a"]);
    expect(after.anchorId).toBe("a");
    const again = toggleOne(after, "a");
    expect(again.ids.size).toBe(0);
    expect(again.anchorId).toBeNull();
  });

  it("ranges from anchor to clicked id in either direction", () => {
    const order = ["a", "b", "c", "d", "e"];
    const anchored = toggleOne(EMPTY_SELECTION, "b");
    const ranged = rangeTo(anchored, "d", order);
    expect([...ranged.ids].toSorted()).toEqual(["b", "c", "d"]);
    const reversed = rangeTo(anchored, "a", order);
    expect([...reversed.ids].toSorted()).toEqual(["a", "b"]);
  });

  it("falls back to single select when the anchor left the order", () => {
    const order = ["a", "b", "c"];
    const ranged = rangeTo(toggleOne(EMPTY_SELECTION, "x"), "b", order);
    expect([...ranged.ids]).toEqual(["b"]);
  });

  it("adds ranges without replacing", () => {
    const base = toggleOne(EMPTY_SELECTION, "a");
    const merged = addRange(base, ["a", "b"]);
    expect([...merged.ids].toSorted()).toEqual(["a", "b"]);
  });

  it("selects all with the first id as anchor", () => {
    const all = selectAll(["a", "b"]);
    expect(all.anchorId).toBe("a");
    expect(all.ids.size).toBe(2);
  });

  it("prunes ids absent from the order and drops a stale anchor", () => {
    const state = { anchorId: "gone", ids: new Set(["gone", "keep"]) };
    const pruned = pruneTo(state, ["keep"]);
    expect([...pruned.ids]).toEqual(["keep"]);
    expect(pruned.anchorId).toBeNull();
  });

  it("clear returns to empty", () => {
    expect(clearSelection()).toEqual(EMPTY_SELECTION);
  });
});
