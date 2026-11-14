// Collection-tone palette from the Doop design (SaveCard data-tone map): a
// stable per-collection color for dots and collection glyphs.
const PALETTE = [
  "#0A84FF",
  "#64D2FF",
  "#FFD60A",
  "#34C759",
  "#FF2D55",
  "#FF9500",
  "#BF5AF2",
] as const;

const HASH_SEED = 5381;
const HASH_MULTIPLIER = 33;

const hashOf = (seed: string): number => {
  let hash = HASH_SEED;
  for (const char of seed) {
    hash = Math.imul(hash, HASH_MULTIPLIER) + (char.codePointAt(0) ?? 0);
  }
  return ((hash % PALETTE.length) + PALETTE.length) % PALETTE.length;
};

/** Collection tone color: hashed per collection id; roots (null) use ink-soft. */
export const toneColorOf = (collectionId: string | null): string => {
  if (collectionId === null) {
    return "#949BA6";
  }
  return PALETTE[hashOf(collectionId)] ?? PALETTE[0] ?? "#949BA6";
};
