// Real-applier validation: applies treeDiff output through the REAL
// @bookmark/schema applyWrites + Evolu node client and confirms a second pass
// emits zero changes (twice-idempotence).
import { applyWrites } from "@bookmark/schema/apply";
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
const PROFILE = "client-1";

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

describe("treeDiff add-only twice-idempotence through the real applier", () => {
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
      {
        externalId: "empty",
        index: 1,
        kind: "collection",
        parentExternalId: null,
        title: "Empty folder",
        url: null,
      },
      parsedBookmark("b3", "f1"),
    ];

    const runOne = treeDiff({
      browser: BROWSER,
      canonical: [],
      mappings: [],
      now: new Date(),
      parsed,
      profile: PROFILE,
    });
    expect(runOne.changes.length).toBeGreaterThan(0);
    applyWrites(client.evolu, runOne.changes);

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
          isDeleted: row.isDeleted,
          kind: "bookmark" as const,
          parentId: row.parentId,
          title: row.title ?? "",
          url: row.url ?? null,
          urlNormalized: row.urlNormalized ?? null,
        })),
      ...collectionRows
        .filter((row) => row.id !== null)
        .map((row) => ({
          deletedAt: row.deletedAt === null ? null : new Date(row.deletedAt),
          id: row.id,
          isDeleted: row.isDeleted,
          kind: "collection" as const,
          parentId: row.parentId,
          title: row.name ?? "",
          url: null,
          urlNormalized: null,
        })),
    ];
    const now = new Date();
    const runTwo = treeDiff({
      browser: BROWSER,
      canonical,
      mappings: mappingRows.flatMap((row) =>
        row.id === null || row.nodeId === null
          ? []
          : [
              {
                id: row.id,
                key: row.key ?? "",
                lastSeenAt: now,
                nodeId: row.nodeId,
              },
            ]
      ),
      now,
      parsed,
      profile: PROFILE,
    });
    expect(runTwo.changes).toEqual([]);
    expect(runTwo.skippedCount).toBe(3);
  });

  it("handles boundary-clamped titles and overlong externalIds twice-idempotently through real applyWrites", async () => {
    const longExtId = `ext-${"z".repeat(1300)}`;
    const parsed: ParsedNode[] = [
      {
        externalId: longExtId,
        index: 0,
        kind: "bookmark",
        parentExternalId: null,
        title: `${"t".repeat(999)} trailing`,
        url: "https://edge-case.example.com/item",
      },
    ];

    const loadState = async () => {
      const [mappingRows, bookmarkRows, collectionRows] = await Promise.all([
        client.evolu.loadQuery(mappings.all()),
        client.evolu.loadQuery(bookmarks.allIncludingTrashed()),
        client.evolu.loadQuery(collections.allIncludingTrashed()),
      ]);
      const now = new Date();
      const canonical: CanonicalNode[] = [
        ...bookmarkRows
          .filter((row) => row.id !== null)
          .map((row) => ({
            deletedAt: row.deletedAt === null ? null : new Date(row.deletedAt),
            id: row.id,
            isDeleted: row.isDeleted,
            kind: "bookmark" as const,
            parentId: row.parentId,
            title: row.title ?? "",
            url: row.url ?? null,
            urlNormalized: row.urlNormalized ?? null,
          })),
        ...collectionRows
          .filter((row) => row.id !== null)
          .map((row) => ({
            deletedAt: row.deletedAt === null ? null : new Date(row.deletedAt),
            id: row.id,
            isDeleted: row.isDeleted,
            kind: "collection" as const,
            parentId: row.parentId,
            title: row.name ?? "",
            url: null,
            urlNormalized: null,
          })),
      ];
      return {
        canonical,
        mappings: mappingRows.flatMap((row) =>
          row.id === null || row.nodeId === null
            ? []
            : [
                {
                  id: row.id,
                  key: row.key ?? "",
                  lastSeenAt: now,
                  nodeId: row.nodeId,
                },
              ]
        ),
        now,
      };
    };

    const before = await loadState();
    const first = treeDiff({
      browser: BROWSER,
      canonical: before.canonical,
      mappings: before.mappings,
      now: before.now,
      parsed,
      profile: PROFILE,
    });
    expect(first.changes.length).toBe(2);
    applyWrites(client.evolu, first.changes);

    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(
        bookmarks.allIncludingTrashed()
      );
      return rows.some(
        (row) => row.url === "https://edge-case.example.com/item"
      );
    });

    const after = await loadState();
    const second = treeDiff({
      browser: BROWSER,
      canonical: after.canonical,
      mappings: after.mappings,
      now: after.now,
      parsed,
      profile: PROFILE,
    });
    expect(second.changes).toEqual([]);
    expect(second.skippedCount).toBe(1);
  });
});
