// The desktop's own query set. `collectionsAllIncludingTrashed` moved to the
// schema package's named set (collections.allIncludingTrashed); this module
// re-exports it for the existing import sites and holds any future
// desktop-only queries.
import { collections } from "@linkrove/schema/queries";

export const collectionsAllIncludingTrashed = collections.allIncludingTrashed;
