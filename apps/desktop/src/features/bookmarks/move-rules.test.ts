// Move/reorder rule tests: pure math, no store or React. The guards mirror
// App's former inline moveNode/reorder logic.
import { describe, expect, it } from "vitest";

import {
  descendantIdsOf,
  folderCardZone,
  planMove,
  planReorder,
  reorderIntentFromIndexes,
} from "./move-rules";
import type { MoveRuleRow } from "./move-rules";

const row = (
  id: string,
  parentId: string | null,
  orderKey: string,
  deletedAt: Date | null = null
): MoveRuleRow => ({
  deletedAt,
  id,
  orderKey,
  parentId,
});

describe("descendantIdsOf", () => {
  it("returns the node plus its whole subtree", () => {
    const rows = [
      row("p", null, "a0"),
      row("f", "p", "a1"),
      row("d", "f", "a2"),
    ];
    expect(descendantIdsOf(rows, "p")).toEqual(new Set(["p", "f", "d"]));
  });
});

describe("planMove", () => {
  const rows = [
    row("a", null, "a0"),
    row("b", null, "a1"),
    row("folder", null, "a2"),
    row("child", "folder", "a2V"),
  ];

  it("appends the node to the target folder", () => {
    expect(planMove({ folderId: "folder", nodeId: "a", rows })).toEqual({
      draggedId: "a",
      orderKey: "a3",
      parentId: "folder",
    });
  });

  it("appends to root when folderId is null", () => {
    expect(planMove({ folderId: null, nodeId: "child", rows })).toEqual({
      draggedId: "child",
      orderKey: "a3",
      parentId: null,
    });
  });

  it("rejects unknown ids", () => {
    expect(planMove({ folderId: "folder", nodeId: "ghost", rows })).toBeNull();
  });

  it("rejects trashed nodes", () => {
    const trashedRows = [
      row("a", null, "a0"),
      row("t", null, "a1", new Date(0)),
    ];
    expect(
      planMove({ folderId: null, nodeId: "t", rows: trashedRows })
    ).toBeNull();
  });

  it("rejects same-parent no-ops", () => {
    expect(planMove({ folderId: null, nodeId: "a", rows })).toBeNull();
  });

  it("rejects drops into the node's own subtree", () => {
    expect(planMove({ folderId: "folder", nodeId: "folder", rows })).toBeNull();
  });
});

describe("planReorder", () => {
  const rows = [
    row("a", null, "a0"),
    row("b", null, "a1"),
    row("c", null, "a2"),
  ];

  it("inserts before the first sibling (edge key)", () => {
    expect(
      planReorder({ draggedId: "c", hoverId: "a", placeBefore: true, rows })
    ).toEqual({ draggedId: "c", orderKey: "Zz", parentId: null });
  });

  it("inserts between two siblings", () => {
    expect(
      planReorder({ draggedId: "c", hoverId: "b", placeBefore: true, rows })
    ).toEqual({ draggedId: "c", orderKey: "a0V", parentId: null });
  });

  it("inserts after the last sibling (append key)", () => {
    expect(
      planReorder({ draggedId: "a", hoverId: "c", placeBefore: false, rows })
    ).toEqual({ draggedId: "a", orderKey: "a3", parentId: null });
  });

  it("rejects cross-parent pairs", () => {
    const rows2 = [...rows, row("x", "folder", "b0")];
    expect(
      planReorder({
        draggedId: "a",
        hoverId: "x",
        placeBefore: true,
        rows: rows2,
      })
    ).toBeNull();
  });

  it("rejects unknown ids", () => {
    expect(
      planReorder({ draggedId: "a", hoverId: "ghost", placeBefore: true, rows })
    ).toBeNull();
  });

  it("returns null when the computed key equals the current one", () => {
    const tight = [
      row("a", null, "a0"),
      row("b", null, "a0V"),
      row("c", null, "a1"),
    ];
    expect(
      planReorder({
        draggedId: "b",
        hoverId: "a",
        placeBefore: false,
        rows: tight,
      })
    ).toBeNull();
  });
});

describe("folderCardZone", () => {
  it("splits the card 30/40/30", () => {
    expect(folderCardZone(0)).toBe("before");
    expect(folderCardZone(0.29)).toBe("before");
    expect(folderCardZone(0.3)).toBe("into");
    expect(folderCardZone(0.5)).toBe("into");
    expect(folderCardZone(0.7)).toBe("into");
    expect(folderCardZone(0.71)).toBe("after");
    expect(folderCardZone(1)).toBe("after");
  });
});

describe("reorderIntentFromIndexes", () => {
  const ids = ["a", "b", "c", "d"];

  it("maps an upward move to before the next id", () => {
    expect(
      reorderIntentFromIndexes({ ids, nextIndex: 1, prevIndex: 3 })
    ).toEqual({ hoverId: "b", placeBefore: true });
  });

  it("maps a downward move to after the next id", () => {
    expect(
      reorderIntentFromIndexes({ ids, nextIndex: 2, prevIndex: 0 })
    ).toEqual({ hoverId: "c", placeBefore: false });
  });

  it("returns null for degenerate moves", () => {
    expect(
      reorderIntentFromIndexes({ ids, nextIndex: 1, prevIndex: 1 })
    ).toBeNull();
    expect(
      reorderIntentFromIndexes({ ids, nextIndex: -1, prevIndex: 0 })
    ).toBeNull();
    expect(
      reorderIntentFromIndexes({ ids, nextIndex: 4, prevIndex: 0 })
    ).toBeNull();
    expect(
      reorderIntentFromIndexes({ ids, nextIndex: 0, prevIndex: 99 })
    ).toBeNull();
  });
});
