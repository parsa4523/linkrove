// Adapter from write builders to Evolu mutations: upsert writes become
// evolu.upsert (insert-or-update with per-column HLC stamps), update writes
// become evolu.update (missing row = no-op, like a SQL UPDATE matching
// nothing). Mutations are queued fire-and-forget; callers who must observe
// the stored state poll loadQuery (see the tests).

import type { Evolu } from "@evolu/common";

import type { BookmarkSchema } from "./schema.ts";
import type { SchemaWrite } from "./writes.ts";

export const applyWrites = (
  evolu: Evolu<BookmarkSchema>,
  writes: readonly SchemaWrite[]
): void => {
  for (const write of writes) {
    switch (write.table) {
      case "_browserSource":
      case "_uiPref":
      case "bookmarkTag": {
        evolu.upsert(write.table, { id: write.id, ...write.values });
        break;
      }
      case "bookmark":
      case "collection":
      case "mapping":
      case "tag": {
        if (write.kind === "upsert") {
          evolu.upsert(write.table, { id: write.id, ...write.values });
        } else {
          evolu.update(write.table, { id: write.id, ...write.values });
        }
        break;
      }
      default: {
        break;
      }
    }
  }
};
