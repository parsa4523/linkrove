// Pure wall-drag session state machine: one immutable record per drag, with
// total transitions. The splice is always computed from `base` (the canonical
// order at begin or last rebase), never from `order`, so repeated moves can
// never compound. Rejections return the INPUT reference so callers can
// identity-check "unchanged" and skip the state update.

export interface WallDragSession {
  /** Id frozen at begin; every splice moves this row. */
  readonly activeId: string;
  /** Canonical wall order at begin (or last rebase); the splice source. */
  readonly base: readonly string[];
  /** What the wall renders; starts equal to base, diverges on each move. */
  readonly order: readonly string[];
}

const sequenceEqual = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * True when a move has opened a preview gap (the render order differs from
 * the canonical base). A pristine session has nothing to commit.
 */
export const previewOpen = (session: WallDragSession | null): boolean =>
  session !== null && !sequenceEqual(session.order, session.base);

const arrayMove = <T>(array: readonly T[], from: number, to: number): T[] => {
  const next = [...array];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) {
    return next;
  }
  next.splice(to, 0, moved);
  return next;
};

/** Open a session over `canonical`; null when `activeId` is not a wall row. */
export const beginDrag = (args: {
  readonly activeId: string;
  readonly canonical: readonly string[];
}): WallDragSession | null => {
  if (!args.canonical.includes(args.activeId)) {
    return null;
  }
  return {
    activeId: args.activeId,
    base: args.canonical,
    order: args.canonical,
  };
};

/**
 * Splice the session so `activeId` sits at `overId`'s index. Total: a null
 * session returns null, and every rejection (ids outside `base`, unknown
 * parent lookup, self-slot, no-op splice) returns the INPUT reference;
 * success returns the session with a new `order` (preview open). The splice
 * always reads `base`, never `order`. Cross-parent splices open the preview:
 * the commit layer relocates the card into the anchor's collection
 * (move-rules.planReorder), so the wall previews what the drop will do.
 */
export const moveTo = (
  session: WallDragSession | null,
  overId: string,
  parentIdOf: (id: string) => string | null | undefined
): WallDragSession | null => {
  if (session === null) {
    return null;
  }
  const from = session.base.indexOf(session.activeId);
  const to = session.base.indexOf(overId);
  if (from === -1 || to === -1) {
    return session;
  }
  if (
    parentIdOf(session.activeId) === undefined ||
    parentIdOf(overId) === undefined
  ) {
    return session;
  }
  if (from === to) {
    return session;
  }
  const spliced = arrayMove(session.base, from, to);
  if (sequenceEqual(spliced, session.base)) {
    return session;
  }
  return { ...session, order: spliced };
};

/**
 * Point the session at the live wall order. Live ids equal to `base` return
 * the input (unrelated re-render; the preview survives); otherwise — commit
 * landed or rows moved underneath, resolved identically — a fresh session
 * whose base and order are the live ids.
 */
export const rebase = (
  session: WallDragSession | null,
  liveIds: readonly string[]
): WallDragSession | null => {
  if (session === null) {
    return null;
  }
  if (sequenceEqual(liveIds, session.base)) {
    return session;
  }
  return {
    activeId: session.activeId,
    base: liveIds,
    order: liveIds,
  };
};
