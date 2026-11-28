// Real-applier validation: the same twice-idempotence property as
// index.test.ts, but applied through the REAL schema package applyWrites +
// Evolu node client instead of the in-memory mirror. If applyWrites
// semantics drift (patch-on-missing-row, upsert column handling), this file
// fails while the mirror-based tests stay green — that is the alarm.
// Runs under Electron-as-Node (native sqlite), like all sqlite-touching
// suites (see scripts/test-electron-abi.sh).
import { remoteStateHashKey } from "@bookmark/extension-protocol";
import { applyWrites } from "@bookmark/schema/apply";
import { makeMappingKey } from "@bookmark/schema/ids";
import { bookmarks, collections, mappings } from "@bookmark/schema/queries";
import {
  createTestClient,
  waitForRows,
} from "@bookmark/schema/test/node-client";
import type { TestClient } from "@bookmark/schema/test/node-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { CanonicalNode, ParsedNode } from "../types.ts";
import { treeDiff } from "./index.ts";

const BROWSER = "chrome";
const PROFILE = "Default";
const keyOf = (externalId: string): string =>
  makeMappingKey(BROWSER, PROFILE, externalId);

const parsedBookmark = (
  externalId: string,
  parentExternalId: string | null
): ParsedNode => ({
  externalId,
  index: 0,
  kind: "bookmark",
  parentExternalId,
  title: `Title ${externalId}`,
  url: `https://example.com/${externalId}`,
});

describe("treeDiff twice-idempotence through the real applier", () => {
  let client: TestClient;

  beforeAll(async () => {
    client = await createTestClient("ingest-real-apply");
  });

  afterAll(async () => {
    await client.dispose();
  });

  it("emits zero changes on the second run after a real apply pass", async () => {
    const parsed: ParsedNode[] = [
      parsedBookmark("b1", null),
      parsedBookmark("b2", null),
      {
        externalId: "f1",
        index: 0,
        kind: "collection",
        parentExternalId: null,
        title: "Folder one",
        url: null,
      },
      parsedBookmark("b3", "f1"),
    ];
    // Run one: fresh tree over an empty db.
    const runOne = treeDiff({
      browser: BROWSER,
      canonical: [],
      ledger: [],
      mappings: [],
      now: new Date(),
      parsed,
      profile: PROFILE,
    });
    expect(runOne.changes.length).toBeGreaterThan(0);
    applyWrites(client.evolu, runOne.changes);

    // Wait for the upserts to materialize (mutations are async to queries).
    await waitForRows(async () => {
      const mappingRows = await client.evolu.loadQuery(mappings.all());
      const bookmarkRows = await client.evolu.loadQuery(
        bookmarks.allIncludingTrashed()
      );
      const collectionRows = await client.evolu.loadQuery(
        collections.allIncludingTrashed()
      );
      return (
        mappingRows.length === 4 &&
        bookmarkRows.length === 3 &&
        collectionRows.length === 1
      );
    });

    // Rebuild the diff inputs from the REAL stored rows.
    const [mappingRows, bookmarkRows, collectionRows] = await Promise.all([
      client.evolu.loadQuery(mappings.all()),
      client.evolu.loadQuery(bookmarks.allIncludingTrashed()),
      client.evolu.loadQuery(collections.allIncludingTrashed()),
    ]);
    const canonical: CanonicalNode[] = [
      ...bookmarkRows
        .filter((row) => row.id !== null)
        .map((row) => ({
          deletedAt: row.deletedAt === null ? null : new Date(row.deletedAt),
          id: row.id,
          kind: "bookmark" as const,
          parentId: row.parentId,
          title: row.title ?? "",
          url: row.url ?? null,
        })),
      ...collectionRows
        .filter((row) => row.id !== null)
        .map((row) => ({
          deletedAt: row.deletedAt === null ? null : new Date(row.deletedAt),
          id: row.id,
          kind: "collection" as const,
          parentId: row.parentId,
          title: row.name ?? "",
          url: null,
        })),
    ];
    const now = new Date();
    const runTwo = treeDiff({
      browser: BROWSER,
      canonical,
      ledger: [],
      mappings: mappingRows.flatMap((row) =>
        row.id === null || row.nodeId === null
          ? []
          : [
              {
                id: row.id,
                key: row.key ?? "",
                lastPushedAt:
                  row.lastPushedAt === null ? null : new Date(row.lastPushedAt),
                lastPushedHash: row.lastPushedHash ?? null,
                lastSeenAt: now,
                nodeId: row.nodeId,
                removedAt:
                  row.removedAt === null ? null : new Date(row.removedAt),
              },
            ]
      ),
      now,
      parsed,
      profile: PROFILE,
    });
    expect(runTwo.changes).toEqual([]);
    expect(runTwo.suppressedCount).toBe(0);
  });

  it("keeps remoteStateHashKey digests within the Text200 column", async () => {
    // A real-world-long url must not overflow mapping.lastPushedHash (200).
    const longUrl = `https://example.com/p?${"q".repeat(400)}`;
    const parsed: ParsedNode[] = [
      {
        externalId: "long1",
        index: 0,
        kind: "bookmark",
        parentExternalId: null,
        title: "Long",
        url: longUrl,
      },
    ];
    const runOne = treeDiff({
      browser: BROWSER,
      canonical: [],
      ledger: [],
      mappings: [],
      now: new Date(),
      parsed,
      profile: PROFILE,
    });
    applyWrites(client.evolu, runOne.changes);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(mappings.all());
      return rows.some((row) => row.key === keyOf("long1"));
    });
    const rows = await client.evolu.loadQuery(mappings.all());
    const stored = rows.find((row) => row.key === keyOf("long1"));
    expect(stored?.lastPushedHash).toBe(
      remoteStateHashKey("Long", longUrl, null)
    );
    expect((stored?.lastPushedHash ?? "").length).toBeLessThanOrEqual(200);
  });
});
