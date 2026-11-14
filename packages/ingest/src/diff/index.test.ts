// treeDiff contract tests: mint+mapping, content change, move, trash,
// ledger suppression TTL, twice-idempotency, collection recursion.
import {
  SUPPRESSION_TTL_MS,
  contentHashKey,
  remoteStateHashKey,
} from "@bookmark/extension-protocol";
import { makeMappingId, mintNodeId } from "@bookmark/schema/ids";
import { describe, expect, it } from "vitest";

import type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  ParsedNode,
  TreeDiffInput,
} from "../types.ts";
import { treeDiff } from "./index.ts";

const NOW = new Date("2026-01-01T00:00:00.000Z");
const BROWSER = "chrome";
const PROFILE = "Default";

const parsedBookmark = (args: {
  externalId: string;
  index?: number;
  parentExternalId?: string | null;
  title: string;
  url: string | null;
}): ParsedNode => ({
  externalId: args.externalId,
  index: args.index ?? 0,
  kind: "bookmark",
  parentExternalId: args.parentExternalId ?? null,
  title: args.title,
  url: args.url,
});

const canonicalNode = (args: {
  deletedAt?: Date | null;
  id: string;
  orderKey: string;
  parentId?: string | null;
  title: string;
  url?: string | null;
}): CanonicalNode => ({
  deletedAt: args.deletedAt ?? null,
  id: args.id,
  kind: "bookmark",
  orderKey: args.orderKey,
  parentId: args.parentId ?? null,
  title: args.title,
  url: args.url ?? null,
});

const collectionNode = (id: string): CanonicalNode => ({
  deletedAt: null,
  id,
  kind: "collection",
  orderKey: "a0",
  parentId: null,
  title: "Work",
  url: null,
});

const mappingFor = (externalId: string, nodeId: string): MappingRow => ({
  id: makeMappingId(BROWSER, PROFILE, externalId),
  lastPushedAt: null,
  lastPushedHash: null,
  lastSeenAt: new Date(0),
  nodeId,
  removedAt: null,
});

