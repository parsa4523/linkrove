// Bounded-exhaustive formal check of treeDiff twice-idempotence.
//
// Property: for every scenario in the generated space, running treeDiff,
// applying its row change-sets to in-memory rows, and running treeDiff again
// with the same parsed tree, ledger, and `now` emits zero changes. This is
// the twice-idempotence contract documented on `treeDiff`
// (packages/ingest/src/diff/index.ts), checked over an enumerated bound
// rather than hand-picked fixtures.
//
// The in-memory applier mirrors the schema package's applyWrites for exactly
// the builder kinds treeDiff emits (bookmark/collection upsert + patch and
// mapping upsert): an upsert writes the provided columns, a patch merges
// into an existing row and no-ops when the row is absent. It throws on any
// unexpected change kind or table, and on a node id landing in both tables
// (kind flips are outside the bound).
//
// Run: cd packages/ingest && bun run verify:treediff
import {
  SUPPRESSION_TTL_MS,
  contentHashKey,
  remoteStateHashKey,
} from "@bookmark/extension-protocol";
import {
  makeMappingKey,
  mintMappingId,
  mintNodeId,
} from "@bookmark/schema/ids";

import { treeDiff } from "../src/diff/index.ts";
import type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  ParsedNode,
  TreeDiffInput,
  TreeDiffResult,
} from "../src/types.ts";

const NOW = new Date("2026-01-01T00:00:00.000Z");
const BROWSER = "chrome";
const PROFILE = "Default";
const OTHER_BROWSER = "firefox";
const HOUR_MS = 3_600_000;
const TRASHED_AT = new Date(NOW.getTime() - HOUR_MS);
const REMOVED_AT = new Date(NOW.getTime() - 2 * HOUR_MS);
const FRESH_AGE_MS = 1000;
const STALE_AGE_MS = SUPPRESSION_TTL_MS + 1000;
const TITLE_A = "A";
const TITLE_B = "B";
const TITLE_OTHER = "Other";
const URL_A = "https://a.example";
const URL_B = "https://b.example";
const URL_OTHER = "https://other.example";

const keyOf = (externalId: string): string =>
  makeMappingKey(BROWSER, PROFILE, externalId);

const N_B1 = mintNodeId(keyOf("b1"));
const N_B2 = mintNodeId(keyOf("b2"));
const N_F1 = mintNodeId(keyOf("f1"));
const N_FX = mintNodeId("firefox:Default:fx1");

const MAX_REPORTED = 3;

interface Scenario {
  readonly canonical: readonly CanonicalNode[];
  readonly delta: boolean;
  readonly expectRunOneChanges?: number;
  readonly label: string;
  readonly ledger: readonly LedgerEntry[];
  readonly mappings: readonly MappingRow[];
  readonly parsed: readonly ParsedNode[];
}

interface Violation {
  readonly detail: string;
  readonly label: string;
}

const parsedNode = (args: {
  readonly externalId: string;
  readonly index?: number;
  readonly kind: "bookmark" | "collection" | "separator";
  readonly parentExternalId?: string | null;
  readonly parentUnspecified?: boolean;
  readonly title: string;
  readonly url: string | null;
}): ParsedNode => ({
  externalId: args.externalId,
  index: args.index ?? 0,
  kind: args.kind,
  parentExternalId: args.parentExternalId ?? null,
  parentUnspecified: args.parentUnspecified ?? false,
  title: args.title,
  url: args.url,
});

const bookmark = (
  externalId: string,
  title: string,
  url: string,
  overrides: Partial<
    Pick<ParsedNode, "index" | "parentExternalId" | "parentUnspecified">
  > = {}
): ParsedNode =>
  parsedNode({
    externalId,
    kind: "bookmark",
    title,
    url,
    ...overrides,
  });

const collection = (
  externalId: string,
  title: string,
  overrides: Partial<
    Pick<ParsedNode, "index" | "parentExternalId" | "parentUnspecified">
  > = {}
): ParsedNode =>
  parsedNode({
    externalId,
    kind: "collection",
    title,
    url: null,
    ...overrides,
  });

const separator = (externalId: string): ParsedNode =>
  parsedNode({
    externalId,
    kind: "separator",
    title: "",
    url: null,
  });

const canonicalRow = (args: {
  readonly deletedAt?: Date | null;
  readonly id: CanonicalNode["id"];
  readonly kind: "bookmark" | "collection";
  readonly parentId?: CanonicalNode["parentId"];
  readonly title: string;
  readonly url?: string | null;
}): CanonicalNode => ({
  deletedAt: args.deletedAt ?? null,
  id: args.id,
  kind: args.kind,
  parentId: args.parentId ?? null,
  title: args.title,
  url: args.kind === "collection" ? null : (args.url ?? null),
});

const mappingRow = (args: {
  readonly externalId: string;
  readonly hash?: string | null;
  readonly lastPushedAt?: Date | null;
  readonly nodeId: MappingRow["nodeId"];
  readonly removedAt?: Date | null;
}): MappingRow => ({
  id: mintMappingId(keyOf(args.externalId)),
  key: keyOf(args.externalId),
  lastPushedAt: args.lastPushedAt ?? null,
  lastPushedHash: args.hash ?? null,
  lastSeenAt: new Date(0),
  nodeId: args.nodeId,
  removedAt: args.removedAt ?? null,
});

