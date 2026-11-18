// LiveStore events (v1 cohort). Timestamps as DateFromString (wire = ISO string, decoded = Date).
// Every write is an upsert so accidental re-emission is harmless.
import { Events, Schema } from "@livestore/livestore";

import { NodeAspect, NodeKind } from "./tables.ts";

const DateArg = Schema.DateFromString;
const optionalText = Schema.NullOr(Schema.String);

const provenance = {
  externalId: optionalText,
  originClientId: optionalText,
  sourceBrowser: optionalText,
  sourceProfile: optionalText,
};

export const events = {
  browserSourceUpserted: Events.clientOnly({
    name: "v1.browserSourceUpserted",
    schema: Schema.Struct({
      enabled: Schema.Boolean,
      error: optionalText,
      lastIngestAt: Schema.NullOr(DateArg),
      path: Schema.String,
      sourceId: Schema.String,
      status: Schema.String,
    }),
  }),
  mappingPushed: Events.synced({
    name: "v1.mappingPushed",
    schema: Schema.Struct({
      lastPushedAt: DateArg,
      lastPushedHash: optionalText,
      mappingId: Schema.String,
    }),
  }),
  mappingUpserted: Events.synced({
    name: "v1.mappingUpserted",
    schema: Schema.Struct({
      lastPushedAt: Schema.NullOr(DateArg),
      lastPushedHash: optionalText,
      lastSeenAt: DateArg,
      mappingId: Schema.String,
      nodeId: Schema.String,
      removedAt: Schema.NullOr(DateArg),
    }),
  }),
  nodeAspectSet: Events.synced({
    name: "v1.nodeAspectSet",
    schema: Schema.Struct({
      aspect: NodeAspect,
      happenedAt: DateArg,
      nodeId: Schema.String,
    }),
  }),
  nodeFavoriteSet: Events.synced({
    name: "v1.nodeFavoriteSet",
    schema: Schema.Struct({
      favorited: Schema.Boolean,
      happenedAt: DateArg,
      nodeId: Schema.String,
    }),
  }),
  nodeMoved: Events.synced({
    name: "v1.nodeMoved",
    schema: Schema.Struct({
      happenedAt: DateArg,
      nodeId: Schema.String,
      orderKey: Schema.String,
      parentId: optionalText,
    }),
  }),
  // Narrow edit event (title/url only): unlike nodeUpserted (full-row
  // replace) it cannot clobber orderKey/parentId/provenance. Bookmarks always
  // send the current url; collections send url: null.
  nodeRenamed: Events.synced({
    name: "v1.nodeRenamed",
    schema: Schema.Struct({
      happenedAt: DateArg,
      nodeId: Schema.String,
      title: Schema.String,
      url: optionalText,
    }),
  }),
  nodeRestored: Events.synced({
    name: "v1.nodeRestored",
    schema: Schema.Struct({ happenedAt: DateArg, nodeId: Schema.String }),
  }),
  nodeTagged: Events.synced({
    name: "v1.nodeTagged",
    schema: Schema.Struct({
      bookmarkTagsId: Schema.String,
      happenedAt: DateArg,
      nodeId: Schema.String,
      tagId: Schema.String,
    }),
  }),
  nodeTrashed: Events.synced({
    name: "v1.nodeTrashed",
    schema: Schema.Struct({ happenedAt: DateArg, nodeId: Schema.String }),
  }),
  nodeUntagged: Events.synced({
    name: "v1.nodeUntagged",
    schema: Schema.Struct({
      bookmarkTagsId: Schema.String,
      happenedAt: DateArg,
    }),
  }),
  nodeUpserted: Events.synced({
    name: "v1.nodeUpserted",
    schema: Schema.Struct({
      happenedAt: DateArg,
      kind: NodeKind,
      nodeId: Schema.String,
      orderKey: Schema.String,
      parentId: optionalText,
      title: Schema.String,
      url: optionalText,
      ...provenance,
    }),
  }),
  peerUpserted: Events.synced({
    name: "v1.peerUpserted",
    schema: Schema.Struct({
      happenedAt: DateArg,
      name: Schema.String,
      originClientId: optionalText,
      peerId: Schema.String,
      platform: Schema.String,
    }),
  }),
  tagCreated: Events.synced({
    name: "v1.tagCreated",
    schema: Schema.Struct({
      happenedAt: DateArg,
      name: Schema.String,
      tagId: Schema.String,
    }),
  }),
  tagRenamed: Events.synced({
    name: "v1.tagRenamed",
    schema: Schema.Struct({
      happenedAt: DateArg,
      name: Schema.String,
      tagId: Schema.String,
    }),
  }),
  tagTrashed: Events.synced({
    name: "v1.tagTrashed",
    schema: Schema.Struct({ happenedAt: DateArg, tagId: Schema.String }),
  }),
};
