// UI-facing row shapes over the Evolu tables. Read-only contracts the
// renderer consumes via loadQuery/subscribe.

import type { DateIso, SqliteBoolean } from "@evolu/common";

import type { MappingId, NodeId, SourceId, TagId, UiPrefId } from "./ids.ts";
import type { NodeAspectValue, NodeSizeValue } from "./schema.ts";

export interface BookmarkRow {
  readonly aspect: NodeAspectValue | null;
  readonly cardSize: NodeSizeValue | null;
  readonly coverHeight: number | null;
  readonly coverWidth: number | null;
  readonly createdAt: DateIso;
  readonly deletedAt: DateIso | null;
  readonly description: string | null;
  readonly favoritedAt: DateIso | null;
  readonly id: NodeId;
  readonly lastSeenAt: DateIso | null;
  readonly parentId: NodeId | null;
  readonly tagNames?: string | null;
  readonly title: string;
  readonly url: string;
  readonly urlNormalized: string | null;
}

export interface CollectionRow {
  readonly createdAt: DateIso;
  readonly deletedAt: DateIso | null;
  readonly id: NodeId;
  readonly name: string;
  readonly parentId: NodeId | null;
}

export interface MappingRow {
  readonly id: MappingId;
  readonly key: string;
  readonly lastPushedAt: DateIso | null;
  readonly lastPushedHash: string | null;
  readonly lastSeenAt: DateIso | null;
  readonly nodeId: NodeId;
  readonly removedAt: DateIso | null;
}

export interface PrefRow {
  readonly gridDensity: string | null;
  readonly id: UiPrefId;
  readonly showTrashed: SqliteBoolean;
  readonly sortMode: string;
  readonly theme: string;
  readonly viewMode: string;
}

export interface SourceStatusRow {
  readonly enabled: SqliteBoolean;
  readonly error: string | null;
  readonly id: SourceId;
  readonly lastIngestAt: DateIso | null;
  readonly path: string | null;
  readonly sourceKey: string;
  readonly status: string | null;
}

export interface TagRow {
  readonly createdAt: DateIso;
  readonly deletedAt: DateIso | null;
  readonly id: TagId;
  readonly name: string;
}

export interface TagWithCountRow {
  readonly count: number;
  readonly name: string;
  readonly tagId: TagId;
}

export interface LibraryCountsRow {
  readonly favorited: number;
  readonly live: number;
  readonly trashed: number;
}