const ledgerEntry = (args: {
  readonly ageMs: number;
  readonly browser?: string;
  readonly hash: string;
  readonly profile?: string;
}): LedgerEntry => ({
  browser: args.browser ?? BROWSER,
  hash: args.hash,
  profile: args.profile ?? PROFILE,
  pushedAt: new Date(NOW.getTime() - args.ageMs),
});

type HashChoice = "none" | "other" | "parsed";

const resolveHash = (choice: HashChoice, parsed: ParsedNode): string | null => {
  if (choice === "none") {
    return null;
  }
  if (choice === "other") {
    return remoteStateHashKey(TITLE_OTHER, URL_OTHER, null);
  }
  return remoteStateHashKey(parsed.title, parsed.url, parsed.parentExternalId);
};

// --- In-memory applier mirroring the schema's applyWrites ---

interface ApplierState {
  readonly bookmarks: Map<string, Record<string, unknown>>;
  readonly collections: Map<string, Record<string, unknown>>;
  readonly mappings: Map<string, Record<string, unknown>>;
}

const isoToDate = (value: unknown): Date | null =>
  typeof value === "string" ? new Date(value) : null;

const dateToIso = (date: Date | null): string | null =>
  date === null ? null : date.toISOString();

/** Applies change-sets exactly like applyWrites: an upsert writes the
 * provided columns, a patch merges into an existing row, a patch on a
 * missing row is a no-op (Evolu update semantics). Throws on any unexpected
 * change shape and on a node id landing in both node tables. */
