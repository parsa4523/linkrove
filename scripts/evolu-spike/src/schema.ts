// Shared Evolu schema for the spike clients. One synced `bookmark` table:
// per-column HLC serializes per-column LWW via system columns.
import { NonEmptyTrimmedString1000, id } from "@evolu/common";

export const BookmarkId = id("Bookmark");
export const bookmarkSchema = {
  bookmark: {
    id: BookmarkId,
    title: NonEmptyTrimmedString1000,
    url: NonEmptyTrimmedString1000,
  },
};
