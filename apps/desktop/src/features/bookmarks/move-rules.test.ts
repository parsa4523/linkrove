// Move/reorder rule tests: pure math, no store or React. The guards mirror
// App's former inline moveNode/reorder logic.
import { describe, expect, it } from "vitest";

import {
  descendantIdsOf,
  collectionCardZone,
  planMove,
  planReorder,
  reorderIntentFromFinalOrder,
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
    row("collection", null, "a2"),
    row("child", "collection", "a2V"),
  ];

  it("appends the node to the target collection", () => {
    expect(planMove({ collectionId: "collection", nodeId: "a", rows })).toEqual(
      {
        draggedId: "a",
        orderKey: "a3",
        parentId: "collection",
      }
    );
  });

  it("appends to root when collectionId is null", () => {
    expect(planMove({ collectionId: null, nodeId: "child", rows })).toEqual({
      draggedId: "child",
      orderKey: "a3",
      parentId: null,
    });
  });

  it("rejects unknown ids", () => {
    expect(
      planMove({ collectionId: "collection", nodeId: "ghost", rows })
    ).toBeNull();
  });

  it("rejects trashed nodes", () => {
    const trashedRows = [
      row("a", null, "a0"),
      row("t", null, "a1", new Date(0)),
    ];
    expect(
      planMove({ collectionId: null, nodeId: "t", rows: trashedRows })
    ).toBeNull();
  });

  it("rejects same-parent no-ops", () => {
    expect(planMove({ collectionId: null, nodeId: "a", rows })).toBeNull();
  });

  it("rejects drops into the node's own subtree", () => {
    expect(
      planMove({ collectionId: "collection", nodeId: "collection", rows })
    ).toBeNull();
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

  it("relocates a cross-parent pair into the hover's parent", () => {
    const rows2 = [...rows, row("x", "collection", "a5")];
    expect(
      planReorder({
        draggedId: "a",
        hoverId: "x",
        placeBefore: true,
        rows: rows2,
      })
    ).toEqual({ draggedId: "a", orderKey: "a4", parentId: "collection" });
  });

  it("relocates after the hover's parent's last child", () => {
    const rows2 = [
      ...rows,
      row("x", "collection", "a5"),
      row("y", "collection", "a6"),
    ];
    expect(
      planReorder({
        draggedId: "a",
        hoverId: "y",
        placeBefore: false,
        rows: rows2,
      })
    ).toEqual({ draggedId: "a", orderKey: "a7", parentId: "collection" });
  });

  it("rejects a relocate into the dragged node's own subtree", () => {
    const rows2 = [...rows, row("coll", null, "a5"), row("kid", "coll", "a6")];
    expect(
      planReorder({
        draggedId: "coll",
        hoverId: "kid",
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

describe("collectionCardZone", () => {
  it("splits the card 30/40/30", () => {
    expect(collectionCardZone(0)).toBe("before");
    expect(collectionCardZone(0.29)).toBe("before");
    expect(collectionCardZone(0.3)).toBe("into");
    expect(collectionCardZone(0.5)).toBe("into");
    expect(collectionCardZone(0.7)).toBe("into");
    expect(collectionCardZone(0.71)).toBe("after");
    expect(collectionCardZone(1)).toBe("after");
  });
});

describe("reorderIntentFromFinalOrder", () => {
  it("anchors on the predecessor (the card it lands after)", () => {
    expect(
      reorderIntentFromFinalOrder({
        draggedId: "c",
        order: ["a", "b", "c", "d"],
      })
    ).toEqual({ hoverId: "b", placeBefore: false });
  });

  it("anchors on the successor at the wall head", () => {
    expect(
      reorderIntentFromFinalOrder({
        draggedId: "a",
        order: ["a", "b", "c", "d"],
      })
    ).toEqual({ hoverId: "b", placeBefore: true });
  });

  it("anchors on the predecessor when the card landed last", () => {
    expect(
      reorderIntentFromFinalOrder({
        draggedId: "a",
        order: ["b", "c", "d", "a"],
      })
    ).toEqual({ hoverId: "d", placeBefore: false });
  });

  it("returns null when the dragged card is missing or alone", () => {
    expect(
      reorderIntentFromFinalOrder({ draggedId: "x", order: ["a", "b"] })
    ).toBeNull();
    expect(
      reorderIntentFromFinalOrder({ draggedId: "a", order: ["a"] })
    ).toBeNull();
  });
});
