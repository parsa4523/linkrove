import { bookmarkSchema } from "@bookmark/schema/schema";
// Queries the desktop app needs beyond the schema's named set, built with
// the schema's own createQueryBuilder over the same schema instance.
import { createQueryBuilder } from "@evolu/common";

const createQuery = createQueryBuilder(bookmarkSchema);

/** All collection rows incl. trashed (the schema's tree() is live-only);
 * drives the diff canonical set and subtree trash/restore walks. */
export const collectionsAllIncludingTrashed = () =>
  createQuery((db) =>
    db.selectFrom("collection").selectAll().orderBy("createdAt", "asc")
  );
