// Fractional order-key helpers over `fractional-indexing`. All sibling
// placement in the app (append, insert-between, reorder) goes through these
// so key semantics stay in one place.
import { generateKeyBetween } from "fractional-indexing";

/** Key that sorts after every key in `siblingOrderKeys` (append at the end). */
export const appendOrderKey = (siblingOrderKeys: readonly string[]): string =>
  generateKeyBetween(siblingOrderKeys.at(-1) ?? null, null);

/** Key placing a node between two siblings (either side may be null = edge). */
export const orderKeyBetween = (
  prevOrderKey: string | null,
  nextOrderKey: string | null
): string => generateKeyBetween(prevOrderKey, nextOrderKey);
