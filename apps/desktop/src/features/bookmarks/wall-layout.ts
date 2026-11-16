// Pure flow-masonry wall layout. The wall order is one ordered id array
// (trashed rows included — they keep occupying slots); layout is a function
// of that order plus measured card heights. Greedy shortest-column
// placement, ties resolved to the lowest column index.
export interface WallSlot {
  readonly x: number;
  readonly y: number;
}

export interface WallLayout {
  readonly positions: ReadonlyMap<string, WallSlot>;
  readonly wallHeight: number;
}

export const WALL_GAP = 14;

/** Tailwind breakpoints of the former columns-* wall: <640 → 1, <1024 → 2, <1536 → 3, else 4. */
export const columnCountOf = (containerWidth: number): number => {
  if (containerWidth < 640) {
    return 1;
  }
  if (containerWidth < 1024) {
    return 2;
  }
  if (containerWidth < 1536) {
    return 3;
  }
  return 4;
};

export const columnWidthOf = (
  containerWidth: number,
  columnCount: number,
  gap: number
): number => {
  if (containerWidth <= 0 || columnCount <= 0) {
    return 0;
  }
  return (containerWidth - (columnCount - 1) * gap) / columnCount;
};

/** First-render height for cards the ResizeObserver has not measured yet. */
export const ESTIMATED_CARD_HEIGHT = 420;

export const layoutWall = (
  order: readonly string[],
  heights: ReadonlyMap<string, number>,
  columnWidth: number,
  gap: number,
  columnCount: number
): WallLayout => {
  const positions = new Map<string, WallSlot>();
  if (columnCount <= 0 || order.length === 0) {
    return { positions, wallHeight: 0 };
  }
  const columnHeights = Array.from({ length: columnCount }, () => 0);
  let wallHeight = 0;
  for (const id of order) {
    let shortest = 0;
    for (const [index, height] of columnHeights.entries()) {
      if (height < columnHeights[shortest]) {
        shortest = index;
      }
    }
    const height = heights.get(id) ?? ESTIMATED_CARD_HEIGHT;
    positions.set(id, {
      x: shortest * (columnWidth + gap),
      y: columnHeights[shortest],
    });
    columnHeights[shortest] += height + gap;
    const bottom = columnHeights[shortest] - gap;
    if (bottom > wallHeight) {
      wallHeight = bottom;
    }
  }
  return { positions, wallHeight };
};
