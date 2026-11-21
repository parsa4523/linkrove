// Ingest pipeline: turns browser snapshots / extension sensor batches into
// Evolu writes via treeDiff, in chunks. Also acks sensor batches. The IPC
// contract is unchanged; only the write path moved from store.commit to
// applyWrites over the schema's write builders.
import { SUPPRESSION_TTL_MS } from "@bookmark/extension-protocol";
import type { SensorOp } from "@bookmark/extension-protocol";
import { treeDiff } from "@bookmark/ingest/diff";
import type { LedgerEntry, ParsedNode } from "@bookmark/ingest/diff";
import { mintSourceId } from "@bookmark/schema/ids";
import {
  bookmarks as bookmarkQueries,
  mappings as mappingQueries,
  sources as sourceQueries,
} from "@bookmark/schema/queries";
import type { SchemaWrite } from "@bookmark/schema/writes";
import {
  browserSourceUpsert,
  bookmarkPatch,
  collectionPatch,
  nowIso,
} from "@bookmark/schema/writes";

import { applyLibraryWrites } from "../evolu/apply";
import { collectionsAllIncludingTrashed } from "../evolu/queries";
import type { AppEvolu } from "../evolu/store";
import type { SensorBatchMessage, SourceSnapshot } from "./bridge";
import { bookmarkBridge } from "./bridge";
import { echoEntries } from "./echo-ledger";
import { canonicalOf, ingestMappingsOf } from "./library";

export interface DiffOutcome {
  appliedCount: number;
  suppressedCount: number;
}

/** Max writes per apply pass — keep transactions bounded. */
export const COMMIT_CHUNK_SIZE = 200;

/** Profile placeholder for extension sensor batches (no profile is carried).
 * Also the push-target gate: only extension sources receive actuator pushes. */
export const SENSOR_PROFILE = "extension";

/**
 * Ledger for one source: fresh lastPushed hashes from mapping rows (durable,
 * committed after OpAck) plus the in-memory echo ledger (sent, not yet acked).
 * Mappings scope by the literal `key` (the hashed id carries no source).
 */
const ledgerForSource = async (
  evolu: AppEvolu,
  browser: string,
  profile: string,
  now: Date
): Promise<LedgerEntry[]> => {
  const rows = await evolu.loadQuery(mappingQueries.all());
  const mappings = ingestMappingsOf(rows);
  const prefix = `${browser}:${profile}:`;
  const result: LedgerEntry[] = [];
  for (const row of mappings) {
    if (!row.key.startsWith(prefix)) {
      continue;
    }
    const { lastPushedAt, lastPushedHash } = row;
    if (lastPushedAt === null || lastPushedHash === null) {
      continue;
    }
    if (now.getTime() - lastPushedAt.getTime() >= SUPPRESSION_TTL_MS) {
      continue;
    }
    result.push({
      browser,
      hash: lastPushedHash,
      profile,
      pushedAt: lastPushedAt,
    });
  }
  for (const entry of echoEntries(browser, profile, now)) {
    result.push({
      browser: entry.browser,
      hash: entry.hash,
      profile: entry.profile,
      pushedAt: entry.pushedAt,
    });
  }
  return result;
};

/** Collapses an incremental op stream into the changed nodes + removals. */
const parsedFromOps = (
  ops: readonly SensorOp[]
): { nodes: ParsedNode[]; removedIds: ReadonlySet<string> } => {
  interface Latest {
    index: number;
    parentExternalId: string | null;
    // `updated` ops carry no parent field; with no earlier created/moved op
    // in the batch the parent is unknown (canonical parent unchanged).
    parentUnspecified: boolean;
    title: string;
    url: string | null;
  }
  const latest = new Map<string, Latest>();
  const removed = new Set<string>();
  for (const op of ops) {
    const previous = latest.get(op.externalId);
    switch (op._tag) {
      case "created": {
        latest.set(op.externalId, {
          index: op.index,
          parentExternalId: op.parentExternalId,
          parentUnspecified: false,
          title: op.title,
          url: op.url,
        });
        removed.delete(op.externalId);
        break;
      }
      case "updated": {
        latest.set(op.externalId, {
          index: previous?.index ?? 0,
          ...(previous === undefined
            ? { parentExternalId: null, parentUnspecified: true }
            : {
                parentExternalId: previous.parentExternalId,
                parentUnspecified: previous.parentUnspecified,
              }),
          title: op.title,
          url: op.url,
        });
        removed.delete(op.externalId);
        break;
      }
      case "moved": {
        if (previous !== undefined) {
          latest.set(op.externalId, {
            ...previous,
            index: op.index,
            parentExternalId: op.parentExternalId,
            parentUnspecified: false,
          });
        }
        break;
      }
      case "removed": {
        removed.add(op.externalId);
        break;
      }
      default: {
        break;
      }
    }
  }
  const parsed: ParsedNode[] = [];
  for (const [externalId, node] of latest) {
    if (removed.has(externalId)) {
      continue;
    }
    parsed.push({
      externalId,
      index: node.index,
      kind: node.url === null ? "collection" : "bookmark",
      parentExternalId: node.parentExternalId,
      ...(node.parentUnspecified ? { parentUnspecified: true } : {}),
      title: node.title,
      url: node.url,
    });
  }
  return { nodes: parsed, removedIds: removed };
};

