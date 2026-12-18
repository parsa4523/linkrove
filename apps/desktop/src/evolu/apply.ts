import type { Evolu } from "@evolu/common";
// Thin adapter over the schema's applyWrites: the React binding hands out an
// AppOwnerEvolu (Evolu minus asyncDispose, the binding's non-disposal view),
// so the one structural upcast to Evolu lives here.
import { applyWrites } from "@linkrove/schema/apply";
import type { BookmarkSchema } from "@linkrove/schema/schema";
import type { SchemaWrite } from "@linkrove/schema/writes";

import type { AppEvolu } from "./store";

/** Max writes per apply pass — keeps bulk transactions bounded. */
export const COMMIT_CHUNK_SIZE = 200;

export const applyLibraryWrites = (
  evolu: AppEvolu,
  writes: readonly SchemaWrite[]
): void => {
  applyWrites(evolu as Evolu<BookmarkSchema>, writes);
};

export const applyChunkedLibraryWrites = (
  evolu: AppEvolu,
  writes: readonly SchemaWrite[],
  chunkSize = COMMIT_CHUNK_SIZE
): number => {
  let applied = 0;
  for (let offset = 0; offset < writes.length; offset += chunkSize) {
    const slice = writes.slice(offset, offset + chunkSize);
    applyLibraryWrites(evolu, slice);
    applied += slice.length;
  }
  return applied;
};
