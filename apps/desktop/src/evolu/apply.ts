// Thin adapter over the schema's applyWrites: the React binding hands out an
// AppOwnerEvolu (Evolu minus asyncDispose, the binding's non-disposal view),
// so the one structural upcast to Evolu lives here.
import { applyWrites } from "@bookmark/schema/apply";
import type { BookmarkSchema } from "@bookmark/schema/schema";
import type { SchemaWrite } from "@bookmark/schema/writes";
import type { Evolu } from "@evolu/common";

import type { AppEvolu } from "./store";

export const applyLibraryWrites = (
  evolu: AppEvolu,
  writes: readonly SchemaWrite[]
): void => {
  applyWrites(evolu as Evolu<BookmarkSchema>, writes);
};