const ledgerEntry = (hash: string, pushedAtMsBefore: number): LedgerEntry => ({
  browser: BROWSER,
  hash,
  profile: PROFILE,
  pushedAt: new Date(NOW.getTime() - pushedAtMsBefore),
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

const namesOf = (commits: { name: string }[]): string[] =>
  commits.map((commit) => commit.name);

interface MaterializedState {
  canonical: CanonicalNode[];
  mappings: MappingRow[];
}

const upsertNode = (state: MaterializedState, node: CanonicalNode): void => {
  const existing = state.canonical.findIndex(
    (candidate) => candidate.id === node.id
  );
  if (existing !== -1) {
    state.canonical[existing] = node;
    return;
  }
  state.canonical.push(node);
};

const upsertMapping = (state: MaterializedState, mapping: MappingRow): void => {
  const existing = state.mappings.findIndex(
    (candidate) => candidate.id === mapping.id
  );
  if (existing !== -1) {
    state.mappings[existing] = mapping;
    return;
  }
  state.mappings.push(mapping);
};

type TreeDiffResultCommits = ReturnType<typeof treeDiff>["commits"];

/** Minimal materializer so the second treeDiff run sees run-one's output. */
const applyCommits = (
  state: MaterializedState,
  commits: TreeDiffResultCommits
): void => {
  for (const commit of commits) {
    const args: Record<string, unknown> = commit.args;
    if (commit.name === "v1.nodeUpserted") {
      upsertNode(state, {
        deletedAt: null,
        id: args.nodeId as string,
        kind: args.kind as CanonicalNode["kind"],
        orderKey: args.orderKey as string,
        parentId: args.parentId as string | null,
        title: args.title as string,
        url: args.url as string | null,
      });
      continue;
    }
    if (commit.name === "v1.nodeMoved") {
      const existing = state.canonical.find((node) => node.id === args.nodeId);
      if (existing !== undefined) {
        existing.deletedAt = null;
        existing.orderKey = args.orderKey as string;
        existing.parentId = args.parentId as string | null;
      }
      continue;
    }
    if (commit.name === "v1.nodeTrashed") {
      const existing = state.canonical.find((node) => node.id === args.nodeId);
      if (existing !== undefined) {
        existing.deletedAt = NOW;
      }
      continue;
    }
    if (commit.name === "v1.mappingUpserted") {
      upsertMapping(state, {
        id: args.mappingId as string,
        lastPushedAt: args.lastPushedAt as Date | null,
        lastPushedHash: args.lastPushedHash as string | null,
        lastSeenAt: NOW,
        nodeId: args.nodeId as string,
        removedAt: args.removedAt as Date | null,
      });
    }
  }
};

describe("treeDiff", () => {
  it("mints node id and mapping for a new external node", () => {
    const result = treeDiff(
      baseInput({
        parsed: [
          parsedBookmark({
            externalId: "bm-1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(result.suppressedCount).toBe(0);
    expect(namesOf(result.commits)).toStrictEqual([
      "v1.mappingUpserted",
      "v1.nodeUpserted",
    ]);
    const mappingId = makeMappingId(BROWSER, PROFILE, "bm-1");
    const nodeId = mintNodeId(mappingId);
    // The mint seeds the mapping's remote-state hash so later re-reports of
    // this exact state are recognized as echoes (three-way rule).
    expect(result.commits[0]?.args).toStrictEqual({
      lastPushedAt: null,
      lastPushedHash: remoteStateHashKey("Docs", "https://docs.example", null),
      lastSeenAt: NOW,
      mappingId,
      nodeId,
      removedAt: null,
    });
    expect(result.commits[1]?.args).toStrictEqual({
      externalId: "bm-1",
      happenedAt: NOW,
      kind: "bookmark",
      nodeId,
      orderKey: "a0",
      originClientId: null,
      parentId: null,
      sourceBrowser: BROWSER,
      sourceProfile: PROFILE,
      title: "Docs",
      url: "https://docs.example",
    });
  });

  it("emits nodeUpserted when content changes and nodeMoved when order changes", () => {
    const mapping1 = mappingFor("bm-1", "n_1");
    const mapping2 = mappingFor("bm-2", "n_2");
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            title: "Old title",
            url: "https://a.example",
          }),
          canonicalNode({
            id: "n_2",
            orderKey: "a1",
            title: "B",
            url: "https://b.example",
          }),
        ],
        mappings: [mapping1, mapping2],
        parsed: [
          parsedBookmark({
            externalId: "bm-1",
            index: 1,
            title: "New title",
            url: "https://a.example",
          }),
          parsedBookmark({
            externalId: "bm-2",
            index: 0,
            title: "B",
            url: "https://b.example",
          }),
        ],
      })
    );

    // bm-2 (parsed first) keeps key a1; bm-1 gets a2. Its title change is
    // folded into a single nodeUpserted carrying the new orderKey, and the
    // mapping hash is refreshed to the accepted state.
    expect(namesOf(result.commits)).toStrictEqual([
      "v1.nodeUpserted",
      "v1.mappingUpserted",
    ]);
    expect(result.commits[0]?.args).toMatchObject({
      nodeId: "n_1",
      orderKey: "a2",
      parentId: null,
      title: "New title",
      url: "https://a.example",
    });
    expect(result.commits[1]?.args).toStrictEqual({
      lastPushedAt: null,
      lastPushedHash: remoteStateHashKey(
        "New title",
        "https://a.example",
        null
      ),
      lastSeenAt: NOW,
      mappingId: makeMappingId(BROWSER, PROFILE, "bm-1"),
      nodeId: "n_1",
      removedAt: null,
    });
  });

  it("emits nodeMoved for a pure reorder without content change", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            title: "A",
            url: "https://a.example",
          }),
          canonicalNode({
            id: "n_2",
            orderKey: "a1",
            title: "B",
            url: "https://b.example",
          }),
        ],
        mappings: [mappingFor("bm-1", "n_1"), mappingFor("bm-2", "n_2")],
        parsed: [
          parsedBookmark({
            externalId: "bm-1",
            index: 1,
            title: "A",
            url: "https://a.example",
          }),
          parsedBookmark({
            externalId: "bm-2",
            index: 0,
            title: "B",
            url: "https://b.example",
          }),
        ],
      })
    );

    // bm-2 keeps its key a1 (> prevKey null); bm-1's a0 no longer sorts after
    // it, so bm-1 moves to a fresh key past a1.
    expect(namesOf(result.commits)).toStrictEqual([
      "v1.nodeMoved",
      "v1.mappingUpserted",
    ]);
    expect(result.commits[0]?.args).toStrictEqual({
      happenedAt: NOW,
      nodeId: "n_1",
      orderKey: "a2",
      parentId: null,
    });
  });

  it("emits nodeMoved when the parent changes", () => {
    const collectionMapping = mappingFor("fld-1", "n_folder");
    const result = treeDiff(
      baseInput({
        canonical: [
          {
            deletedAt: null,
            id: "n_folder",
            kind: "collection",
            orderKey: "a0",
            parentId: null,
            title: "Work",
            url: null,
          },
          canonicalNode({
            id: "n_1",
            orderKey: "a1",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
        mappings: [collectionMapping, mappingFor("bm-1", "n_1")],
        parsed: [
          {
            externalId: "fld-1",
            index: 0,
            kind: "collection",
            parentExternalId: null,
            title: "Work",
            url: null,
          },
          parsedBookmark({
            externalId: "bm-1",
            index: 0,
            parentExternalId: "fld-1",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
      })
    );

    expect(namesOf(result.commits)).toStrictEqual([
      "v1.nodeMoved",
      "v1.mappingUpserted",
    ]);
    expect(result.commits[0]?.args).toStrictEqual({
      happenedAt: NOW,
      nodeId: "n_1",
      orderKey: "a0",
      parentId: "n_folder",
    });
    // Hash refresh rides along on the accepted parent change, keyed to the
    // browser's own parent external id.
    expect(result.commits[1]?.args).toStrictEqual({
      lastPushedAt: null,
      lastPushedHash: remoteStateHashKey("Docs", "https://a.example", "fld-1"),
      lastSeenAt: NOW,
      mappingId: makeMappingId(BROWSER, PROFILE, "bm-1"),
      nodeId: "n_1",
      removedAt: null,
    });
  });

  it("trashes nodes missing from the parsed tree", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            title: "Gone",
            url: "https://gone.example",
          }),
        ],
        mappings: [mappingFor("bm-gone", "n_1")],
        parsed: [],
      })
    );

    expect(namesOf(result.commits)).toStrictEqual(["v1.nodeTrashed"]);
    expect(result.commits[0]?.args).toStrictEqual({
      happenedAt: NOW,
      nodeId: "n_1",
    });
  });

  it("delta mode skips trashing of nodes missing from the parsed input", () => {
    const args = baseInput({
      canonical: [
        canonicalNode({
          id: "n_1",
          orderKey: "a0",
          title: "Kept",
          url: "https://kept.example",
        }),
      ],
      mappings: [mappingFor("bm-kept", "n_1")],
      parsed: [],
    });
    const delta = treeDiff({ ...args, delta: true });

    expect(delta.commits).toStrictEqual([]);
  });

  it("suppresses created bookmarks matching the ledger within the TTL", () => {
    const hash = contentHashKey("Docs", "https://docs.example");
    const freshResult = treeDiff(
      baseInput({
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS - 1000)],
        parsed: [
          parsedBookmark({
            externalId: "bm-1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(freshResult.commits).toStrictEqual([]);
    expect(freshResult.suppressedCount).toBe(1);

    const staleResult = treeDiff(
      baseInput({
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS + 1000)],
        parsed: [
          parsedBookmark({
            externalId: "bm-1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(staleResult.suppressedCount).toBe(0);
    expect(namesOf(staleResult.commits)).toStrictEqual([
      "v1.mappingUpserted",
      "v1.nodeUpserted",
    ]);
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
            externalId: "bm-1",
            title: "Docs",
            url: "https://docs.example",
          }),
        ],
      })
    );

    expect(result.suppressedCount).toBe(0);
    expect(result.commits.length).toBe(2);
  });

  it("skips trashing when a recent ledger push explains the removal", () => {
    const hash = contentHashKey("Pushed", "https://pushed.example");
    const fresh = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            title: "Pushed",
            url: "https://pushed.example",
          }),
        ],
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS - 1000)],
        mappings: [mappingFor("bm-x", "n_1")],
        parsed: [],
      })
    );

    expect(fresh.commits).toStrictEqual([]);

    const stale = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            title: "Pushed",
            url: "https://pushed.example",
          }),
        ],
        ledger: [ledgerEntry(hash, SUPPRESSION_TTL_MS + 1000)],
        mappings: [mappingFor("bm-x", "n_1")],
        parsed: [],
      })
    );

    expect(namesOf(stale.commits)).toStrictEqual(["v1.nodeTrashed"]);
  });

  it("restores a trashed node that reappears in the browser", () => {
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            deletedAt: new Date("2025-12-01T00:00:00.000Z"),
            id: "n_1",
            orderKey: "a0",
            title: "Back",
            url: "https://back.example",
          }),
        ],
        mappings: [mappingFor("bm-back", "n_1")],
        parsed: [
          parsedBookmark({
            externalId: "bm-back",
            title: "Back",
            url: "https://back.example",
          }),
        ],
      })
    );

    expect(namesOf(result.commits)).toStrictEqual([
      "v1.nodeUpserted",
      "v1.mappingUpserted",
    ]);
    expect(result.commits[0]?.args).toMatchObject({
      nodeId: "n_1",
      orderKey: "a0",
      parentId: null,
    });
  });

  it("recurses into collections and mints parents before children", () => {
    const result = treeDiff(
      baseInput({
        parsed: [
          {
            externalId: "fld-1",
            index: 0,
            kind: "collection",
            parentExternalId: null,
            title: "Work",
            url: null,
          },
          parsedBookmark({
            externalId: "bm-1",
            parentExternalId: "fld-1",
            title: "Inside",
            url: "https://inside.example",
          }),
        ],
      })
    );

    const collectionNodeId = mintNodeId(
      makeMappingId(BROWSER, PROFILE, "fld-1")
    );
    expect(namesOf(result.commits)).toStrictEqual([
      "v1.mappingUpserted",
      "v1.nodeUpserted",
      "v1.mappingUpserted",
      "v1.nodeUpserted",
    ]);
    expect(result.commits[1]?.args).toMatchObject({
      nodeId: collectionNodeId,
      orderKey: "a0",
      parentId: null,
    });
    expect(result.commits[3]?.args).toMatchObject({
      nodeId: mintNodeId(makeMappingId(BROWSER, PROFILE, "bm-1")),
      orderKey: "a0",
      parentId: collectionNodeId,
    });
  });

  it("suppresses a stale re-report of pushed state so desktop edits survive re-ingest", () => {
    // Desktop renamed n_1 to "Edited" but the push has not landed (or was
    // lost), so the stored hash still describes the browser's state ("Docs"
    // under fld-1, from the last ack/mint). The browser re-reports exactly
    // that: without the three-way rule this reverts the desktop edit.
    const storedHash = remoteStateHashKey("Docs", "https://a.example", "fld-1");
    const mapping1: MappingRow = {
      ...mappingFor("bm-1", "n_1"),
      lastPushedAt: new Date(NOW.getTime() - 2000),
      lastPushedHash: storedHash,
    };
    const result = treeDiff(
      baseInput({
        canonical: [
          collectionNode("n_folder"),
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            parentId: "n_folder",
            title: "Edited",
            url: "https://a.example",
          }),
        ],
        mappings: [mappingFor("fld-1", "n_folder"), mapping1],
        parsed: [
          {
            externalId: "fld-1",
            index: 0,
            kind: "collection",
            parentExternalId: null,
            title: "Work",
            url: null,
          },
          parsedBookmark({
            externalId: "bm-1",
            index: 0,
            parentExternalId: "fld-1",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
      })
    );
    expect(result.commits).toStrictEqual([]);
    expect(result.suppressedCount).toBe(1);
  });

  it("suppresses a stale parent re-report after a desktop move", () => {
    // Desktop moved n_1 into collection fld-1 but the move push has not landed,
    // so the stored hash still carries the browser's real parent (root). A
    // scan re-reports that root parent: suppressed, the move survives.
    const mapping1: MappingRow = {
      ...mappingFor("bm-1", "n_1"),
      lastPushedAt: new Date(NOW.getTime() - 2000),
      lastPushedHash: remoteStateHashKey("Docs", "https://a.example", null),
    };
    const result = treeDiff(
      baseInput({
        canonical: [
          collectionNode("n_folder"),
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            parentId: "n_folder",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
        mappings: [mappingFor("fld-1", "n_folder"), mapping1],
        parsed: [
          {
            externalId: "fld-1",
            index: 0,
            kind: "collection",
            parentExternalId: null,
            title: "Work",
            url: null,
          },
          parsedBookmark({
            externalId: "bm-1",
            title: "Docs",
            url: "https://a.example",
          }),
        ],
      })
    );
    expect(result.commits).toStrictEqual([]);
  });

  it("accepts a browser-side edit that differs from both canonical and stored hash", () => {
    // Browser user renamed the bookmark: parsed differs from the canonical
    // row AND from the stored hash -> accepted (last-writer-wins) with a
    // hash refresh to the accepted state.
    const pushedAt = new Date(NOW.getTime() - 2000);
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            title: "Desktop title",
            url: "https://a.example",
          }),
        ],
        mappings: [
          {
            ...mappingFor("bm-1", "n_1"),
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
            externalId: "bm-1",
            title: "Browser title",
            url: "https://a.example",
          }),
        ],
      })
    );
    expect(namesOf(result.commits)).toStrictEqual([
      "v1.nodeUpserted",
      "v1.mappingUpserted",
    ]);
    expect(result.commits[1]?.args).toStrictEqual({
      lastPushedAt: pushedAt,
      lastPushedHash: remoteStateHashKey(
        "Browser title",
        "https://a.example",
        null
      ),
      lastSeenAt: NOW,
      mappingId: makeMappingId(BROWSER, PROFILE, "bm-1"),
      nodeId: "n_1",
      removedAt: null,
    });
  });

  it("delta updated ops never reposition the node (no root move)", () => {
    // A sensor `updated` op alone has no parent info: the canonical parent is
    // unchanged and no nodeMoved to the root may fire.
    const result = treeDiff({
      ...baseInput({
        canonical: [
          collectionNode("n_folder"),
          canonicalNode({
            id: "n_1",
            orderKey: "a1",
            parentId: "n_folder",
            title: "A",
            url: "https://a.example",
          }),
        ],
        mappings: [mappingFor("fld-1", "n_folder"), mappingFor("bm-1", "n_1")],
        parsed: [
          {
            externalId: "bm-1",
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
    // Content accepted (url differs), position untouched, parent kept.
    expect(namesOf(result.commits)).toStrictEqual([
      "v1.nodeUpserted",
      "v1.mappingUpserted",
    ]);
    expect(result.commits[0]?.args).toMatchObject({
      nodeId: "n_1",
      orderKey: "a1",
      parentId: "n_folder",
      url: "https://a.example/v2",
    });
  });

  it("suppresses an in-flight update echo via the ledger", () => {
    // The update was pushed but the ack has not committed yet: the echo of
    // the new content is suppressed by the in-memory echo ledger.
    const echoHash = remoteStateHashKey("Edited", "https://a.example", null);
    const result = treeDiff(
      baseInput({
        canonical: [
          canonicalNode({
            id: "n_1",
            orderKey: "a0",
            title: "Edited",
            url: "https://a.example",
          }),
        ],
        ledger: [ledgerEntry(echoHash, SUPPRESSION_TTL_MS - 1000)],
        mappings: [mappingFor("bm-1", "n_1")],
        parsed: [
          parsedBookmark({
            externalId: "bm-1",
            title: "Edited",
            url: "https://a.example",
          }),
        ],
      })
    );
    expect(result.commits).toStrictEqual([]);
  });

  it("is twice-idempotent: materializing run one makes run two emit nothing", () => {
    const parsed: ParsedNode[] = [
      {
        externalId: "fld-1",
        index: 0,
        kind: "collection",
        parentExternalId: null,
        title: "Work",
        url: null,
      },
      parsedBookmark({
        externalId: "bm-1",
        parentExternalId: "fld-1",
        title: "A",
        url: "https://a.example",
      }),
      parsedBookmark({
        externalId: "bm-2",
        parentExternalId: "fld-1",
        title: "B",
        url: "https://b.example",
      }),
      parsedBookmark({
        externalId: "bm-3",
        index: 1,
        title: "Top",
        url: "https://top.example",
      }),
    ];
    // A stale node the browser no longer has, to exercise the trash pass too.
    const staleMapping = mappingFor("bm-stale", "n_stale");
    const state: MaterializedState = {
      canonical: [
        canonicalNode({
          id: "n_stale",
          orderKey: "a1",
          title: "Stale",
          url: "https://stale.example",
        }),
      ],
      mappings: [staleMapping],
    };

    const firstRun = treeDiff(
      baseInput({
        canonical: state.canonical,
        mappings: state.mappings,
        parsed,
      })
    );
    expect(firstRun.commits.length).toBeGreaterThan(0);
    applyCommits(state, firstRun.commits);

    const secondRun = treeDiff(
      baseInput({
        canonical: state.canonical,
        mappings: state.mappings,
        parsed,
      })
    );
    expect(secondRun.commits).toStrictEqual([]);
    expect(secondRun.suppressedCount).toBe(0);
  });
});
