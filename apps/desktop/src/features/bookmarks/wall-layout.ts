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

export type SectionKey = "all" | "earlier" | "today" | "week";

export interface SectionBand {
  readonly ids: readonly string[];
  readonly key: SectionKey;
  readonly label: string | null;
}

/** Sectioned wall: label bands interleaved with per-section masonry. */
export interface WallSection {
  readonly count: number;
  readonly key: SectionKey;
  readonly label: string | null;
  readonly positions: ReadonlyMap<string, WallSlot>;
  /** Top of the section header within the wall. */
  readonly top: number;
}

export interface SectionedWallLayout {
  readonly sections: readonly WallSection[];
  readonly wallHeight: number;
}

/** Height the rendered section header occupies (label + vertical breathing room). */
export const SECTION_HEADER_HEIGHT = 32;

export const WALL_GAP = 14;

/** Cards aim for this rendered width; the column count derives from it, not from breakpoints. */
export const TARGET_CARD_WIDTH = 280;

/** Lower clamp on the derived column count. */
export const MIN_COLUMNS = 1;

/** Upper clamp so very wide windows cannot mint arbitrarily many columns. */
export const MAX_COLUMNS = 8;

/**
 * One column per target-card step, gaps included. Rounds so a partial step
 * still fills toward the target width, then clamps to MIN/MAX_COLUMNS.
 */
export const columnCountOf = (containerWidth: number): number => {
  const derived = Math.round(
    (containerWidth + WALL_GAP) / (TARGET_CARD_WIDTH + WALL_GAP)
  );
  return Math.min(Math.max(derived, MIN_COLUMNS), MAX_COLUMNS);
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

const placeColumnItems = (
  ids: readonly string[],
  heights: ReadonlyMap<string, number>,
  columnWidth: number,
  gap: number,
  columnCount: number,
  baseY: number,
  estimatedHeights?: ReadonlyMap<string, number>
): {
  readonly bottom: number;
  readonly positions: Map<string, WallSlot>;
} => {
  const positions = new Map<string, WallSlot>();
  const columnHeights = Array.from({ length: columnCount }, () => 0);
  let maxBottom = baseY;

  for (const id of ids) {
    let shortest = 0;
    for (const [index, colHeight] of columnHeights.entries()) {
      if (colHeight < columnHeights[shortest]) {
        shortest = index;
      }
    }
    const height =
      heights.get(id) ?? estimatedHeights?.get(id) ?? ESTIMATED_CARD_HEIGHT;
    positions.set(id, {
      x: shortest * (columnWidth + gap),
      y: baseY + columnHeights[shortest],
    });
    columnHeights[shortest] += height + gap;
    const bottom = baseY + columnHeights[shortest] - gap;
    if (bottom > maxBottom) {
      maxBottom = bottom;
    }
  }

  return { bottom: maxBottom, positions };
};

export const layoutWall = (
  order: readonly string[],
  heights: ReadonlyMap<string, number>,
  columnWidth: number,
  gap: number,
  columnCount: number,
  estimatedHeights?: ReadonlyMap<string, number>
): WallLayout => {
  if (columnCount <= 0 || order.length === 0) {
    return { positions: new Map(), wallHeight: 0 };
  }
  const { bottom, positions } = placeColumnItems(
    order,
    heights,
    columnWidth,
    gap,
    columnCount,
    0,
    estimatedHeights
  );
  return { positions, wallHeight: bottom };
};

const DAY_MS = 86_400_000;
const TODAY = 0;
const WEEK = 1;
const OLDER = 2;

const bandOf = (ageDays: number): number => {
  if (ageDays < 1) {
    return TODAY;
  }
  return ageDays < 7 ? WEEK : OLDER;
};

/**
 * Bands rows into Today / This week / Earlier sections by createdAt age.
 * Only emits labelled bands when more than one band is non-empty; otherwise
 * returns a single unlabelled `"all"` band. Pure, order-preserving.
 */
export const sectionOfOrder = (
  order: readonly string[],
  createdAtById: ReadonlyMap<string, Date | null>
): readonly SectionBand[] => {
  const today: string[] = [];
  const week: string[] = [];
  const earlier: string[] = [];
  const now = Date.now();
  for (const id of order) {
    const createdAt = createdAtById.get(id) ?? null;
    if (createdAt === null) {
      earlier.push(id);
      continue;
    }
    const ageDays = (now - createdAt.getTime()) / DAY_MS;
    const band = bandOf(ageDays);
    if (band === TODAY) {
      today.push(id);
    } else if (band === WEEK) {
      week.push(id);
    } else {
      earlier.push(id);
    }
  }
  const candidates: readonly SectionBand[] = [
    { ids: today, key: "today", label: "Today" },
    { ids: week, key: "week", label: "This week" },
    { ids: earlier, key: "earlier", label: "Earlier" },
  ];
  const nonEmpty = candidates.filter((band) => band.ids.length > 0);
  if (nonEmpty.length <= 1) {
    return [{ ids: order, key: "all", label: null }];
  }
  return nonEmpty;
};

/**
 * Sectioned masonry: each band from sectionOfOrder lays out as its own
 * short wall. A labelled section reserves SECTION_HEADER_HEIGHT above its
 * cards for the header band (the header renders at section.top); an
 * unlabelled one starts cards at the cursor directly. Sections stack with
 * one gap.
 */
export const layoutSectionedWall = (
  bands: readonly SectionBand[],
  heights: ReadonlyMap<string, number>,
  columnWidth: number,
  gap: number,
  columnCount: number,
  estimatedHeights?: ReadonlyMap<string, number>
): SectionedWallLayout => {
  const sections: WallSection[] = [];
  let cursor = 0;
  if (columnCount <= 0 || bands.length === 0) {
    return { sections, wallHeight: 0 };
  }
  for (const band of bands) {
    const hasHeader = band.label !== null;
    const contentTop = cursor + (hasHeader ? SECTION_HEADER_HEIGHT : 0);
    const { bottom, positions } = placeColumnItems(
      band.ids,
      heights,
      columnWidth,
      gap,
      columnCount,
      contentTop,
      estimatedHeights
    );
    sections.push({
      count: band.ids.length,
      key: band.key,
      label: band.label,
      positions,
      top: cursor,
    });
    cursor = bottom + gap;
  }
  const wallHeight = sections.length === 0 ? 0 : cursor - gap;
  return { sections, wallHeight };
};
