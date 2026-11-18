// Materializers: pure, deterministic, upsert-by-id so replay/re-emission is idempotent.
// ctx.query is synchronous in LiveStore 0.5.
import { State } from "@livestore/livestore";

import { normalizeUrl } from "../url.ts";
import { events } from "./events.ts";
import {
  bookmark_tags,
  browser_node_map,
  browser_sources,
  nodes,
  peers,
  tags,
} from "./tables.ts";

export const materializers = State.SQLite.materializers(events, {
  "v1.browserSourceUpserted": (args) =>
    browser_sources
      .insert({
        enabled: args.enabled,
        error: args.error,
        id: args.sourceId,
        lastIngestAt: args.lastIngestAt,
        path: args.path,
        status: args.status,
      })
      .onConflict("id", "replace"),

  "v1.mappingPushed": (args) =>
    browser_node_map
      .update({
        lastPushedAt: args.lastPushedAt,
        lastPushedHash: args.lastPushedHash,
      })
      .where({ id: args.mappingId }),

  "v1.mappingUpserted": (args) => [
    nodes.update({ lastSeenAt: args.lastSeenAt }).where({ id: args.nodeId }),
    browser_node_map
      .insert({
        id: args.mappingId,
        lastPushedAt: args.lastPushedAt,
        lastPushedHash: args.lastPushedHash,
        lastSeenAt: args.lastSeenAt,
        nodeId: args.nodeId,
        removedAt: args.removedAt,
      })
      .onConflict("id", "replace"),
  ],

  "v1.nodeAspectSet": (args) =>
    nodes.update({ aspect: args.aspect }).where({ id: args.nodeId }),

  "v1.nodeFavoriteSet": (args) =>
    nodes
      .update({ favoritedAt: args.favorited ? args.happenedAt : null })
      .where({ id: args.nodeId }),

  "v1.nodeMoved": (args) =>
    nodes
      .update({
        deletedAt: null,
        orderKey: args.orderKey,
        parentId: args.parentId,
        updatedAt: args.happenedAt,
      })
      .where({ id: args.nodeId }),

  "v1.nodeRenamed": (args) =>
    nodes
      .update({
        title: args.title,
        updatedAt: args.happenedAt,
        url: args.url,
        urlNormalized: args.url === null ? null : normalizeUrl(args.url),
      })
      .where({ id: args.nodeId }),

  "v1.nodeRestored": (args) =>
    nodes
      .update({ deletedAt: null, updatedAt: args.happenedAt })
      .where({ id: args.nodeId }),

  "v1.nodeTagged": (args) =>
    bookmark_tags
      .insert({
        id: args.bookmarkTagsId,
        nodeId: args.nodeId,
        removedAt: null,
        tagId: args.tagId,
      })
      .onConflict("id", "replace"),

  "v1.nodeTrashed": (args) =>
    nodes
      .update({ deletedAt: args.happenedAt, updatedAt: args.happenedAt })
      .where({ id: args.nodeId }),

  "v1.nodeUntagged": (args) =>
    bookmark_tags
      .update({ removedAt: args.happenedAt })
      .where({ id: args.bookmarkTagsId }),

  "v1.nodeUpserted": (args, ctx) => {
    const urlNormalized = args.url === null ? null : normalizeUrl(args.url);
    const existing = ctx.query(nodes.where({ id: args.nodeId }).first());
    const fields = {
      deletedAt: null as Date | null,
      externalId: args.externalId,
      kind: args.kind,
      lastSeenAt: args.happenedAt,
      orderKey: args.orderKey,
      originClientId: args.originClientId,
      parentId: args.parentId,
      sourceBrowser: args.sourceBrowser,
      sourceProfile: args.sourceProfile,
      title: args.title,
      updatedAt: args.happenedAt,
      url: args.url,
      urlNormalized,
    };
    if (existing === undefined) {
      return nodes.insert({
        id: args.nodeId,
        ...fields,
        createdAt: args.happenedAt,
      });
    }
    return nodes.update({ ...fields }).where({ id: args.nodeId });
  },

  "v1.peerUpserted": (args) =>
    peers
      .insert({
        id: args.peerId,
        lastSeenAt: args.happenedAt,
        name: args.name,
        originClientId: args.originClientId,
        platform: args.platform,
      })
      .onConflict("id", "replace"),

  "v1.tagCreated": (args) =>
    tags
      .insert({
        createdAt: args.happenedAt,
        deletedAt: null,
        id: args.tagId,
        name: args.name,
      })
      .onConflict("id", "replace"),

  "v1.tagRenamed": (args) =>
    tags.update({ name: args.name }).where({ id: args.tagId }),

  "v1.tagTrashed": (args) =>
    tags.update({ deletedAt: args.happenedAt }).where({ id: args.tagId }),
});
