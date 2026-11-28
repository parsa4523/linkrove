// Selection model for the wall/list: an ordered set of node ids plus the
// anchor id for shift-range semantics. Pure state transitions — no React, no
// store access. The hub (App) owns a SelectionState and calls these.

export interface SelectionState {
  /** Range anchor for shift-click/shift-⌘A extension. */
  readonly anchorId: string | null;
  readonly ids: ReadonlySet<string>;
}

export const EMPTY_SELECTION: SelectionState = {
  anchorId: null,
  ids: new Set(),
};

export const isSelected = (state: SelectionState, nodeId: string): boolean =>
  state.ids.has(nodeId);

export const selectionCount = (state: SelectionState): number => state.ids.size;

/** Plain click clears the selection; on a card it doubles as toggle-select
 * when a selection already exists (click a selected card = deselect). */
export const clickClears = (state: SelectionState): boolean =>
  state.ids.size > 0;

export const toggleOne = (
  state: SelectionState,
  nodeId: string
): SelectionState => {
  const ids = new Set(state.ids);
  if (ids.delete(nodeId)) {
    return { anchorId: ids.size === 0 ? null : state.anchorId, ids };
  }
  ids.add(nodeId);
  return { anchorId: nodeId, ids };
};

/** Shift-select: range from the anchor (or first row) to nodeId, inclusive. */
export const rangeTo = (
  state: SelectionState,
  nodeId: string,
  order: readonly string[]
): SelectionState => {
  const anchor = state.anchorId ?? order[0] ?? nodeId;
  const start = order.indexOf(anchor);
  const end = order.indexOf(nodeId);
  if (start === -1 || end === -1) {
    return { anchorId: nodeId, ids: new Set([nodeId]) };
  }
  const [lo, hi] = start < end ? [start, end] : [end, start];
  const ids = new Set(order.slice(lo, hi + 1));
  return { anchorId: anchor, ids };
};

/** Add an entire range without replacing (⌘A or add-to-selection shifts). */
export const addRange = (
  state: SelectionState,
  ids: readonly string[]
): SelectionState => ({
  anchorId: state.anchorId,
  ids: new Set([...state.ids, ...ids]),
});

export const selectAll = (order: readonly string[]): SelectionState => ({
  anchorId: order[0] ?? null,
  ids: new Set(order),
});

export const clearSelection = (): SelectionState => EMPTY_SELECTION;

/** Prune ids that no longer exist in the visible order (view switches,
 * filters). */
export const pruneTo = (
  state: SelectionState,
  order: readonly string[]
): SelectionState => {
  const live = new Set(order);
  const ids = new Set([...state.ids].filter((id) => live.has(id)));
  if (ids.size === state.ids.size) {
    return state;
  }
  return {
    anchorId:
      state.anchorId !== null && live.has(state.anchorId)
        ? state.anchorId
        : null,
    ids,
  };
};
