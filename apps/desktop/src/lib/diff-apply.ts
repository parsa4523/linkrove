// Ingest pipeline: serializes extension SensorBatches, checks whether the
// source browser is enabled or paused, runs add-only treeDiff (with URL
// deduplication + on-demand ancestor collections), applies chunked writes to
// Evolu, and sends SensorBatchAck back to the extension.
import { treeDiff } from "@bookmark/ingest/diff";
import type { ParsedNode } from "@bookmark/ingest/diff";
import { makeSourceKey, mintSourceId } from "@bookmark/schema/ids";
import {
  bookmarks as bookmarkQueries,
  mappings as mappingQueries,
  sources as sourceQueries,
} from "@bookmark/schema/queries";
import type { SchemaWrite } from "@bookmark/schema/writes";
import { browserSourceUpsert, nowIso } from "@bookmark/schema/writes";
import { sqliteFalse } from "@evolu/common";

import { applyLibraryWrites } from "../evolu/apply";
import { collectionsAllIncludingTrashed } from "../evolu/queries";
import type { AppEvolu } from "../evolu/store";
import type { SensorBatchMessage } from "./bridge";
import { bookmarkBridge } from "./bridge";
import { canonicalOf, ingestMappingsOf } from "./library";

export interface DiffOutcome {
  appliedCount: number;
  paused: boolean;
  skippedCount: number;
}

/** Max writes per apply pass — keep transactions bounded under Evolu's cap. */
export const COMMIT_CHUNK_SIZE = 200;

const applyChunked = (
  evolu: AppEvolu,
  changes: readonly SchemaWrite[]
): number => {
  let applied = 0;
  for (let offset = 0; offset < changes.length; offset += COMMIT_CHUNK_SIZE) {
    const slice = changes.slice(offset, offset + COMMIT_CHUNK_SIZE);
    applyLibraryWrites(evolu, slice);
    applied += slice.length;
  }
  return applied;
};

const parsedFromBatch = (batch: SensorBatchMessage): ParsedNode[] =>
  batch.ops.map((op) => ({
    externalId: op.externalId,
    index: op.index,
    kind: op.url === null ? "collection" : "bookmark",
    parentExternalId: op.parentExternalId,
    title: op.title,
    url: op.url,
  }));

// Serialize batch handling so consecutive chunks or live events never race
// against uncommitted writes in Evolu.
let batchQueue: Promise<void> = Promise.resolve();

const applySensorBatch = async (
  evolu: AppEvolu,
  batch: SensorBatchMessage
): Promise<DiffOutcome> => {
  const sourceKey = makeSourceKey(batch.browser, batch.browserClientId);
  const sourceId = mintSourceId(sourceKey);
  const [currentSource] = await evolu.loadQuery(sourceQueries.byId(sourceId));

  if (currentSource !== undefined && currentSource.enabled === 0) {
    return {
      appliedCount: 0,
      paused: true,
      skippedCount: batch.ops.length,
    };
  }

  const parsed = parsedFromBatch(batch);
  const [bookmarkRows, collectionRows, mappingRows] = await Promise.all([
    evolu.loadQuery(bookmarkQueries.allIncludingTrashed()),
    evolu.loadQuery(collectionsAllIncludingTrashed()),
    evolu.loadQuery(mappingQueries.all()),
  ]);

  const prefix = `${sourceKey}:`;
  const sourceMappings = ingestMappingsOf(mappingRows).filter((row) =>
    row.key.startsWith(prefix)
  );
  const result = treeDiff({
    browser: batch.browser,
    canonical: canonicalOf(bookmarkRows, collectionRows),
    mappings: sourceMappings,
    now: new Date(),
    parsed,
    profile: batch.browserClientId,
  });

  const appliedCount = applyChunked(evolu, result.changes);

  applyLibraryWrites(evolu, [
    browserSourceUpsert(sourceId, {
      enabled: true,
      error: null,
      isDeleted: sqliteFalse,
      lastIngestAt: nowIso(),
      path: batch.browserClientId,
      sourceKey,
      status: "ok",
    }),
  ]);

  return {
    appliedCount,
    paused: false,
    skippedCount: result.skippedCount,
  };
};

/**
 * Queues an incoming extension SensorBatch, runs add-only diff against Evolu,
 * and replies with SensorBatchAck.
 */
export const handleSensorBatch = (
  evolu: AppEvolu,
  batch: SensorBatchMessage
): Promise<DiffOutcome> => {
  const previous = batchQueue;
  const run = async (): Promise<DiffOutcome> => {
    await previous;
    let outcome: DiffOutcome = {
      appliedCount: 0,
      paused: false,
      skippedCount: 0,
    };
    let ok = true;
    try {
      outcome = await applySensorBatch(evolu, batch);
    } catch (error) {
      ok = false;
      console.error("[bookmark-sync] sensor batch apply failed:", error);
    }
    try {
      await bookmarkBridge().sendSensorBatchAck({
        _tag: "sensorBatchAck",
        batchId: batch.batchId,
        browserClientId: batch.browserClientId,
        ok,
        paused: outcome.paused,
        skippedCount: outcome.skippedCount,
        v: 1,
      });
    } catch (error) {
      console.error("[bookmark-sync] sensor batch ack send failed:", error);
    }
    return outcome;
  };
  const task = run();
  batchQueue = (async () => {
    try {
      await task;
    } catch {
      // Queue chain keeps running after a batch error.
    }
  })();
  return task;
};