const applyChanges = (
  state: ApplierState,
  changes: TreeDiffResult["changes"]
): void => {
  for (const change of changes) {
    let rows: ApplierState["bookmarks"];
    if (change.kind === "update" && change.table === "mapping") {
      throw new Error(`applier does not know ${change.kind} ${change.table}`);
    }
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
  for (const id of state.bookmarks.keys()) {
    if (state.collections.has(id)) {
      throw new Error(`node id present in both tables: ${String(id)}`);
    }
  }
};

const rowsFromState = (state: ApplierState): CanonicalNode[] => [
  ...[...state.bookmarks.entries()].map(([id, values]) => ({
    deletedAt: isoToDate(values.deletedAt),
    id: id as CanonicalNode["id"],
    kind: "bookmark" as const,
    parentId: (values.parentId ?? null) as CanonicalNode["parentId"],
    title: (values.title ?? "") as string,
    url: (values.url ?? null) as string | null,
  })),
  ...[...state.collections.entries()].map(([id, values]) => ({
    deletedAt: isoToDate(values.deletedAt),
    id: id as CanonicalNode["id"],
    kind: "collection" as const,
    parentId: (values.parentId ?? null) as CanonicalNode["parentId"],
    title: (values.name ?? "") as string,
    url: null,
  })),
];

const mappingsFromState = (state: ApplierState): MappingRow[] =>
  [...state.mappings.entries()].map(([id, values]) => ({
    id: id as MappingRow["id"],
    key: (values.key ?? "") as string,
    lastPushedAt: isoToDate(values.lastPushedAt),
    lastPushedHash: (values.lastPushedHash ?? null) as string | null,
    lastSeenAt: isoToDate(values.lastSeenAt) ?? NOW,
    nodeId: values.nodeId as MappingRow["nodeId"],
    removedAt: isoToDate(values.removedAt),
  }));

// --- Scenario checking ---

const dump = (value: unknown): string => JSON.stringify(value);

const changeSummary = (changes: TreeDiffResult["changes"]): unknown[] =>
  changes.map((change) => ({ ...change }));

const applierStateFrom = (scenario: Scenario): ApplierState => ({
  bookmarks: new Map(
    scenario.canonical
      .filter((row) => row.kind === "bookmark")
      .map((row) => [
        row.id,
        {
          deletedAt: dateToIso(row.deletedAt),
          externalId: null,
          id: row.id,
          name: row.title,
          parentId: row.parentId,
          title: row.title,
          url: row.url,
        },
      ])
  ),
  collections: new Map(
    scenario.canonical
      .filter((row) => row.kind === "collection")
      .map((row) => [
        row.id,
        {
          deletedAt: dateToIso(row.deletedAt),
          id: row.id,
          name: row.title,
          parentId: row.parentId,
          title: row.title,
        },
      ])
  ),
  mappings: new Map(
    scenario.mappings.map((row) => [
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

const checkScenario = (scenario: Scenario): Violation | null => {
  const baseInput: TreeDiffInput = {
    browser: BROWSER,
    canonical: [...scenario.canonical],
    delta: scenario.delta,
    ledger: [...scenario.ledger],
    mappings: [...scenario.mappings],
    now: NOW,
    parsed: [...scenario.parsed],
    profile: PROFILE,
  };
  let runOne: TreeDiffResult;
  try {
    runOne = treeDiff(baseInput);
  } catch (error) {
    return {
      detail: `${dump(scenario)}\ntreeDiff threw on run one: ${String(error)}`,
      label: scenario.label,
    };
  }
  if (
    scenario.expectRunOneChanges !== undefined &&
    runOne.changes.length !== scenario.expectRunOneChanges
  ) {
    return {
      detail: `${dump(scenario)}\nrun one emitted ${String(
        runOne.changes.length
      )} changes, expected ${String(scenario.expectRunOneChanges)}: ${dump(
        changeSummary(runOne.changes)
      )}`,
      label: scenario.label,
    };
  }
  const state = applierStateFrom(scenario);
  try {
    applyChanges(state, runOne.changes);
    const runTwo = treeDiff({
      ...baseInput,
      canonical: rowsFromState(state),
      mappings: mappingsFromState(state),
    });
    if (runTwo.changes.length === 0) {
      return null;
    }
    return {
      detail: `${dump(scenario)}\nrun-one changes: ${dump(
        changeSummary(runOne.changes)
      )}\nrun-two changes (must be empty): ${dump(
        changeSummary(runTwo.changes)
      )}`,
      label: scenario.label,
    };
  } catch (error) {
    return {
      detail: `${dump(scenario)}\nrun-one changes: ${dump(
        changeSummary(runOne.changes)
      )}\napplier threw: ${String(error)}`,
      label: scenario.label,
    };
  }
};

// --- Space A1: single node slot, full alphabets ---

// Parsed variants for one node at the root (parent null). Node kind is kept
// in step with the seeded row kind: a kind flip between runs would put one
// node id into both Evolu tables, which is a caller-side merge hazard the
// bound does not model (see the skill's scope limits).
const a1ParsedVariants = (): ParsedNode[] => {
  const variants: ParsedNode[] = [];
  for (const title of [TITLE_A, TITLE_B]) {
    for (const url of [URL_A, URL_B]) {
      for (const parentUnspecified of [false, true]) {
        variants.push(bookmark("b1", title, url, { parentUnspecified }));
      }
    }
    for (const parentUnspecified of [false, true]) {
      variants.push(collection("b1", title, { parentUnspecified }));
    }
  }
  return variants;
};

interface NodeStateSpec {
  readonly rowDeleted: Date | null;
  readonly rowKind: "bookmark" | "collection";
  readonly rowParentId: CanonicalNode["parentId"];
  readonly rowTitle: string;
  readonly rowUrl: string | null;
  readonly hash: HashChoice;
  readonly removedAt: Date | null;
}

const bookmarkRowStates = (): NodeStateSpec[] => {
  const specs: NodeStateSpec[] = [];
  for (const rowTitle of [TITLE_A, TITLE_B]) {
    for (const rowUrl of [URL_A, URL_OTHER]) {
      for (const rowDeleted of [null, TRASHED_AT]) {
        for (const hash of ["none", "parsed", "other"] as const) {
          for (const removedAt of [null, REMOVED_AT]) {
            specs.push({
              hash,
              removedAt,
              rowDeleted,
              rowKind: "bookmark",
              rowParentId: null,
              rowTitle,
              rowUrl,
            });
          }
        }
      }
    }
  }
  return specs;
};

const collectionRowStates = (): NodeStateSpec[] => {
  const specs: NodeStateSpec[] = [];
  for (const rowTitle of [TITLE_A, TITLE_B]) {
    for (const rowDeleted of [null, TRASHED_AT]) {
      for (const hash of ["none", "parsed", "other"] as const) {
        for (const removedAt of [null, REMOVED_AT]) {
          specs.push({
            hash,
            removedAt,
            rowDeleted,
            rowKind: "collection",
            rowParentId: null,
            rowTitle,
            rowUrl: null,
          });
        }
      }
    }
  }
  return specs;
};

const assembleMappedNode = (
  spec: NodeStateSpec,
  parsed: ParsedNode,
  externalId: string
): { canonical: CanonicalNode[]; mappings: MappingRow[] } => ({
  canonical: [
    canonicalRow({
      deletedAt: spec.rowDeleted,
      id: mintNodeId(keyOf(externalId)),
      kind: spec.rowKind,
      parentId: spec.rowParentId,
      title: spec.rowTitle,
      url: spec.rowUrl,
    }),
  ],
  mappings: [
    mappingRow({
      externalId,
      hash: resolveHash(spec.hash, parsed),
      nodeId: mintNodeId(keyOf(externalId)),
      removedAt: spec.removedAt,
    }),
  ],
});

const ledgerVariantsFor = (parsed: ParsedNode): LedgerEntry[][] => {
  const content = contentHashKey(parsed.title, parsed.url);
  const remote = remoteStateHashKey(
    parsed.title,
    parsed.url,
    parsed.parentExternalId
  );
  return [
    [],
    [ledgerEntry({ ageMs: FRESH_AGE_MS, hash: content })],
    [ledgerEntry({ ageMs: FRESH_AGE_MS, hash: remote })],
    [ledgerEntry({ ageMs: STALE_AGE_MS, hash: content })],
    [ledgerEntry({ ageMs: STALE_AGE_MS, hash: remote })],
    [
      ledgerEntry({
        ageMs: FRESH_AGE_MS,
        browser: OTHER_BROWSER,
        hash: content,
      }),
    ],
  ];
};

const spaceA1 = function* spaceA1(): Generator<Scenario> {
  const states = {
    bookmark: bookmarkRowStates(),
    collection: collectionRowStates(),
  };
  for (const parsed of a1ParsedVariants()) {
    const rowStates =
      parsed.kind === "bookmark" ? states.bookmark : states.collection;
    const kinds = ["fresh", "orphan", "mapped"] as const;
    for (const stateKind of kinds) {
      for (const spec of stateKind === "mapped" ? rowStates : [null]) {
        for (const ledger of ledgerVariantsFor(parsed)) {
          for (const delta of [false, true]) {
            let assembled: {
              canonical: CanonicalNode[];
              mappings: MappingRow[];
            };
            if (stateKind === "fresh") {
              assembled = { canonical: [], mappings: [] };
            } else if (stateKind === "orphan") {
              assembled = {
                canonical: [
                  canonicalRow({
                    id: N_B1,
                    kind:
                      parsed.kind === "bookmark" ? "bookmark" : "collection",
                    title: TITLE_A,
                    url: parsed.kind === "bookmark" ? URL_A : null,
                  }),
                ],
                mappings: [],
              };
            } else {
              if (spec === null) {
                throw new Error("mapped state requires a row spec");
              }
              assembled = assembleMappedNode(spec, parsed, "b1");
            }
            yield {
              canonical: assembled.canonical,
              delta,
              label: `A1/${parsed.kind}:${parsed.title}:${parsed.url}:pu${String(
                parsed.parentUnspecified
              )}/${stateKind}${
                spec === null
                  ? ""
                  : `:${spec.rowTitle}:${String(spec.rowUrl)}:del${String(
                      spec.rowDeleted !== null
                    )}:h${spec.hash}:rem${String(spec.removedAt !== null)}`
              }/ledger${String(ledger.length > 0)}/delta${String(delta)}`,
              ledger,
              mappings: assembled.mappings,
              parsed: [parsed],
            };
          }
        }
      }
    }
  }
};

// --- Space A1b: mapped node missing from the parsed tree (trash pass) ---

const spaceA1b = function* spaceA1b(): Generator<Scenario> {
  for (const delta of [false, true]) {
    for (const rowTitle of [TITLE_A, TITLE_B]) {
      for (const rowDeleted of [null, TRASHED_AT]) {
        for (const hash of ["none", "other"] as const) {
          for (const removedAt of [null, REMOVED_AT]) {
            const row = canonicalRow({
              deletedAt: rowDeleted,
              id: N_B1,
              kind: "bookmark",
              title: rowTitle,
              url: URL_A,
            });
            const ledgerVariants: LedgerEntry[][] = [
              [],
              [
                ledgerEntry({
                  ageMs: FRESH_AGE_MS,
                  hash: contentHashKey(rowTitle, URL_A),
                }),
              ],
              [
                ledgerEntry({
                  ageMs: STALE_AGE_MS,
                  hash: contentHashKey(rowTitle, URL_A),
                }),
              ],
            ];
            for (const [ledgerIndex, ledger] of ledgerVariants.entries()) {
              yield {
                canonical: [row],
                delta,
                label: `A1b/t${rowTitle}:del${String(
                  rowDeleted !== null
                )}:h${hash}:rem${String(removedAt !== null)}/ledger${String(
                  ledgerIndex
                )}/delta${String(delta)}`,
                ledger,
                mappings: [
                  mappingRow({
                    externalId: "b1",
                    hash:
                      hash === "none"
                        ? null
                        : remoteStateHashKey(rowTitle, URL_A, null),
                    nodeId: N_B1,
                    removedAt,
                  }),
                ],
                parsed: [],
              };
            }
          }
        }
      }
    }
  }
};

// --- Space A2: bookmark b1 + collection f1 (parent relations, trash pass) ---

interface F1Context {
  readonly parsedF1: ParsedNode | null;
  readonly rowF1: CanonicalNode | null;
  readonly mappingF1: MappingRow | null;
}

const f1Contexts = (): F1Context[] => {
  const parsedF1 = collection("f1", "W");
  const rowF1 = canonicalRow({
    id: N_F1,
    kind: "collection",
    title: "W",
  });
  const mappingF1 = mappingRow({ externalId: "f1", nodeId: N_F1 });
  return [
    { mappingF1: null, parsedF1: null, rowF1: null },
    { mappingF1: null, parsedF1, rowF1: null },
    { mappingF1, parsedF1, rowF1 },
    { mappingF1, parsedF1: null, rowF1 },
    {
      mappingF1: mappingRow({
        externalId: "f1",
        nodeId: N_F1,
        removedAt: REMOVED_AT,
      }),
      parsedF1: null,
      rowF1: canonicalRow({
        deletedAt: TRASHED_AT,
        id: N_F1,
        kind: "collection",
        title: "W",
      }),
    },
  ];
};

const spaceA2 = function* spaceA2(): Generator<Scenario> {
  for (const f1 of f1Contexts()) {
    for (const title of [TITLE_A, TITLE_B]) {
      for (const url of [URL_A, URL_B]) {
        for (const parentExternalId of [null, "f1"]) {
          const parsedB1 = bookmark("b1", title, url, { parentExternalId });
          for (const rowTitle of [TITLE_A, TITLE_B]) {
            for (const rowParentId of [null, N_F1]) {
              for (const rowDeleted of [null, TRASHED_AT]) {
                for (const hash of ["none", "parsed", "other"] as const) {
                  for (const removedAt of [null, REMOVED_AT]) {
                    for (const ledger of [
                      [],
                      [
                        ledgerEntry({
                          ageMs: FRESH_AGE_MS,
                          hash: contentHashKey(title, url),
                        }),
                      ],
                    ]) {
                      const orders: ParsedNode[][] =
                        f1.parsedF1 === null
                          ? [[parsedB1]]
                          : [
                              [parsedB1, f1.parsedF1],
                              [f1.parsedF1, parsedB1],
                            ];
                      for (const [orderIndex, parsed] of orders.entries()) {
                        const spec: NodeStateSpec = {
                          hash,
                          removedAt,
                          rowDeleted,
                          rowKind: "bookmark",
                          rowParentId,
                          rowTitle,
                          rowUrl: URL_A,
                        };
                        const b1 = assembleMappedNode(spec, parsedB1, "b1");
                        const canonical = [...b1.canonical];
                        const mappings = [...b1.mappings];
                        if (f1.rowF1 !== null) {
                          canonical.push(f1.rowF1);
                        }
                        if (f1.mappingF1 !== null) {
                          mappings.push(f1.mappingF1);
                        }
                        yield {
                          canonical,
                          delta: false,
                          label: `A2/f1ctx${String(f1.parsedF1 === null ? 0 : 1)}${String(f1.mappingF1 === null ? 0 : 1)}:f1del${String(f1.rowF1?.deletedAt !== null && f1.rowF1 !== undefined)}/b1 t${title} u${url} p${String(parentExternalId)}/row t${rowTitle} p${String(rowParentId)} del${String(rowDeleted !== null)} h${hash} rem${String(removedAt !== null)}/ledger${String(ledger.length)}/order${String(orderIndex)}`,
                          ledger,
                          mappings,
                          parsed,
                        };
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
};

// --- Space B: two sibling bookmarks under root or a mapped collection ---

interface SiblingSpec {
  readonly canonical: CanonicalNode | null;
  readonly mapping: MappingRow | null;
  readonly parsed: ParsedNode;
}

const siblingStates = (
  externalId: string,
  nodeId: CanonicalNode["id"],
  title: string,
  url: string,
  parentExternalId: string | null
): SiblingSpec[] => {
  const parsed = bookmark(externalId, title, url, { parentExternalId });
  const liveRow = (rowTitle: string): CanonicalNode =>
    canonicalRow({
      id: nodeId,
      kind: "bookmark",
      parentId: parentExternalId === null ? null : N_F1,
      title: rowTitle,
      url,
    });
  const hash = remoteStateHashKey(title, url, parentExternalId);
  return [
    { canonical: null, mapping: null, parsed },
    {
      canonical: liveRow(title),
      mapping: mappingRow({
        externalId,
        hash,
        nodeId,
      }),
      parsed,
    },
    {
      canonical: liveRow(TITLE_OTHER),
      mapping: mappingRow({ externalId, hash, nodeId }),
      parsed,
    },
    {
      canonical: canonicalRow({
        deletedAt: TRASHED_AT,
        id: nodeId,
        kind: "bookmark",
        parentId: parentExternalId === null ? null : N_F1,
        title,
        url,
      }),
      mapping: mappingRow({ externalId, hash, nodeId }),
      parsed,
    },
    {
      canonical: liveRow(title),
      mapping: mappingRow({ externalId, nodeId }),
      parsed,
    },
  ];
};

const spaceB = function* spaceB(): Generator<Scenario> {
  for (const inCollection of [false, true]) {
    const parsedF1 = inCollection ? collection("f1", "W") : null;
    const rowF1 = inCollection
      ? canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        })
      : null;
    const mappingF1 = inCollection
      ? mappingRow({ externalId: "f1", nodeId: N_F1 })
      : null;
    const parentExternalId = inCollection ? "f1" : null;
    const statesB1 = siblingStates(
      "b1",
      N_B1,
      TITLE_A,
      URL_A,
      parentExternalId
    );
    const statesB2 = siblingStates(
      "b2",
      N_B2,
      TITLE_B,
      URL_B,
      parentExternalId
    );
    for (const s1 of statesB1) {
      for (const s2 of statesB2) {
        for (const [orderIndex, first] of [s1, s2].entries()) {
          const second = first === s1 ? s2 : s1;
          const parsed = [first.parsed, second.parsed];
          if (parsedF1 !== null) {
            parsed.push(parsedF1);
          }
          const canonical = [s1.canonical, s2.canonical, rowF1].filter(
            (row): row is CanonicalNode => row !== null
          );
          const mappings = [s1.mapping, s2.mapping, mappingF1].filter(
            (row): row is MappingRow => row !== null
          );
          const b1Label =
            s1.canonical === null
              ? "fresh"
              : `${s1.canonical.title}:${s1.mapping === null || s1.mapping.lastPushedHash === null ? "h0" : "h1"}`;
          const b2Label =
            s2.canonical === null
              ? "fresh"
              : `${s2.canonical.title}:${s2.mapping === null || s2.mapping.lastPushedHash === null ? "h0" : "h1"}`;
          yield {
            canonical,
            delta: false,
            label: `B/coll${String(inCollection)}/b1 ${b1Label}/b2 ${b2Label}/order${String(orderIndex)}`,
            ledger: [],
            mappings,
            parsed,
          };
        }
      }
    }
  }
};

// --- Micro suite: adversarial shapes, pinned run-one counts ---

const microScenarios = (): Scenario[] => {
  const remoteB1 = remoteStateHashKey(TITLE_A, URL_A, null);
  const matchB1 = (): {
    canonical: CanonicalNode[];
    mappings: MappingRow[];
  } => ({
    canonical: [
      canonicalRow({
        id: N_B1,
        kind: "bookmark",
        title: TITLE_A,
        url: URL_A,
      }),
    ],
    mappings: [mappingRow({ externalId: "b1", hash: remoteB1, nodeId: N_B1 })],
  });
  const liveFxRow = canonicalRow({
    id: N_FX,
    kind: "bookmark",
    title: "Fx",
    url: URL_OTHER,
  });
  const scenarios: Scenario[] = [
    {
      canonical: [],
      delta: false,
      label: "M01-cycle-b1-f1",
      ledger: [],
      mappings: [],
      parsed: [
        bookmark("b1", TITLE_A, URL_A, { parentExternalId: "f1" }),
        { ...collection("f1", "W"), parentExternalId: "b1" },
      ],
    },
    {
      canonical: [],
      delta: false,
      label: "M02-self-parent",
      ledger: [],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "b1" })],
    },
    {
      canonical: [],
      delta: false,
      label: "M03-dangling-parent",
      ledger: [],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "fX" })],
    },
    {
      ...matchB1(),
      delta: false,
      label: "M04-mapped-dangling-parent",
      ledger: [],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "fX" })],
    },
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        }),
      ],
      delta: false,
      label: "M05-nested-mint-chain",
      ledger: [],
      mappings: [mappingRow({ externalId: "f1", nodeId: N_F1 })],
      parsed: [
        collection("f1", "W"),
        collection("f2", "Inner", { parentExternalId: "f1" }),
        bookmark("b1", TITLE_A, URL_A, { parentExternalId: "f2" }),
      ],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
        liveFxRow,
      ],
      delta: false,
      expectRunOneChanges: 1,
      label: "M06-cross-source-trash-scope",
      ledger: [],
      mappings: [
        mappingRow({ externalId: "b1", nodeId: N_B1 }),
        {
          ...mappingRow({ externalId: "fx1", nodeId: N_FX }),
          key: "firefox:Default:fx1",
        },
      ],
      parsed: [],
    },
    {
      canonical: [],
      delta: false,
      label: "M07-ledger-other-browser",
      ledger: [
        ledgerEntry({
          ageMs: FRESH_AGE_MS,
          browser: OTHER_BROWSER,
          hash: contentHashKey(TITLE_A, URL_A),
        }),
      ],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [],
      delta: false,
      label: "M08-ledger-other-profile",
      ledger: [
        ledgerEntry({
          ageMs: FRESH_AGE_MS,
          hash: contentHashKey(TITLE_A, URL_A),
          profile: "Other",
        }),
      ],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [],
      delta: false,
      expectRunOneChanges: 0,
      label: "M09-ttl-boundary-exact",
      ledger: [
        ledgerEntry({
          ageMs: SUPPRESSION_TTL_MS,
          hash: contentHashKey(TITLE_A, URL_A),
        }),
      ],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [],
      delta: false,
      label: "M10-ttl-plus-one",
      ledger: [
        ledgerEntry({
          ageMs: SUPPRESSION_TTL_MS + 1,
          hash: contentHashKey(TITLE_A, URL_A),
        }),
      ],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [
        canonicalRow({
          id: "n_orphan" as CanonicalNode["id"],
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 2,
      label: "M11-row-repair",
      ledger: [],
      mappings: [mappingRow({ externalId: "b1", nodeId: N_B1 })],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 1,
      label: "M12-unremove",
      ledger: [],
      mappings: [
        mappingRow({
          externalId: "b1",
          hash: remoteB1,
          nodeId: N_B1,
          removedAt: REMOVED_AT,
        }),
      ],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [
        canonicalRow({
          deletedAt: TRASHED_AT,
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 0,
      label: "M13-trashed-stale-echo",
      ledger: [],
      mappings: [
        mappingRow({ externalId: "b1", hash: remoteB1, nodeId: N_B1 }),
      ],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: "Edited",
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 0,
      label: "M14-stale-echo-desktop-wins",
      ledger: [],
      mappings: [
        mappingRow({ externalId: "b1", hash: remoteB1, nodeId: N_B1 }),
      ],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        }),
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          parentId: N_F1,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 1,
      label: "M15-trash-under-parsed-collection",
      ledger: [],
      mappings: [
        mappingRow({ externalId: "f1", nodeId: N_F1 }),
        mappingRow({ externalId: "b1", nodeId: N_B1 }),
      ],
      parsed: [collection("f1", "W")],
    },

    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
        canonicalRow({
          id: N_B2,
          kind: "bookmark",
          title: TITLE_B,
          url: URL_B,
        }),
      ],
      delta: false,
      expectRunOneChanges: 0,
      label: "M16-reorder-emits-nothing",
      ledger: [],
      mappings: [
        mappingRow({
          externalId: "b1",
          hash: remoteStateHashKey(TITLE_A, URL_A, null),
          nodeId: N_B1,
        }),
        mappingRow({
          externalId: "b2",
          hash: remoteStateHashKey(TITLE_B, URL_B, null),
          nodeId: N_B2,
        }),
      ],
      parsed: [
        bookmark("b1", TITLE_A, URL_A, { index: 1 }),
        bookmark("b2", TITLE_B, URL_B, { index: 0 }),
      ],
    },
    {
      canonical: [],
      delta: false,
      expectRunOneChanges: 0,
      label: "M17-separator-alone",
      ledger: [],
      mappings: [],
      parsed: [separator("sep-1")],
    },
    {
      canonical: [],
      delta: false,
      expectRunOneChanges: 4,
      label: "M18-separator-between-bookmarks",
      ledger: [],
      mappings: [],
      parsed: [
        bookmark("b1", TITLE_A, URL_A),
        separator("sep-1"),
        bookmark("b2", TITLE_B, URL_B, { index: 1 }),
      ],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 0,
      label: "M19-separator-id-spares-mapped-row",
      ledger: [],
      mappings: [mappingRow({ externalId: "b1", nodeId: N_B1 })],
      parsed: [separator("b1")],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 0,
      label: "M20-urlless-bookmark-spared",
      ledger: [],
      mappings: [mappingRow({ externalId: "b1", nodeId: N_B1 })],
      parsed: [
        parsedNode({
          externalId: "b1",
          kind: "bookmark",
          title: TITLE_A,
          url: null,
        }),
      ],
    },
    {
      canonical: [
        canonicalRow({
          deletedAt: TRASHED_AT,
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 1,
      label: "M21-trashed-removed-node-back",
      ledger: [],
      mappings: [
        mappingRow({
          externalId: "b1",
          hash: remoteB1,
          nodeId: N_B1,
          removedAt: REMOVED_AT,
        }),
      ],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [liveFxRow],
      delta: false,
      label: "M22-mint-under-mapped-collection",
      ledger: [],
      mappings: [mappingRow({ externalId: "fx1", nodeId: N_FX })],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "fx1" })],
    },
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        }),
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          parentId: N_F1,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: true,
      expectRunOneChanges: 2,
      label: "M23-delta-parentUnspecified-deep",
      ledger: [],
      mappings: [
        mappingRow({ externalId: "f1", nodeId: N_F1 }),
        mappingRow({ externalId: "b1", nodeId: N_B1 }),
      ],
      parsed: [
        {
          ...bookmark("b1", TITLE_B, URL_A),
          parentUnspecified: true,
        },
      ],
    },
    {
      canonical: [],
      delta: false,
      label: "M24-empty",
      ledger: [],
      mappings: [],
      parsed: [],
    },
    {
      canonical: [],
      delta: true,
      label: "M25-empty-delta",
      ledger: [],
      mappings: [],
      parsed: [],
    },
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        }),
      ],
      delta: false,
      expectRunOneChanges: 0,
      label: "M26-collection-trash-ledger-guard",
      ledger: [
        ledgerEntry({
          ageMs: FRESH_AGE_MS,
          hash: contentHashKey("W", null),
        }),
      ],
      mappings: [mappingRow({ externalId: "f1", nodeId: N_F1 })],
      parsed: [],
    },
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        }),
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: false,
      expectRunOneChanges: 1,
      label: "M27-collection-trash",
      ledger: [],
      mappings: [mappingRow({ externalId: "f1", nodeId: N_F1 })],
      parsed: [],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
        canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        }),
      ],
      delta: false,
      expectRunOneChanges: 2,
      label: "M28-parent-move-emits",
      ledger: [],
      mappings: [
        mappingRow({ externalId: "b1", nodeId: N_B1 }),
        mappingRow({ externalId: "f1", nodeId: N_F1 }),
      ],
      parsed: [
        bookmark("b1", TITLE_A, URL_A, { parentExternalId: "f1" }),
        collection("f1", "W"),
      ],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          title: TITLE_A,
          url: URL_A,
        }),
        canonicalRow({
          id: N_F1,
          kind: "collection",
          title: "W",
        }),
      ],
      delta: false,
      expectRunOneChanges: 0,
      label: "M29-parent-move-stale-echo",
      ledger: [],
      mappings: [
        mappingRow({
          externalId: "b1",
          hash: remoteStateHashKey(TITLE_A, URL_A, "f1"),
          nodeId: N_B1,
        }),
        mappingRow({ externalId: "f1", nodeId: N_F1 }),
      ],
      parsed: [
        bookmark("b1", TITLE_A, URL_A, { parentExternalId: "f1" }),
        collection("f1", "W"),
      ],
    },
  ];
  return scenarios;
};

