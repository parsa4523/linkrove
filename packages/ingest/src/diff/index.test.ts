// treeDiff contract tests: mint+mapping, content change, parent move, trash,
// ledger suppression TTL, three-way conflict, separators/ordering retirement,
// twice-idempotency over change-sets.
import {
  SUPPRESSION_TTL_MS,
  contentHashKey,
  remoteStateHashKey,
} from "@bookmark/extension-protocol";
import type { MappingId, NodeId } from "@bookmark/schema/ids";
import {
  makeMappingKey,
  mintMappingId,
  mintNodeId,
} from "@bookmark/schema/ids";
import { describe, expect, it } from "vitest";

import type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  ParsedNode,
  TreeDiffInput,
  TreeDiffResult,
} from "../types.ts";
import { treeDiff } from "./index.ts";

const NOW = new Date("2026-01-01T00:00:00.000Z");
const NOW_ISO = "2026-01-01T00:00:00.000Z";
const BROWSER = "chrome";
const PROFILE = "Default";

const keyOf = (externalId: string): string =>
  makeMappingKey(BROWSER, PROFILE, externalId);

const N = {
  b1: mintNodeId(keyOf("b1")),
  b2: mintNodeId(keyOf("b2")),
  f1: mintNodeId(keyOf("f1")),
  stale: mintNodeId(keyOf("bm-stale")),
};

const parsedBookmark = (args: {
  externalId: string;
  index?: number;
  parentExternalId?: string | null;
  parentUnspecified?: boolean;
  title: string;
  url: string | null;
}): ParsedNode => ({
  externalId: args.externalId,
  index: args.index ?? 0,
  kind: "bookmark",
  parentExternalId: args.parentExternalId ?? null,
  ...(args.parentUnspecified === true ? { parentUnspecified: true } : {}),
  title: args.title,
  url: args.url,
});

const parsedCollection = (args: {
  externalId: string;
  index?: number;
  parentExternalId?: string | null;
  title: string;
}): ParsedNode => ({
  externalId: args.externalId,
  index: args.index ?? 0,
  kind: "collection",
  parentExternalId: args.parentExternalId ?? null,
  title: args.title,
  url: null,
});

const parsedSeparator = (externalId: string): ParsedNode => ({
  externalId,
  index: 0,
  kind: "separator",
  parentExternalId: null,
  title: "",
  url: null,
});

const canonicalNode = (args: {
  deletedAt?: Date | null;
  id: NodeId;
  kind?: "bookmark" | "collection";
  parentId?: NodeId | null;
  title: string;
  url?: string | null;
}): CanonicalNode => ({
  deletedAt: args.deletedAt ?? null,
  id: args.id,
  kind: args.kind ?? "bookmark",
  parentId: args.parentId ?? null,
  title: args.title,
  url: args.url ?? null,
});

const mappingFor = (externalId: string, nodeId: NodeId): MappingRow => ({
  id: mintMappingId(keyOf(externalId)),
  key: keyOf(externalId),
  lastPushedAt: null,
  lastPushedHash: null,
  lastSeenAt: new Date(0),
  nodeId,
  removedAt: null,
});

const ledgerEntry = (hash: string, ageMs: number): LedgerEntry => ({
  browser: BROWSER,
  hash,
  profile: PROFILE,
  pushedAt: new Date(NOW.getTime() - ageMs),
});

const baseInput = (overrides: Partial<TreeDiffInput>): TreeDiffInput => ({
  browser: BROWSER,
  canonical: [],
  ledger: [],
  mappings: [],
  now: NOW,
  parsed: [],
  profile: PROFILE,
  ...overrides,
});

/**
 * Minimal in-memory applier mirroring the schema's applyWrites: an upsert
 * writes the provided columns, a patch merges into an existing row (missing
 * row = no-op), anything else throws.
 */
interface MirrorState {
  readonly bookmarks: Map<string, Record<string, unknown>>;
  readonly collections: Map<string, Record<string, unknown>>;
  readonly mappings: Map<string, Record<string, unknown>>;
}

const dateToIso = (date: Date | null): string | null =>
  date === null ? null : date.toISOString();

