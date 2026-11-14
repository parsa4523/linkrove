// Ingest pipeline: turns browser snapshots / extension sensor batches into
// LiveStore commits via treeDiff, in chunks. Also acks sensor batches.
import { SUPPRESSION_TTL_MS } from "@bookmark/extension-protocol";
import type { SensorOp } from "@bookmark/extension-protocol";
import { treeDiff } from "@bookmark/ingest/diff";
import type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  ParsedNode,
} from "@bookmark/ingest/diff";
import { events } from "@bookmark/schema/livestore/events";
import type { schema } from "@bookmark/schema/livestore/schema";
import {
  bookmarks as bookmarkQueries,
  mappings as mappingQueries,
  sources as sourceQueries,
} from "@bookmark/schema/queries";
import type { LiveStoreEvent } from "@livestore/livestore";

import type { AppStore } from "../livestore/store";
import type { SensorBatchMessage, SourceSnapshot } from "./bridge";
import { bookmarkBridge } from "./bridge";
import { echoEntries } from "./echo-ledger";

/** Max events per store.commit — keep transactions bounded. */
export const COMMIT_CHUNK_SIZE = 200;

/** Profile placeholder for extension sensor batches (no profile is carried).
 * Also the push-target gate: only extension sources receive actuator pushes. */
export const SENSOR_PROFILE = "extension";

/** treeDiff emits decoded, ready-to-commit events for our schema. */
type ParsedCommits = LiveStoreEvent.Input.Decoded[];

export interface DiffOutcome {
  commitCount: number;
  suppressedCount: number;
}

const isNodeKind = (value: string): value is CanonicalNode["kind"] =>
  value === "bookmark" || value === "collection" || value === "separator";

const toCanonical = (row: {
  deletedAt: Date | null;
  id: string;
  kind: string;
  orderKey: string;
  parentId: string | null;
  title: string;
  url: string | null;
}): CanonicalNode => ({
  deletedAt: row.deletedAt,
  id: row.id,
  kind: isNodeKind(row.kind) ? row.kind : "bookmark",
  orderKey: row.orderKey,
  parentId: row.parentId,
  title: row.title,
  url: row.url,
});

/**
 * Ledger for one source: fresh lastPushed hashes from mapping rows (durable,
 * committed after OpAck) plus the in-memory echo ledger (sent, not yet acked).
 */
const ledgerForSource = (
  browser: string,
  profile: string,
  mappingRows: readonly MappingRow[],
  now: Date
): LedgerEntry[] => {
  const prefix = `${browser}:${profile}:`;
  const result: LedgerEntry[] = [];
  for (const row of mappingRows) {
    if (!row.id.startsWith(prefix)) {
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

const commitChunked = (store: AppStore, commits: ParsedCommits): number => {
  let commitCount = 0;
  for (let offset = 0; offset < commits.length; offset += COMMIT_CHUNK_SIZE) {
    const chunk = commits.slice(offset, offset + COMMIT_CHUNK_SIZE);
    // treeDiff emits decoded v1.* events of this schema; the generic Decoded
    // union just needs narrowing back to the schema's event input type.
    const typedChunk =
      chunk as unknown as readonly LiveStoreEvent.Input.ForSchema<
        typeof schema
      >[];
    store.commit(() => [...typedChunk]);
    commitCount += chunk.length;
  }
  return commitCount;
};

/** Diffs parsed nodes against canonical store state and commits the events. */
const applyDiff = (
  store: AppStore,
  browser: string,
  profile: string,
  parsed: ParsedNode[],
  options: { delta?: boolean; removedIds?: ReadonlySet<string> } = {}
): DiffOutcome => {
  const now = new Date();
  const canonicalRows = store.query(bookmarkQueries.tree()).map(toCanonical);
  const mappingRows: readonly MappingRow[] = store.query(mappingQueries.all());
  const prefix = `${browser}:${profile}:`;
  const sourceMappings = mappingRows.filter((row) => row.id.startsWith(prefix));
  const result = treeDiff({
    browser,
    canonical: canonicalRows,
    ...(options.delta === true ? { delta: true } : {}),
    ledger: ledgerForSource(browser, profile, mappingRows, now),
    mappings: [...sourceMappings],
    now,
    parsed,
    profile,
  });
  const commits = [...result.commits];
  if (options.removedIds !== undefined) {
    // Delta batches carry explicit removals: trash exactly those mapped
    // nodes. Absence-based trashing is skipped (treeDiff delta mode), so
    // unrelated live bookmarks survive a removed-only sensor batch.
    const canonicalById = new Map(canonicalRows.map((row) => [row.id, row]));
    for (const externalId of options.removedIds) {
      const mapping = sourceMappings.find(
        (row) => row.id === `${prefix}${externalId}`
      );
      if (mapping === undefined || mapping.removedAt !== null) {
        continue;
      }
      const node = canonicalById.get(mapping.nodeId);
      if (node === undefined || node.deletedAt !== null) {
        continue;
      }
      commits.push(
        events.nodeTrashed({ happenedAt: now, nodeId: mapping.nodeId })
      );
    }
  }
  return {
    commitCount: commitChunked(store, commits),
    suppressedCount: result.suppressedCount,
  };
};

/** Full snapshot of one browser source: diff against canonical and commit. */
export const handleSourceSnapshot = (
  store: AppStore,
  snapshot: SourceSnapshot
): DiffOutcome =>
  applyDiff(store, snapshot.browser, snapshot.profile, snapshot.nodes);

/**
 * Registers the paired extension as a browser source on its first sensor
 * batch. `pushToBrowsers` iterates browser_sources rows to find actuator
 * targets, so an unregistered source means app->browser pushes silently
 * no-op. The event materializes as an upsert-with-replace, so this must
 * only fire while the row is absent — re-emitting would reset `enabled`.
 */
const ensureBrowserSource = (store: AppStore, sourceId: string): void => {
  const existing = store.query(sourceQueries.byId(sourceId));
  if (existing.length > 0) {
    return;
  }
  store.commit(
    events.browserSourceUpserted({
      enabled: true,
      error: null,
      lastIngestAt: new Date(),
      path: "",
      sourceId,
      status: "ok",
    })
  );
};

/**
 * Incremental sensor batch from a paired extension: collapse ops into a
 * parsed state, diff against canonical, commit, then ack the batch.
 */
export const handleSensorBatch = (
  store: AppStore,
  batch: SensorBatchMessage
): DiffOutcome => {
  ensureBrowserSource(store, `${batch.browserClientId}:${SENSOR_PROFILE}`);
  const { nodes, removedIds } = parsedFromOps(batch.ops);
  const outcome = applyDiff(
    store,
    batch.browserClientId,
    SENSOR_PROFILE,
    nodes,
    { delta: true, removedIds }
  );
  const ack = async (): Promise<void> => {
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
  void ack();
  return outcome;
};