const spaceMicro = function* spaceMicro(): Generator<Scenario> {
  for (const scenario of microScenarios()) {
    yield scenario;
  }
};

// --- Known violations: duplicate external ids (documented finding) ---
//
// treeDiff processes every entry of `parsed`, but its bookkeeping maps
// (mappingById, inRun, parsedByExternalId) assume at most one entry per
// external id: with the same id listed twice the two entries race against
// the stale in-run hash read, and run two re-accepts stale content. Callers
// cannot produce that input today (delta batches collapse per id; parsers
// read unique browser-native ids), so these stay pinned as findings, outside
// the idempotence bound. A defensive fix in treeDiff flips the assertions.

interface KnownViolation {
  readonly scenario: Omit<Scenario, "delta" | "label">;
  readonly title: string;
}

const knownViolations = (): KnownViolation[] => [
  {
    scenario: {
      canonical: [],
      ledger: [],
      mappings: [],
      parsed: [
        bookmark("b1", TITLE_A, URL_A),
        bookmark("b1", TITLE_B, URL_B, { index: 1 }),
      ],
    },
    title: "duplicate external id, different content",
  },
  {
    scenario: {
      canonical: [],
      ledger: [],
      mappings: [],
      parsed: [
        bookmark("b1", TITLE_A, URL_A),
        bookmark("b1", TITLE_B, URL_B, {
          index: 1,
          parentExternalId: "fX",
        }),
      ],
    },
    title: "duplicate external id, different content and parent",
  },
];

