// Collection-tone palette from the Doop canvas (--color-tone-1…7): a stable
// per-collection color for dots and collection glyphs. Values are CSS var
// references so the canvas token file stays the single source of truth.
const TONE_COUNT = 7;

const HASH_SEED = 5381;
const HASH_MULTIPLIER = 33;

const hashOf = (seed: string): number => {
  let hash = HASH_SEED;
  for (const char of seed) {
    hash = Math.imul(hash, HASH_MULTIPLIER) + (char.codePointAt(0) ?? 0);
  }
  return ((hash % TONE_COUNT) + TONE_COUNT) % TONE_COUNT;
};

/** Collection tone color: hashed per collection id; roots (null) use tone-root. */
export const toneColorOf = (collectionId: string | null): string => {
  if (collectionId === null) {
    return "var(--color-tone-root)";
  }
  return `var(--color-tone-${String(hashOf(collectionId) + 1)})`;
};
