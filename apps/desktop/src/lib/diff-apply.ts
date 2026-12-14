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
import { browserSourceUpsert, nowIso } from "@bookmark/schema/writes";
import { sqliteFalse } from "@evolu/common";

import { applyChunkedLibraryWrites, applyLibraryWrites } from "../evolu/apply";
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

export { COMMIT_CHUNK_SIZE } from "../evolu/apply";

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

  const appliedCount = applyChunkedLibraryWrites(evolu, result.changes);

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