const checkKnownViolations = (violations: KnownViolation[]): void => {
  for (const { scenario, title } of violations) {
    const baseInput: TreeDiffInput = {
      browser: BROWSER,
      canonical: [...scenario.canonical],
      delta: false,
      ledger: [...scenario.ledger],
      mappings: [...scenario.mappings],
      now: NOW,
      parsed: [...scenario.parsed],
      profile: PROFILE,
    };
    const runOne = treeDiff(baseInput);
    const state = applierStateFrom({
      canonical: scenario.canonical,
      delta: false,
      label: title,
      ledger: scenario.ledger,
      mappings: scenario.mappings,
      parsed: scenario.parsed,
    });
    applyChanges(state, runOne.changes);
    const runTwo = treeDiff({
      ...baseInput,
      canonical: rowsFromState(state),
      mappings: mappingsFromState(state),
    });
    if (runTwo.changes.length === 0) {
      console.log(
        `known violation "${title}" now satisfies the property — promote it into the micro suite and drop the unique-external-id assumption`
      );
      process.exitCode = 1;
      continue;
    }
    console.log(
      `known violation pinned: ${title} (run two emits ${String(runTwo.changes.length)} changes)`
    );
  }
};

// --- Runner ---

const spaces = [
  { name: "A1 single-node", scenarios: spaceA1() },
  { name: "A1b missing-node trash", scenarios: spaceA1b() },
  { name: "A2 bookmark+collection", scenarios: spaceA2() },
  { name: "B sibling pair", scenarios: spaceB() },
  { name: "micro adversarial", scenarios: spaceMicro() },
];