const rowToValues = (row: CanonicalNode): Record<string, unknown> => ({
  deletedAt: dateToIso(row.deletedAt),
  externalId: null,
  parentId: row.parentId,
  title: row.title,
  url: row.url,
});

const mirrorState = (input: TreeDiffInput): MirrorState => ({
  bookmarks: new Map(
    input.canonical
      .filter((row) => row.kind === "bookmark")
      .map((row) => [row.id, { id: row.id, ...rowToValues(row) }])
  ),
  collections: new Map(
    input.canonical
      .filter((row) => row.kind === "collection")
      .map((row) => [row.id, { id: row.id, ...rowToValues(row) }])
  ),
  mappings: new Map(
    input.mappings.map((row) => [
      row.id,
      {
        id: row.id,
        key: row.key,
        lastPushedAt: dateToIso(row.lastPushedAt),
        lastPushedHash: row.lastPushedHash,
        lastSeenAt: dateToIso(row.lastSeenAt),
        nodeId: row.nodeId,
        removedAt: dateToIso(row.removedAt),
      },
    ])
  ),
});

const applyAll = (
  state: MirrorState,
  changes: TreeDiffResult["changes"]
): void => {
  for (const change of changes) {
    if (change.kind === "update" && change.table === "mapping") {
      throw new Error(`mirror does not know ${change.kind} ${change.table}`);
    }
    let rows: MirrorState["bookmarks"];
    if (change.table === "bookmark") {
      rows = state.bookmarks;
    } else if (change.table === "collection") {
      rows = state.collections;
    } else {
      rows = state.mappings;
    }
    if (change.kind === "update" && !rows.has(change.id)) {
      continue;
    }
    rows.set(change.id, { ...rows.get(change.id), ...change.values });
  }
};

const isoToDate = (value: unknown): Date | null =>
  typeof value === "string" ? new Date(value) : null;

/** Rebuilds TreeDiffInput rows from the mirror (DateIso back to Date). */
const rowFromMirror =
  (kind: "bookmark" | "collection") =>
  ([id, values]: [string, Record<string, unknown>]): CanonicalNode => ({
    deletedAt: isoToDate(values.deletedAt),
    id: id as NodeId,
    kind,
    parentId: (values.parentId ?? null) as NodeId | null,
    title: (kind === "collection" ? values.name : values.title) as string,
    url: kind === "collection" ? null : ((values.url ?? null) as string | null),
  });

const rowsFromMirror = (state: MirrorState): CanonicalNode[] => [
  ...[...state.bookmarks.entries()].map(rowFromMirror("bookmark")),
  ...[...state.collections.entries()].map(rowFromMirror("collection")),
];

const mappingsFromMirror = (state: MirrorState): MappingRow[] =>
  [...state.mappings.entries()].map(([id, values]) => ({
    id: id as MappingId,
    key: (values.key ?? "") as string,
    lastPushedAt: isoToDate(values.lastPushedAt),
    lastPushedHash: (values.lastPushedHash ?? null) as string | null,
    lastSeenAt: isoToDate(values.lastSeenAt) ?? NOW,
    nodeId: values.nodeId as NodeId,
    removedAt: isoToDate(values.removedAt),
  }));

