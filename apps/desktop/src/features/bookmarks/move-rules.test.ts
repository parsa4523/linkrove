// Move rule tests: pure math, no store or React. Ordering is retired, so the
// only decision left is the move-into guard set.
import { describe, expect, it } from "vitest";

import { descendantIdsOf, planMove } from "./move-rules";

const row = (
  id: string,
  parentId: string | null,
  deletedAt: Date | null = null
): { deletedAt: Date | null; id: string; parentId: string | null } => ({
  deletedAt,
  id,
  parentId,
});

describe("descendantIdsOf", () => {
  it("returns the node plus its whole subtree", () => {
    const rows = [row("p", null), row("f", "p"), row("d", "f")];
    expect(descendantIdsOf(rows, "p")).toEqual(new Set(["p", "f", "d"]));
  });

  it("walks through trashed descendants too (restore needs them)", () => {
    const rows = [row("p", null), row("f", "p"), row("d", "f", new Date(0))];
    expect(descendantIdsOf(rows, "p")).toEqual(new Set(["p", "f", "d"]));
  });
});

describe("planMove", () => {
  const rows = [
    row("a", null),
    row("b", null),
    row("collection", null),
    row("child", "collection"),
  ];

  it("moves the node into the target collection", () => {
    expect(planMove({ collectionId: "collection", nodeId: "a", rows })).toEqual(
      {
        draggedId: "a",
        parentId: "collection",
      }
    );
  });

  it("moves to root when collectionId is null", () => {
    expect(planMove({ collectionId: null, nodeId: "child", rows })).toEqual({
      draggedId: "child",
      parentId: null,
    });
  });

  it("rejects unknown ids", () => {
    expect(
      planMove({ collectionId: "collection", nodeId: "ghost", rows })
    ).toBeNull();
  });

  it("rejects trashed nodes", () => {
    const trashedRows = [row("a", null), row("t", null, new Date(0))];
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
