// Bounded-exhaustive formal check of treeDiff twice-idempotence.
//
// Property: for every scenario in the generated space, running treeDiff,
// materializing its commits into (canonical rows, mappings), and running
// treeDiff again with the same parsed tree, ledger, and `now` emits zero
// commits. This is the twice-idempotence contract documented on `treeDiff`
// (packages/ingest/src/diff/index.ts), checked over an enumerated bound
// rather than hand-picked fixtures.
//
// The mirror materializer in this file mirrors the four event materializers
// in packages/schema/src/livestore/materializers.ts that treeDiff emits
// (v1.mappingUpserted, v1.nodeUpserted, v1.nodeMoved, v1.nodeTrashed).
// Any other event name throws — keep both files in step.
//
// Run: cd packages/ingest && bun run verify:treediff
import {
  SUPPRESSION_TTL_MS,
  contentHashKey,
  remoteStateHashKey,
} from "@bookmark/extension-protocol";
import { makeMappingId, mintNodeId } from "@bookmark/schema/ids";

import { treeDiff } from "../src/diff/index.ts";
import type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  NodeKind,
  ParsedNode,
  TreeDiffInput,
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
const KEY_A0 = "a0";
const KEY_A1 = "a1";
const KEY_ZZ = "a5";

const N_B1 = mintNodeId(makeMappingId(BROWSER, PROFILE, "b1"));
const N_B2 = mintNodeId(makeMappingId(BROWSER, PROFILE, "b2"));
const N_F1 = mintNodeId(makeMappingId(BROWSER, PROFILE, "f1"));
const N_FX = mintNodeId(makeMappingId(OTHER_BROWSER, PROFILE, "fx1"));

const MAX_REPORTED = 3;

interface DiffCommit {
  readonly args: Record<string, unknown>;
  readonly name: string;
}