/** Applies writes chunked; treeDiff emits schema write builders. */
const applyChunked = (
  evolu: AppEvolu,
  changes: readonly SchemaWrite[]
): number => {
  let applied = 0;
  for (let offset = 0; offset < changes.length; offset += COMMIT_CHUNK_SIZE) {
    applyLibraryWrites(
      evolu,
      changes.slice(offset, offset + COMMIT_CHUNK_SIZE)
    );
    applied += COMMIT_CHUNK_SIZE;
  }
  return applied;
};

/**
 * Diffs parsed nodes against canonical store state and applies the writes.
 * Canonical = live+trashed bookmarks and collections merged by node id.
 */
const applyDiff = async (
  evolu: AppEvolu,
  browser: string,
  profile: string,
  parsed: ParsedNode[],
  options: { delta?: boolean; removedIds?: ReadonlySet<string> } = {}
): Promise<DiffOutcome> => {
  const now = new Date();
  const [bookmarkRows, collectionRows, mappingRows] = await Promise.all([
    evolu.loadQuery(bookmarkQueries.allIncludingTrashed()),
    evolu.loadQuery(collectionsAllIncludingTrashed()),
    evolu.loadQuery(mappingQueries.all()),
  ]);
  const canonical = canonicalOf(bookmarkRows, collectionRows);
  const mappings = ingestMappingsOf(mappingRows);
  const prefix = `${browser}:${profile}:`;
  const sourceMappings = mappings.filter((row) => row.key.startsWith(prefix));
  const result = treeDiff({
    browser,
    canonical,
    ...(options.delta === true ? { delta: true } : {}),
    ledger: await ledgerForSource(evolu, browser, profile, now),
    mappings: sourceMappings,
    now,
    parsed,
    profile,
  });
  const changes = [...result.changes];
  if (options.removedIds !== undefined) {
    const canonicalById = new Map(canonical.map((row) => [row.id, row]));
    for (const externalId of options.removedIds) {
      const mapping = sourceMappings.find(
        (row) => row.key === `${prefix}${externalId}`
      );
      if (mapping === undefined || mapping.removedAt !== null) {
        continue;
      }
      const node = canonicalById.get(mapping.nodeId);
      if (node === undefined || node.deletedAt !== null) {
        continue;
      }
      changes.push(
        node.kind === "collection"
          ? collectionPatch(mapping.nodeId, { deletedAt: nowIso() })
          : bookmarkPatch(mapping.nodeId, { deletedAt: nowIso() })
      );
    }
  }
  return {
    appliedCount: applyChunked(evolu, changes),
    suppressedCount: result.suppressedCount,
  };
};

/**
 * Registers the paired extension as a browser source on its first sensor
 * batch. `pushToBrowsers` iterates browser source rows to find actuator
 * targets, so an unregistered source means app->browser pushes silently
 * no-op. Fires only while the row is absent.
 */
const ensureBrowserSource = async (
  evolu: AppEvolu,
  sourceKey: string
): Promise<void> => {
  const existing = await evolu.loadQuery(
    sourceQueries.byId(mintSourceId(sourceKey))
  );
  if (existing.length > 0) {
    return;
  }
  applyLibraryWrites(evolu, [
    browserSourceUpsert(mintSourceId(sourceKey), {
      enabled: true,
      error: null,
      lastIngestAt: nowIso(),
      path: "",
      sourceKey,
      status: "ok",
    }),
  ]);
};

/**
 * Full snapshot of one browser source: diff against canonical and apply.
 */
export const handleSourceSnapshot = (
  evolu: AppEvolu,
  snapshot: SourceSnapshot
): Promise<DiffOutcome> =>
  applyDiff(evolu, snapshot.browser, snapshot.profile, snapshot.nodes);

/**
 * Incremental sensor batch from a paired extension: collapse ops into a
 * parsed state, diff against canonical, apply, then ack the batch.
 */
export const handleSensorBatch = async (
  evolu: AppEvolu,
  batch: SensorBatchMessage
): Promise<DiffOutcome> => {
  await ensureBrowserSource(
    evolu,
    `${batch.browserClientId}:${SENSOR_PROFILE}`
  );
  const { nodes, removedIds } = parsedFromOps(batch.ops);
  const outcome = await applyDiff(
    evolu,
    batch.browserClientId,
    SENSOR_PROFILE,
    nodes,
    { delta: true, removedIds }
  );
  const send = async (): Promise<void> => {
    try {
      await bookmarkBridge().sendSensorBatchAck({
        _tag: "sensorBatchAck",
        batchId: batch.batchId,
        ok: true,
        suppressedCount: outcome.suppressedCount,
        v: 1,
      });
    } catch (error) {
      console.error("[bookmark-sync] sensor batch ack send failed:", error);
    }
  };
  void send();
  return outcome;
};