describe("treeDiff", () => {
  it("mints node id and mapping for a new external node", () => {
    const result = treeDiff(
      baseInput({
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(result.suppressedCount).toBe(0);
    expect(result.changes).toStrictEqual([
      {
        id: mintMappingId(keyOf("b1")),
        kind: "upsert",
        table: "mapping",
        values: {
          key: keyOf("b1"),
          lastPushedAt: null,
          lastPushedHash: remoteStateHashKey(
            "Docs",
            "https://docs.example",
            null
          ),
          lastSeenAt: NOW_ISO,
          nodeId: N.b1,
          removedAt: null,
        },
      },
      {
        id: N.b1,
        kind: "upsert",
        table: "bookmark",
        values: {
          deletedAt: null,
          externalId: "b1",
          originClientId: null,
          parentId: null,
          sourceBrowser: BROWSER,
          sourceProfile: PROFILE,
          title: "Docs",
          url: "https://docs.example",
          urlNormalized: "https://docs.example/",
        },
      },
    ]);
  });

  it("emits a bookmark upsert plus hash refresh when content changes", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.b1,
            title: "Old title",
            url: "https://a.example",
          }),
        ],
        mappings: [mappingFor("b1", N.b1)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "New title",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([
      {
        id: N.b1,
        kind: "upsert",
        table: "bookmark",
        values: {
          deletedAt: null,
          externalId: "b1",
          originClientId: null,
          parentId: null,
          sourceBrowser: BROWSER,
          sourceProfile: PROFILE,
          title: "New title",
          url: "https://a.example",
          urlNormalized: "https://a.example/",
        },
      },
      {
        id: mintMappingId(keyOf("b1")),
        kind: "upsert",
        table: "mapping",
        values: {
          key: keyOf("b1"),
          lastPushedAt: null,
          lastPushedHash: remoteStateHashKey(
            "New title",
            "https://a.example",
            null
          ),
          lastSeenAt: NOW_ISO,
          nodeId: N.b1,
          removedAt: null,
        },
      },
    ]);
  });

  it("sibling reorder emits nothing: ordering is retired", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({ id: N.b1, title: "A", url: "https://a.example" }),
          canonicalNode({ id: N.b2, title: "B", url: "https://b.example" }),
        ],
        mappings: [mappingFor("b1", N.b1), mappingFor("b2", N.b2)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            index: 1,
            title: "A",
            url: "https://a.example",
          }),
          parsedBookmark({
            externalId: "b2",
            index: 0,
            title: "B",
            url: "https://b.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([]);
    expect(result.suppressedCount).toBe(0);
  });

  it("a move is a parent change: patch parentId plus hash refresh", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({ id: N.b1, title: "Docs", url: "https://a.example" }),
        ],
        mappings: [mappingFor("b1", N.b1), mappingFor("f1", N.f1)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            parentExternalId: "f1",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([
      {
        id: N.b1,
        kind: "update",
        table: "bookmark",
        values: { parentId: N.f1 },
      },
      {
        id: mintMappingId(keyOf("b1")),
        kind: "upsert",
        table: "mapping",
        values: {
          key: keyOf("b1"),
          lastPushedAt: null,
          lastPushedHash: remoteStateHashKey("Docs", "https://a.example", "f1"),
          lastSeenAt: NOW_ISO,
          nodeId: N.b1,
          removedAt: null,
        },
      },
    ]);
  });

  it("trashes nodes missing from the parsed tree", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.stale,
            title: "Gone",
            url: "https://gone.example",
          }),
        ],
        mappings: [mappingFor("bm-stale", N.stale)],
        parsed: [],
      })
    );

    expect(result.changes).toStrictEqual([
      {
        id: N.stale,
        kind: "update",
        table: "bookmark",
        values: { deletedAt: NOW_ISO },
      },
    ]);
  });

  it("delta mode skips trashing of nodes missing from the parsed input", () => {
    const args = baseInput({
      canonical: [
        canonicalNode({ id: N.b1, title: "Kept", url: "https://kept.example" }),
      ],
      mappings: [mappingFor("b1", N.b1)],
      parsed: [],
    });
    const delta = treeDiff({ ...args, delta: true });

    expect(delta.changes).toStrictEqual([]);
  });

  it("suppresses created bookmarks matching the ledger within the TTL", () => {
    const hash = contentHashKey("Docs", "https://docs.example");
    const fresh = treeDiff(
      baseInput({
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS - 1000)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(fresh.changes).toStrictEqual([]);
    expect(fresh.suppressedCount).toBe(1);

    const stale = treeDiff(
      baseInput({
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS + 1000)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(stale.suppressedCount).toBe(0);
    expect(stale.changes.length).toBe(2);
  });

  it("does not suppress ledger hits from other sources", () => {
    const hash = contentHashKey("Docs", "https://docs.example");
    const result = treeDiff(
      baseInput({
        ledger: [
          {
            browser: "firefox",
            hash,
            profile: PROFILE,
            pushedAt: new Date(NOW.getTime() - 1000),
          },
        ],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(result.suppressedCount).toBe(0);
    expect(result.changes.length).toBe(2);
  });

  it("skips trashing when a recent ledger push explains the removal", () => {
    const hash = contentHashKey("Pushed", "https://pushed.example");
    const fresh = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.stale,
            title: "Pushed",
            url: "https://pushed.example",
          }),
        ],
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS - 1000)],
        mappings: [mappingFor("bm-stale", N.stale)],
        parsed: [],
      })
    );

    expect(fresh.changes).toStrictEqual([]);

    const stale = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.stale,
            title: "Pushed",
            url: "https://pushed.example",
          }),
        ],
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS + 1000)],
        mappings: [mappingFor("bm-stale", N.stale)],
        parsed: [],
      })
    );

    expect(stale.changes.length).toBe(1);
    expect(stale.changes[0]?.table).toBe("bookmark");
  });

  it("restores a trashed node that reappears in the browser", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            deletedAt: new Date("2025-12-01T00:00:00.000Z"),
            id: N.b1,
            title: "Back",
            url: "https://back.example",
          }),
        ],
        mappings: [mappingFor("b1", N.b1)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Back",
            url: "https://browser-back.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([
      {
        id: N.b1,
        kind: "upsert",
        table: "bookmark",
        values: {
          deletedAt: null,
          externalId: "b1",
          originClientId: null,
          parentId: null,
          sourceBrowser: BROWSER,
          sourceProfile: PROFILE,
          title: "Back",
          url: "https://browser-back.example",
          urlNormalized: "https://browser-back.example/",
        },
      },
      {
        id: mintMappingId(keyOf("b1")),
        kind: "upsert",
        table: "mapping",
        values: {
          key: keyOf("b1"),
          lastPushedAt: null,
          lastPushedHash: remoteStateHashKey(
            "Back",
            "https://browser-back.example",
            null
          ),
          lastSeenAt: NOW_ISO,
          nodeId: N.b1,
          removedAt: null,
        },
      },
    ]);
  });

  it("mints collections before their children with the parentId chain", () => {
    const result = treeDiff(
      baseInput({
        parsed: [
          parsedCollection({ externalId: "f1", title: "Work" }),
          parsedBookmark({
            externalId: "b1",
            parentExternalId: "f1",
            title: "Inside",
            url: "https://inside.example",
          }),
        ],
      })
    );

    expect(result.changes.map((change) => change.table)).toStrictEqual([
      "mapping",
      "collection",
      "mapping",
      "bookmark",
    ]);
    expect(result.changes[1]?.id).toBe(N.f1);
    expect(result.changes[1]?.values).toMatchObject({
      name: "Work",
      parentId: null,
    });
    expect(result.changes[3]?.id).toBe(N.b1);
    expect(result.changes[3]?.values).toMatchObject({ parentId: N.f1 });
  });

  it("repairs a missing row for an existing mapping and seeds the hash", () => {
    const result = treeDiff(
      baseInput({
        canonical: [],
        mappings: [mappingFor("b1", N.b1)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Repaired",
            url: "https://repaired.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([
      {
        id: N.b1,
        kind: "upsert",
        table: "bookmark",
        values: {
          deletedAt: null,
          externalId: "b1",
          originClientId: null,
          parentId: null,
          sourceBrowser: BROWSER,
          sourceProfile: PROFILE,
          title: "Repaired",
          url: "https://repaired.example",
          urlNormalized: "https://repaired.example/",
        },
      },
      {
        id: mintMappingId(keyOf("b1")),
        kind: "upsert",
        table: "mapping",
        values: {
          key: keyOf("b1"),
          lastPushedAt: null,
          lastPushedHash: remoteStateHashKey(
            "Repaired",
            "https://repaired.example",
            null
          ),
          lastSeenAt: NOW_ISO,
          nodeId: N.b1,
          removedAt: null,
        },
      },
    ]);
  });

  it("un-removes a mapping whose node is visibly back in the browser", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({ id: N.b1, title: "A", url: "https://a.example" }),
        ],
        mappings: [
          {
            ...mappingFor("b1", N.b1),
            lastPushedAt: new Date(NOW.getTime() - 2000),
            lastPushedHash: remoteStateHashKey("A", "https://a.example", null),
            removedAt: new Date(NOW.getTime() - 3_600_000),
          },
        ],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "A",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(result.changes.length).toBe(1);
    expect(result.changes[0]?.table).toBe("mapping");
    expect(result.changes[0]?.values).toMatchObject({ removedAt: null });
  });

  it("suppresses a stale re-report of pushed state so desktop edits survive re-ingest", () => {
    // Desktop renamed b1 to "Edited" but the push has not landed (or was
    // lost), so the stored hash still describes the browser's state ("Docs"
    // under f1, from the last ack/mint). The browser re-reports exactly
    // that: without the three-way rule this reverts the desktop edit.
    const storedHash = remoteStateHashKey("Docs", "https://a.example", "f1");
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.f1,
            kind: "collection",
            title: "Work",
          }),
          canonicalNode({
            id: N.b1,
            parentId: N.f1,
            title: "Edited",
            url: "https://a.example",
          }),
        ],
        mappings: [
          mappingFor("f1", N.f1),
          {
            ...mappingFor("b1", N.b1),
            lastPushedAt: new Date(NOW.getTime() - 2000),
            lastPushedHash: storedHash,
          },
        ],
        parsed: [
          parsedCollection({ externalId: "f1", title: "Work" }),
          parsedBookmark({
            externalId: "b1",
            parentExternalId: "f1",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([]);
    expect(result.suppressedCount).toBe(1);
  });

  it("suppresses a stale parent re-report after a desktop move", () => {
    // Desktop moved b1 into f1 but the move push has not landed, so the
    // stored hash still carries the browser's real parent (root). A scan
    // re-reports that root parent: suppressed, the move survives.
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.f1,
            kind: "collection",
            title: "Work",
          }),
          canonicalNode({
            id: N.b1,
            parentId: N.f1,
            title: "Docs",
            url: "https://a.example",
          }),
        ],
        mappings: [
          mappingFor("f1", N.f1),
          {
            ...mappingFor("b1", N.b1),
            lastPushedAt: new Date(NOW.getTime() - 2000),
            lastPushedHash: remoteStateHashKey(
              "Docs",
              "https://a.example",
              null
            ),
          },
        ],
        parsed: [
          parsedCollection({ externalId: "f1", title: "Work" }),
          parsedBookmark({
            externalId: "b1",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([]);
  });

  it("accepts a browser-side edit that differs from both canonical and stored hash", () => {
    const pushedAt = new Date(NOW.getTime() - 2000);
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.b1,
            title: "Desktop title",
            url: "https://a.example",
          }),
        ],
        mappings: [
          {
            ...mappingFor("b1", N.b1),
            lastPushedAt: pushedAt,
            lastPushedHash: remoteStateHashKey(
              "Desktop title",
              "https://a.example",
              null
            ),
          },
        ],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Browser title",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(result.changes.length).toBe(2);
    expect(result.changes[0]).toMatchObject({
      id: N.b1,
      table: "bookmark",
      values: { title: "Browser title" },
    });
    expect(result.changes[1]).toMatchObject({
      id: mintMappingId(keyOf("b1")),
      table: "mapping",
      values: {
        lastPushedAt: pushedAt.toISOString(),
        lastPushedHash: remoteStateHashKey(
          "Browser title",
          "https://a.example",
          null
        ),
        removedAt: null,
      },
    });
  });

  it("delta updated ops never reposition the node (no root move)", () => {
    // A sensor `updated` op alone has no parent info: the canonical parent is
    // unchanged and no parent patch to the root may fire.
    const result = treeDiff({
      ...baseInput({
        canonical: [
          canonicalNode({
            id: N.f1,
            kind: "collection",
            title: "Work",
          }),
          canonicalNode({
            id: N.b1,
            parentId: N.f1,
            title: "A",
            url: "https://a.example",
          }),
        ],
        mappings: [mappingFor("f1", N.f1), mappingFor("b1", N.b1)],
        parsed: [
          {
            externalId: "b1",
            index: 0,
            kind: "bookmark",
            parentExternalId: null,
            parentUnspecified: true,
            title: "A",
            url: "https://a.example/v2",
          },
        ],
      }),
      delta: true,
    });

    // Content accepted (url differs), parent kept, no repositioning.
    expect(result.changes.length).toBe(2);
    expect(result.changes[0]).toMatchObject({
      id: N.b1,
      table: "bookmark",
      values: { parentId: N.f1, url: "https://a.example/v2" },
    });
    expect(result.changes[1]?.table).toBe("mapping");
  });

  it("suppresses an in-flight update echo via the ledger", () => {
    // The update was pushed but the ack has not committed yet: the echo of
    // the new content is suppressed by the in-memory echo ledger.
    const echoHash = remoteStateHashKey("Edited", "https://a.example", null);
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: N.b1,
            title: "Edited",
            url: "https://a.example",
          }),
        ],
        ledger: [ledgerEntry(echoHash, SUPPRESSION_TTL_MS - 1000)],
        mappings: [mappingFor("b1", N.b1)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "Edited",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([]);
  });

  it("a separator alone emits nothing", () => {
    const result = treeDiff(
      baseInput({
        parsed: [parsedSeparator("sep-1")],
      })
    );

    expect(result.changes).toStrictEqual([]);
    expect(result.suppressedCount).toBe(0);
  });

  it("separators between bookmarks do not disturb their ingestion", () => {
    const result = treeDiff(
      baseInput({
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "A",
            url: "https://a.example",
          }),
          parsedSeparator("sep-1"),
          parsedBookmark({
            externalId: "b2",
            title: "B",
            url: "https://b.example",
          }),
        ],
      })
    );

    expect(result.changes.map((change) => change.table)).toStrictEqual([
      "mapping",
      "bookmark",
      "mapping",
      "bookmark",
    ]);
    expect(
      result.changes.some(
        (change) =>
          change.table === "bookmark" && change.values.externalId === "sep-1"
      )
    ).toBe(false);
  });

  it("a separator id spares its mapped row from the trash pass", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({ id: N.b1, title: "S", url: "https://a.example" }),
        ],
        mappings: [mappingFor("b1", N.b1)],
        parsed: [parsedSeparator("b1")],
      })
    );

    expect(result.changes).toStrictEqual([]);
  });

  it("a parsed bookmark without a url is not ingested", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({ id: N.b1, title: "A", url: "https://a.example" }),
        ],
        mappings: [mappingFor("b1", N.b1)],
        parsed: [
          parsedBookmark({
            externalId: "b1",
            title: "A",
            url: null,
          }),
        ],
      })
    );

    expect(result.changes).toStrictEqual([]);
  });

  it("the trash pass only touches the diffed source's mappings", () => {
    const otherNodeId = mintNodeId("firefox:Default:fx1");
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({ id: N.b1, title: "A", url: "https://a.example" }),
          canonicalNode({
            id: otherNodeId,
            title: "Fx",
            url: "https://fx.example",
          }),
        ],
        mappings: [
          mappingFor("b1", N.b1),
          {
            ...mappingFor("fx1", otherNodeId),
            id: mintMappingId("firefox:Default:fx1"),
            key: "firefox:Default:fx1",
          },
        ],
        parsed: [],
      })
    );

    expect(result.changes).toStrictEqual([
      {
        id: N.b1,
        kind: "update",
        table: "bookmark",
        values: { deletedAt: NOW_ISO },
      },
    ]);
  });

  it("is twice-idempotent: applying run one makes run two emit nothing", () => {
    const parsed: ParsedNode[] = [
      parsedCollection({ externalId: "f1", title: "Work" }),
      parsedBookmark({
        externalId: "b1",
        parentExternalId: "f1",
        title: "A",
        url: "https://a.example",
      }),
      parsedBookmark({
        externalId: "b2",
        parentExternalId: "f1",
        title: "B",
        url: "https://b.example",
      }),
      parsedBookmark({
        externalId: "b3",
        title: "Top",
        url: "https://top.example",
      }),
    ];
    // A stale node the browser no longer has, to exercise the trash pass too.
    const input = baseInput({
      canonical: [
        canonicalNode({
          id: N.stale,
          title: "Stale",
          url: "https://stale.example",
        }),
      ],
      mappings: [mappingFor("bm-stale", N.stale)],
      parsed,
    });

    const firstRun = treeDiff(input);
    expect(firstRun.changes.length).toBeGreaterThan(0);
    const state = mirrorState(input);
    applyAll(state, firstRun.changes);

    const secondRun = treeDiff({
      ...input,
      canonical: rowsFromMirror(state),
      mappings: mappingsFromMirror(state),
    });
    expect(secondRun.changes).toStrictEqual([]);
    expect(secondRun.suppressedCount).toBe(0);
  });
});
