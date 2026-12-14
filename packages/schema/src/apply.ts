// Adapter from write builders to Evolu mutations: upsert writes become
// evolu.upsert (insert-or-update with per-column HLC stamps), update writes
// become evolu.update (missing row = no-op, like a SQL UPDATE matching
// nothing). Mutations are queued fire-and-forget; callers who must observe
// the stored state poll loadQuery (see the tests).

import type { Evolu } from "@evolu/common";

import type { BookmarkSchema } from "./schema.ts";
import type { SchemaWrite } from "./writes.ts";

const formatMutationError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

const assertMutationResult = (
  table: string,
  id: string,
  result: unknown
): void => {
  if (
    typeof result === "object" &&
    result !== null &&
    "ok" in result &&
    result.ok === false
  ) {
    const details =
      "error" in result ? formatMutationError(result.error) : "unknown error";
    throw new Error(`Evolu mutation failed for ${table} (${id}): ${details}`);
  }
};

export const applyWrites = (
  evolu: Evolu<BookmarkSchema>,
  writes: readonly SchemaWrite[]
): void => {
  for (const write of writes) {
    switch (write.table) {
      case "_uiPref":
      case "bookmarkTag": {
        const result: unknown = evolu.upsert(write.table, {
          id: write.id,
          ...write.values,
        });
        assertMutationResult(write.table, write.id, result);
        break;
      }
      case "_browserSource":
      case "bookmark":
      case "collection":
      case "mapping":
      case "tag": {
        const result: unknown =
          write.kind === "upsert"
            ? evolu.upsert(write.table, { id: write.id, ...write.values })
            : evolu.update(write.table, { id: write.id, ...write.values });
        assertMutationResult(write.table, write.id, result);
        break;
      }
      default: {
        const exhaustive: never = write;
        throw new Error(`Unsupported schema write: ${String(exhaustive)}`);
      }
    }
  }
};