const main = (): void => {
  console.log(
    "verify-treediff-idempotence: apply run one, re-run with same inputs, expect zero changes"
  );
  let total = 0;
  const violations: Violation[] = [];
  const startedAt = performance.now();
  for (const space of spaces) {
    let count = 0;
    const spaceStartedAt = performance.now();
    for (const scenario of space.scenarios) {
      count += 1;
      total += 1;
      const violation = checkScenario(scenario);
      if (violation !== null && violations.length < MAX_REPORTED) {
        violations.push(violation);
      }
    }
    console.log(
      `${space.name}: ${String(count)} scenarios in ${String(
        Math.round(performance.now() - spaceStartedAt)
      )}ms`
    );
  }
  checkKnownViolations(knownViolations());
  const elapsed = (performance.now() - startedAt) / 1000;
  if (violations.length > 0) {
    console.log(
      `FAIL: ${String(total)} scenarios, ${String(
        violations.length
      )} shown (cap ${String(MAX_REPORTED)}) in ${String(elapsed.toFixed(1))}s`
    );
    for (const [index, violation] of violations.entries()) {
      console.log(`--- violation ${String(index + 1)}: ${violation.label}`);
      console.log(violation.detail);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `PASS: ${String(total)} scenarios in ${String(
      elapsed.toFixed(1)
    )}s — run two emitted zero changes for every scenario in the bound`
  );
};

main();