interface Scenario {
  readonly canonical: readonly CanonicalNode[];
  readonly delta: boolean;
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
  readonly kind: NodeKind;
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

const separator = (
  externalId: string,
  title: string,
  overrides: Partial<
    Pick<ParsedNode, "index" | "parentExternalId" | "parentUnspecified">
  > = {}
): ParsedNode =>
  parsedNode({ externalId, kind: "separator", title, url: null, ...overrides });

const canonicalRow = (args: {
  readonly deletedAt?: Date | null;
  readonly id: string;
  readonly kind: NodeKind;
  readonly orderKey: string;
  readonly parentId?: string | null;
  readonly title: string;
  readonly url?: string | null;
}): CanonicalNode => ({
  deletedAt: args.deletedAt ?? null,
  id: args.id,
  kind: args.kind,
  orderKey: args.orderKey,
  parentId: args.parentId ?? null,
  title: args.title,
  url: args.url ?? null,
});

const mappingRow = (args: {
  readonly externalId: string;
  readonly hash?: string | null;
  readonly lastPushedAt?: Date | null;
  readonly nodeId: string;
  readonly removedAt?: Date | null;
}): MappingRow => ({
  id: makeMappingId(BROWSER, PROFILE, args.externalId),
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

// --- Mirror of materializers.ts for the events treeDiff emits ---

interface MirrorState {
  readonly canonical: Map<string, CanonicalNode>;
  readonly mappings: Map<string, MappingRow>;
}

const requireString = (args: Record<string, unknown>, key: string): string => {
  const value = args[key];
  if (typeof value !== "string") {
    throw new TypeError(`commit arg ${key} is not a string: ${String(value)}`);
  }
  return value;
};

const optionalString = (
  args: Record<string, unknown>,
  key: string
): string | null => {
  const value = args[key];
  if (value === null) {
    return null;
  }
  return requireString(args, key);
};

const optionalDate = (
  args: Record<string, unknown>,
  key: string
): Date | null => {
  const value = args[key];
  if (value === null) {
    return null;
  }
  if (!(value instanceof Date)) {
    throw new TypeError(`commit arg ${key} is not a Date: ${String(value)}`);
  }
  return value;
};

const requireKind = (args: Record<string, unknown>): NodeKind => {
  const value = requireString(args, "kind");
  if (value !== "bookmark" && value !== "collection" && value !== "separator") {
    throw new Error(`commit arg kind is not a NodeKind: ${value}`);
  }
  return value;
};

const upsertCanonical = (state: MirrorState, row: CanonicalNode): void => {
  state.canonical.set(row.id, row);
};

const materialize = (
  state: MirrorState,
  commits: readonly DiffCommit[]
): void => {
  for (const commit of commits) {
    const { args } = commit;
    if (commit.name === "v1.nodeUpserted") {
      upsertCanonical(state, {
        deletedAt: null,
        id: requireString(args, "nodeId"),
        kind: requireKind(args),
        orderKey: requireString(args, "orderKey"),
        parentId: optionalString(args, "parentId"),
        title: requireString(args, "title"),
        url: optionalString(args, "url"),
      });
      continue;
    }
    if (commit.name === "v1.nodeMoved") {
      const nodeId = requireString(args, "nodeId");
      const existing = state.canonical.get(nodeId);
      // SQLite UPDATE on a missing row is a no-op.
      if (existing === undefined) {
        continue;
      }
      upsertCanonical(state, {
        ...existing,
        deletedAt: null,
        orderKey: requireString(args, "orderKey"),
        parentId: optionalString(args, "parentId"),
      });
      continue;
    }
    if (commit.name === "v1.nodeTrashed") {
      const nodeId = requireString(args, "nodeId");
      const existing = state.canonical.get(nodeId);
      if (existing === undefined) {
        continue;
      }
      upsertCanonical(state, {
        ...existing,
        deletedAt: optionalDate(args, "happenedAt"),
      });
      continue;
    }
    if (commit.name === "v1.mappingUpserted") {
      const mappingId = requireString(args, "mappingId");
      state.mappings.set(mappingId, {
        id: mappingId,
        lastPushedAt: optionalDate(args, "lastPushedAt"),
        lastPushedHash: optionalString(args, "lastPushedHash"),
        lastSeenAt: optionalDate(args, "lastSeenAt") ?? NOW,
        nodeId: requireString(args, "nodeId"),
        removedAt: optionalDate(args, "removedAt"),
      });
      continue;
    }
    throw new Error(
      `mirror does not know event ${commit.name} — keep this materializer in step with packages/schema/src/livestore/materializers.ts`
    );
  }
};

// --- Scenario checking ---

const dump = (value: unknown): string => JSON.stringify(value);

const commitSummary = (commits: readonly DiffCommit[]): unknown[] =>
  commits.map((commit) => ({ args: commit.args, name: commit.name }));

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
  let runOneCommits: readonly DiffCommit[];
  try {
    runOneCommits = treeDiff(baseInput).commits as readonly DiffCommit[];
  } catch (error) {
    return {
      detail: `${dump(scenario)}\ntreeDiff threw on run one: ${String(error)}`,
      label: scenario.label,
    };
  }
  const state: MirrorState = {
    canonical: new Map(scenario.canonical.map((node) => [node.id, node])),
    mappings: new Map(
      scenario.mappings.map((mapping) => [mapping.id, mapping])
    ),
  };
  materialize(state, runOneCommits);
  let runTwoCommits: readonly DiffCommit[];
  try {
    runTwoCommits = treeDiff({
      ...baseInput,
      canonical: [...state.canonical.values()],
      mappings: [...state.mappings.values()],
    }).commits as readonly DiffCommit[];
  } catch (error) {
    return {
      detail: `${dump(scenario)}\nrun-one commits: ${dump(
        commitSummary(runOneCommits)
      )}\ntreeDiff threw on run two: ${String(error)}`,
      label: scenario.label,
    };
  }
  if (runTwoCommits.length === 0) {
    return null;
  }
  return {
    detail: `${dump(scenario)}\nrun-one commits: ${dump(
      commitSummary(runOneCommits)
    )}\nrun-two commits (must be empty): ${dump(commitSummary(runTwoCommits))}`,
    label: scenario.label,
  };
};

// --- Space A1: single node slot, full alphabets ---

// Parsed variants for one node at the root (parent null).
const a1ParsedVariants = (): ParsedNode[] => {
  const variants: ParsedNode[] = [];
  for (const title of [TITLE_A, TITLE_B]) {
    for (const url of [URL_A, URL_B]) {
      for (const parentUnspecified of [false, true]) {
        variants.push(bookmark("b1", title, url, { parentUnspecified }));
      }
    }
    for (const parentUnspecified of [false, true]) {
      variants.push(
        collection("b1", title, { parentUnspecified }),
        separator("b1", title, { parentUnspecified })
      );
    }
  }
  return variants;
};

interface NodeStateSpec {
  readonly rowDeleted: Date | null;
  readonly rowKind: NodeKind;
  readonly rowKey: string;
  readonly rowParentId: string | null;
  readonly rowTitle: string;
  readonly rowUrl: string;
  readonly hash: HashChoice;
  readonly removedAt: Date | null;
}

const a1NodeStates = (): (NodeStateSpec | "fresh" | "orphan")[] => [
  "fresh",
  "orphan",
  ...(() => {
    const specs: NodeStateSpec[] = [];
    for (const rowKind of ["bookmark", "collection"] as const) {
      for (const rowTitle of [TITLE_A, TITLE_B]) {
        for (const rowUrl of [URL_A, URL_OTHER]) {
          for (const rowKey of [KEY_A0, KEY_ZZ]) {
            for (const rowDeleted of [null, TRASHED_AT]) {
              for (const hash of ["none", "parsed", "other"] as const) {
                for (const removedAt of [null, REMOVED_AT]) {
                  specs.push({
                    hash,
                    removedAt,
                    rowDeleted,
                    rowKey,
                    rowKind,
                    rowParentId: null,
                    rowTitle,
                    rowUrl,
                  });
                }
              }
            }
          }
        }
      }
    }
    return specs;
  })(),
];

const assembleMappedNode = (
  spec: NodeStateSpec,
  parsed: ParsedNode,
  externalId: string
): { canonical: CanonicalNode[]; mappings: MappingRow[] } => ({
  canonical: [
    canonicalRow({
      deletedAt: spec.rowDeleted,
      id: mintNodeId(makeMappingId(BROWSER, PROFILE, externalId)),
      kind: spec.rowKind,
      orderKey: spec.rowKey,
      parentId: spec.rowParentId,
      title: spec.rowTitle,
      url: spec.rowUrl,
    }),
  ],
  mappings: [
    mappingRow({
      externalId,
      hash: resolveHash(spec.hash, parsed),
      nodeId: mintNodeId(makeMappingId(BROWSER, PROFILE, externalId)),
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
  const states = a1NodeStates();
  for (const parsed of a1ParsedVariants()) {
    for (const ledger of ledgerVariantsFor(parsed)) {
      for (const delta of [false, true]) {
        for (const state of states) {
          const label = `A1/${parsed.kind}:${parsed.title}:${parsed.url}:pu${String(
            parsed.parentUnspecified
          )}/${state === "fresh" || state === "orphan" ? state : `${state.rowKind}:${state.rowTitle}:${state.rowUrl}:${state.rowKey}:del${String(state.rowDeleted !== null)}:h${state.hash}:rem${String(state.removedAt !== null)}`}/ledger${String(ledger.length > 0)}/delta${String(delta)}`;
          let assembled: {
            canonical: CanonicalNode[];
            mappings: MappingRow[];
          };
          if (state === "fresh") {
            assembled = { canonical: [], mappings: [] };
          } else if (state === "orphan") {
            assembled = {
              canonical: [
                canonicalRow({
                  id: N_B1,
                  kind: "bookmark",
                  orderKey: KEY_A0,
                  title: TITLE_A,
                  url: URL_A,
                }),
              ],
              mappings: [],
            };
          } else {
            assembled = assembleMappedNode(state, parsed, "b1");
          }
          yield {
            canonical: assembled.canonical,
            delta,
            label,
            ledger,
            mappings: assembled.mappings,
            parsed: [parsed],
          };
        }
      }
    }
  }
};

// --- Space A1b: mapped node missing from the parsed tree (trash pass) ---

const spaceA1b = function* spaceA1b(): Generator<Scenario> {
  for (const delta of [false, true]) {
    for (const rowTitle of [TITLE_A, TITLE_B]) {
      for (const rowKey of [KEY_A0, KEY_ZZ]) {
        for (const rowDeleted of [null, TRASHED_AT]) {
          for (const hash of ["none", "other"] as const) {
            for (const removedAt of [null, REMOVED_AT]) {
              const row = canonicalRow({
                deletedAt: rowDeleted,
                id: N_B1,
                kind: "bookmark",
                orderKey: rowKey,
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
                  label: `A1b/t${rowTitle}:${rowKey}:del${String(
                    rowDeleted !== null
                  )}:h${hash}:rem${String(removedAt !== null)}/ledger${String(ledgerIndex)}/delta${String(delta)}`,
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
    orderKey: KEY_A0,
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
        orderKey: KEY_A0,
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
              for (const rowKey of [KEY_A0, KEY_ZZ]) {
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
                            rowKey,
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
                            label: `A2/f1ctx${f1.parsedF1 === null ? 0 : 1}${f1.mappingF1 === null ? 0 : 1}:f1del${String(f1.rowF1?.deletedAt !== null && f1.rowF1 !== undefined)}/b1 t${title} u${url} p${String(parentExternalId)}/row t${rowTitle} p${String(rowParentId)} k${rowKey} del${String(rowDeleted !== null)} h${hash} rem${String(removedAt !== null)}/ledger${String(ledger.length)}/order${String(orderIndex)}`,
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
  nodeId: string,
  title: string,
  url: string,
  matchKey: string,
  swapKey: string,
  parentId: string | null,
  parentExternalId: string | null
): SiblingSpec[] => {
  const parsed = bookmark(externalId, title, url, {
    index: matchKey === KEY_A1 ? 1 : 0,
    parentExternalId,
  });
  const liveRow = (key: string, rowTitle: string): CanonicalNode =>
    canonicalRow({
      id: nodeId,
      kind: "bookmark",
      orderKey: key,
      parentId,
      title: rowTitle,
      url,
    });
  const hash = remoteStateHashKey(title, url, parentExternalId);
  return [
    { canonical: null, mapping: null, parsed },
    {
      canonical: liveRow(matchKey, title),
      mapping: mappingRow({ externalId, hash, nodeId }),
      parsed,
    },
    {
      canonical: liveRow(matchKey, TITLE_OTHER),
      mapping: mappingRow({ externalId, hash, nodeId }),
      parsed,
    },
    {
      canonical: canonicalRow({
        deletedAt: TRASHED_AT,
        id: nodeId,
        kind: "bookmark",
        orderKey: matchKey,
        parentId,
        title,
        url,
      }),
      mapping: mappingRow({ externalId, hash, nodeId }),
      parsed,
    },
    {
      canonical: liveRow(swapKey, title),
      mapping: mappingRow({ externalId, hash, nodeId }),
      parsed,
    },
    {
      canonical: liveRow(matchKey, title),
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
          orderKey: KEY_A0,
          title: "W",
        })
      : null;
    const mappingF1 = inCollection
      ? mappingRow({ externalId: "f1", nodeId: N_F1 })
      : null;
    const parentExternalId = inCollection ? "f1" : null;
    const parentId = inCollection ? N_F1 : null;
    const statesB1 = siblingStates(
      "b1",
      N_B1,
      TITLE_A,
      URL_A,
      KEY_A0,
      KEY_A1,
      parentId,
      parentExternalId
    );
    const statesB2 = siblingStates(
      "b2",
      N_B2,
      TITLE_B,
      URL_B,
      KEY_A1,
      KEY_A0,
      parentId,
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
              : `${s1.canonical.orderKey}:${s1.canonical.title}:${s1.mapping === null || s1.mapping.lastPushedHash === null ? "h0" : "h1"}`;
          const b2Label =
            s2.canonical === null
              ? "fresh"
              : `${s2.canonical.orderKey}:${s2.canonical.title}:${s2.mapping === null || s2.mapping.lastPushedHash === null ? "h0" : "h1"}`;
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

// --- Micro suite: adversarial shapes ---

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
        orderKey: KEY_A0,
        title: TITLE_A,
        url: URL_A,
      }),
    ],
    mappings: [mappingRow({ externalId: "b1", hash: remoteB1, nodeId: N_B1 })],
  });
  const liveFxRow = canonicalRow({
    id: N_FX,
    kind: "bookmark",
    orderKey: KEY_A0,
    title: "Fx",
    url: URL_OTHER,
  });
  const scenarios: Omit<Scenario, "delta" | "label">[] = [
    {
      canonical: [],
      ledger: [],
      mappings: [],
      parsed: [
        bookmark("b1", TITLE_A, URL_A, { parentExternalId: "f1" }),
        { ...collection("f1", "W"), parentExternalId: "b1" },
      ],
    },
    {
      canonical: [],
      ledger: [],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "b1" })],
    },
    {
      canonical: [],
      ledger: [],
      mappings: [],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "fX" })],
    },
    {
      ...matchB1(),
      ledger: [],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "fX" })],
    },
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          orderKey: KEY_A0,
          title: "W",
        }),
      ],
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
          orderKey: KEY_A0,
          title: TITLE_A,
          url: URL_A,
        }),
        liveFxRow,
      ],
      ledger: [],
      mappings: [
        mappingRow({ externalId: "b1", nodeId: N_B1 }),
        mappingRow({ externalId: "fx1", nodeId: N_FX }),
      ],
      parsed: [],
    },
    {
      canonical: [],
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
          id: "n_orphan",
          kind: "bookmark",
          orderKey: KEY_A0,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      ledger: [],
      mappings: [mappingRow({ externalId: "b1", nodeId: N_B1 })],
      parsed: [bookmark("b1", TITLE_A, URL_A)],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          orderKey: KEY_A0,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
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
          orderKey: KEY_A0,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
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
          orderKey: KEY_A0,
          title: "Edited",
          url: URL_A,
        }),
      ],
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
          orderKey: KEY_A0,
          title: "W",
        }),
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          orderKey: KEY_A0,
          parentId: N_F1,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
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
          orderKey: KEY_ZZ,
          title: TITLE_A,
          url: URL_A,
        }),
        canonicalRow({
          id: N_B2,
          kind: "bookmark",
          orderKey: KEY_A0,
          title: TITLE_B,
          url: URL_B,
        }),
      ],
      ledger: [],
      mappings: [
        mappingRow({ externalId: "b1", nodeId: N_B1 }),
        mappingRow({ externalId: "b2", nodeId: N_B2 }),
      ],
      parsed: [
        bookmark("b1", TITLE_A, URL_A),
        bookmark("b2", TITLE_B, URL_B, { index: 1 }),
      ],
    },
    {
      canonical: [
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          orderKey: KEY_A0,
          title: "S",
          url: URL_A,
        }),
      ],
      ledger: [],
      mappings: [mappingRow({ externalId: "b1", nodeId: N_B1 })],
      parsed: [separator("b1", "S")],
    },
    {
      canonical: [
        canonicalRow({
          deletedAt: TRASHED_AT,
          id: N_B1,
          kind: "bookmark",
          orderKey: KEY_A0,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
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
      ledger: [],
      mappings: [mappingRow({ externalId: "fx1", nodeId: N_FX })],
      parsed: [bookmark("b1", TITLE_A, URL_A, { parentExternalId: "fx1" })],
    },
  ];
  const deltaScenarios: Scenario[] = [
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          orderKey: KEY_A0,
          title: "W",
        }),
        canonicalRow({
          id: N_B1,
          kind: "bookmark",
          orderKey: KEY_A0,
          parentId: N_F1,
          title: TITLE_A,
          url: URL_A,
        }),
      ],
      delta: true,
      label: "M-delta-pu-deep",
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
      label: "M-empty",
      ledger: [],
      mappings: [],
      parsed: [],
    },
    {
      canonical: [],
      delta: true,
      label: "M-empty-delta",
      ledger: [],
      mappings: [],
      parsed: [],
    },
    {
      canonical: [
        canonicalRow({
          id: N_F1,
          kind: "collection",
          orderKey: KEY_A0,
          title: "W",
        }),
      ],
      delta: false,
      label: "M-f1-trash-ledger-guard",
      ledger: [
        ledgerEntry({
          ageMs: FRESH_AGE_MS,
          hash: contentHashKey("W", null),
        }),
      ],
      mappings: [mappingRow({ externalId: "f1", nodeId: N_F1 })],
      parsed: [],
    },
  ];
  return [
    ...scenarios.map((scenario, index) => ({
      ...scenario,
      delta: false,
      label: `M${String(index + 1).padStart(2, "0")}`,
    })),
    ...deltaScenarios,
  ];
};

