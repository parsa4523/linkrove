// Wall drag session tests: pure transitions, no React or dnd-kit.
import { describe, expect, it } from "vitest";

import { beginDrag, moveTo, previewOpen, rebase } from "./wall-session";

const CANONICAL = ["a", "b", "c", "d"];

const parentIdOf = (id: string): string | null => (id === "d" ? "p2" : "p1");

const unknownParentOf = (id: string): string | null | undefined =>
  id === "c" ? undefined : "p1";

describe("beginDrag", () => {
  it("returns null for an id outside the canonical order", () => {
    expect(beginDrag({ activeId: "z", canonical: CANONICAL })).toBeNull();
  });

  it("opens a session whose render order equals the base", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    expect(session).not.toBeNull();
    expect(session?.base).toBe(CANONICAL);
    expect(session?.order).toBe(session?.base);
    expect(session?.activeId).toBe("a");
  });
});

describe("moveTo rejections", () => {
  it("returns null for a null session", () => {
    expect(moveTo(null, "b", parentIdOf)).toBeNull();
  });

  it("returns the input for an unknown overId", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    expect(moveTo(session, "zz", parentIdOf)).toBe(session);
  });

  it("returns the input when the session's activeId left the base", () => {
    // activeId governs: begin over [a,b,c], then row "a" is deleted mid-drag.
    const session = rebase(
      beginDrag({ activeId: "a", canonical: ["a", "b", "c"] }),
      ["b", "c"]
    );
    expect(moveTo(session, "c", parentIdOf)).toBe(session);
  });

  it("opens a preview for a cross-parent pair (relocate on commit)", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    const moved = moveTo(session, "d", parentIdOf);
    expect(moved).not.toBe(session);
    expect(moved?.order).toEqual(["b", "c", "d", "a"]);
    expect(moved?.base).toBe(CANONICAL);
  });

  it("returns the input when a parent lookup is undefined", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    expect(moveTo(session, "c", unknownParentOf)).toBe(session);
  });

  it("returns the input for the self-slot", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    expect(moveTo(session, "a", parentIdOf)).toBe(session);
  });
});

describe("moveTo", () => {
  it("splices from base, never composing with the previous preview", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    const first = moveTo(session, "c", parentIdOf);
    expect(first?.order).toEqual(["b", "c", "a", "d"]);
    // Second move resplices base [a,b,c,d] (a over b -> [b,a,c,d]); a
    // composition on the first preview would have produced [a,b,c,d].
    const second = moveTo(first, "b", parentIdOf);
    expect(second?.order).toEqual(["b", "a", "c", "d"]);
  });

  it("opens a preview: order diverges from the untouched base", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    const moved = moveTo(session, "c", parentIdOf);
    expect(moved?.base).toEqual(CANONICAL);
    expect(moved?.order).not.toEqual(moved?.base);
    expect(moved).not.toBe(session);
  });
});

describe("rebase", () => {
  it("returns null for a null session", () => {
    expect(rebase(null, CANONICAL)).toBeNull();
  });

  it("returns the input when the live ids equal the base", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    expect(rebase(session, ["a", "b", "c", "d"])).toBe(session);
  });

  it("rewrites base and order to the live ids when they differ", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    const rebased = rebase(session, ["d", "c", "b", "a"]);
    expect(rebased).not.toBe(session);
    expect(rebased?.base).toBe(rebased?.order);
    expect(rebased?.base).toEqual(["d", "c", "b", "a"]);
    expect(rebased?.activeId).toBe("a");
  });
});

describe("rejected move then rebase", () => {
  it("leaves the session unchanged through a no-op rebase", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    const rejected = moveTo(session, "c", unknownParentOf);
    expect(rejected).toBe(session);
    const rebased = rebase(rejected, [...CANONICAL]);
    expect(rebased).toBe(session);
  });
});

describe("previewOpen", () => {
  it("is false for null and pristine sessions", () => {
    expect(previewOpen(null)).toBe(false);
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    expect(previewOpen(session)).toBe(false);
  });

  it("is true once a move splices the preview", () => {
    const session = beginDrag({ activeId: "a", canonical: CANONICAL });
    const moved = moveTo(session, "c", parentIdOf);
    expect(previewOpen(moved)).toBe(true);
  });
});