const spaceMicro = function* spaceMicro(): Generator<Scenario> {
  for (const scenario of microScenarios()) {
    for (const delta of [scenario.delta]) {
      yield { ...scenario, delta };
    }
  }
};

// --- Known violations: duplicate external ids (documented finding) ---
//
// treeDiff processes every entry of `parsed`, but its bookkeeping maps
// (mappingById, parsedByExternalId) assume at most one entry per external id:
// with the same id listed twice the two entries race against a stale
// in-run hash read and run two emits commits. Callers here cannot produce
// that input today (delta batches collapse per id; parsers read unique
// browser-native ids), so these stay pinned as findings, outside the
// idempotence bound. A defensive fix in treeDiff flips the assertions below.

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
    title: "duplicate external id, different content (M05)",
  },
  {
    scenario: {
      canonical: [],
      ledger: [],
      mappings: [],
      parsed: [
        bookmark("b1", TITLE_A, URL_A),
        bookmark("b1", TITLE_A, URL_A, { index: 1 }),
      ],
    },
    title: "duplicate external id, same content, different indexes (M06)",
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
    const state: MirrorState = {
      canonical: new Map(scenario.canonical.map((node) => [node.id, node])),
      mappings: new Map(scenario.mappings.map((row) => [row.id, row])),
    };
    materialize(state, runOne.commits as readonly DiffCommit[]);
    const runTwo = treeDiff({
      ...baseInput,
      canonical: [...state.canonical.values()],
      mappings: [...state.mappings.values()],
    });
    if (runTwo.commits.length === 0) {
      console.log(
        `known violation "${title}" now satisfies the property — promote it into the micro suite and drop the unique-external-id assumption`
      );
      process.exitCode = 1;
      continue;
    }
    console.log(
      `known violation pinned: ${title} (run two emits ${String(runTwo.commits.length)} commits)`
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
    "verify-treediff-idempotence: materialize run one, re-run with same inputs, expect zero commits"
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
    )}s — run two emitted zero commits for every scenario in the bound`
  );
};

main();
