// Pure tree diff between a freshly parsed browser tree and the canonical
// bookmark/collection rows. Emits Evolu change-sets built by the schema
// package's write builders and is twice-idempotent: applying the changes
// and feeding the materialized state back in yields zero changes.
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
import type { MappingId, NodeId } from "@bookmark/schema/ids";
import {
  bookmarkPatch,
  bookmarkUpsert,
  collectionPatch,
  collectionUpsert,
  mappingUpsert,
} from "@bookmark/schema/writes";
import type { SchemaWrite, UpsertWrite } from "@bookmark/schema/writes";

import type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  ParsedNode,
  TreeDiffInput,
  TreeDiffResult,
} from "../types.ts";

export type {
  CanonicalKind,
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  NodeKind,
  ParsedNode,
  RowChange,
  TreeDiffInput,
  TreeDiffResult,
} from "../types.ts";

/**
 * The builder values' ISO date string type, derived from the authoritative
 * write builders instead of a direct evolu dependency in this package.
 */
type DateIso = UpsertWrite<"mapping">["values"]["lastSeenAt"] extends
  | (infer T)
  | null
  | undefined
  ? T
  : never;

type RowChange = SchemaWrite;

/**
 * A parsed node the diff can store: separators are skipped (no row, no
 * mapping) and bookmarks need a url — the bookmark table has no url-less
 * row, and parsers plus the sensor collapse never emit one.
 */
type IngestableNode =
  | (ParsedNode & { kind: "bookmark"; url: string })
  | (ParsedNode & { kind: "collection" });

const isIngestable = (node: ParsedNode): node is IngestableNode => {
  if (node.kind === "bookmark") {
    return node.url !== null;
  }
  return node.kind === "collection";
};

interface ReconcileState {
  readonly canonicalById: Map<string, CanonicalNode>;
  /** nodeId → external id under the current source (hash comparison for
   * parent-unspecified delta nodes). */
  readonly externalIdByNodeId: Map<string, string>;
  /**
   * Last reconciled in-run state per nodeId, overlaying `canonicalById` — a
   * repeated node id in one run races this overlay exactly as the old shadow
   * map did (see the pinned duplicate-externalId violations).
   */
  readonly inRun: Map<string, CanonicalNode>;
  readonly ledgerForSource: LedgerEntry[];
  readonly mappingById: Map<string, MappingRow>;
  readonly mappingIdPrefix: string;
  readonly now: Date;
  readonly parsedByExternalId: Map<string, ParsedNode>;
}

/** Depth of each parsed node (roots 0), tolerating cycles and dangling parents. */
const depthsFor = (
  parsedByExternalId: Map<string, ParsedNode>
): Map<string, number> => {
  const depths = new Map<string, number>();
  const resolve = (externalId: string, path: Set<string>): number => {
    const cached = depths.get(externalId);
    if (cached !== undefined) {
      return cached;
    }
    const node = parsedByExternalId.get(externalId);
    if (node === undefined || path.has(externalId)) {
      return 0;
    }
    path.add(externalId);
    const parentDepth =
      node.parentExternalId === null
        ? -1
        : resolve(node.parentExternalId, path);
    path.delete(externalId);
    const depth = parentDepth + 1;
    depths.set(externalId, depth);
    return depth;
  };
  for (const externalId of parsedByExternalId.keys()) {
    resolve(externalId, new Set());
  }
  return depths;
};

/**
 * Parents before children, siblings in parsed-index order. This guarantees a
 * minted parent is registered before its children resolve their parentId.
 */
const orderedParsedNodes = (
  parsed: ParsedNode[],
  parsedByExternalId: Map<string, ParsedNode>
): ParsedNode[] => {
  const depths = depthsFor(parsedByExternalId);
  return parsed
    .map((node, position) => ({
      depth: depths.get(node.externalId) ?? 0,
      node,
      position,
    }))
    .toSorted((a, b) => {
      if (a.depth !== b.depth) {
        return a.depth - b.depth;
      }
      const parentA = a.node.parentExternalId ?? "";
      const parentB = b.node.parentExternalId ?? "";
      if (parentA !== parentB) {
        return parentA < parentB ? -1 : 1;
      }
      if (a.node.index !== b.node.index) {
        return a.node.index - b.node.index;
      }
      return a.position - b.position;
    })
    .map((entry) => entry.node);
};

const resolveParentNodeId = (
  state: ReconcileState,
  browser: string,
  profile: string,
  parentExternalId: string | null,
  mintedNodeIds: Map<string, NodeId>
): NodeId | null => {
  if (parentExternalId === null) {
    return null;
  }
  const mapping = state.mappingById.get(
    mintMappingId(makeMappingKey(browser, profile, parentExternalId))
  );
  if (mapping !== undefined) {
    return mapping.nodeId;
  }
  return mintedNodeIds.get(parentExternalId) ?? null;
};

const toIso = (date: Date): DateIso => date.toISOString() as DateIso;

const canonicalFromParsed = (
  nodeId: NodeId,
  node: IngestableNode,
  parentId: NodeId | null
): CanonicalNode => ({
  deletedAt: null,
  id: nodeId,
  kind: node.kind,
  parentId,
  title: node.title,
  url: node.kind === "bookmark" ? node.url : null,
});

const suppressLedgerEntry = (
  state: ReconcileState,
  nowMs: number,
  hash: string
): boolean => {
  for (const entry of state.ledgerForSource) {
    if (entry.hash !== hash) {
      continue;
    }
    if (nowMs - entry.pushedAt.getTime() <= SUPPRESSION_TTL_MS) {
      return true;
    }
  }
  return false;
};

/** Whether the parsed content differs from the canonical row at all. */
const contentDiffers = (
  canonical: CanonicalNode,
  node: IngestableNode
): boolean =>
  canonical.deletedAt !== null ||
  canonical.kind !== node.kind ||
  canonical.title !== node.title ||
  canonical.url !== node.url;

interface ReconcileArgs {
  readonly browser: string;
  readonly changes: RowChange[];
  readonly mappingId: MappingId;
  readonly mappingKey: string;
  readonly mintedNodeIds: Map<string, NodeId>;
  readonly nowMs: number;
  readonly parsedParentId: NodeId | null;
  readonly profile: string;
  readonly state: ReconcileState;
  readonly node: IngestableNode;
}

/** Full ingest-owned row write into the parsed kind's table. Mapped
 * reconciles pass the resolved parent (delta nodes keep their canonical
 * one); mints and repairs resolve it from the parsed tree. */
const rowUpsertFor = (
  args: ReconcileArgs,
  nodeId: NodeId,
  parentId: NodeId | null = args.parsedParentId
): RowChange => {
  if (args.node.kind === "collection") {
    return collectionUpsert(nodeId, {
      deletedAt: null,
      externalId: args.node.externalId,
      name: args.node.title,
      originClientId: null,
      parentId,
      sourceBrowser: args.browser,
      sourceProfile: args.profile,
    });
  }
  return bookmarkUpsert(nodeId, {
    deletedAt: null,
    externalId: args.node.externalId,
    originClientId: null,
    parentId,
    sourceBrowser: args.browser,
    sourceProfile: args.profile,
    title: args.node.title,
    url: args.node.url,
  });
};

/** First sighting: mint node id + mapping (hash-seeded) + row. */
const emitMint = (args: ReconcileArgs): boolean => {
  // Ledger suppression applies to created bookmarks only.
  if (
    args.node.kind === "bookmark" &&
    suppressLedgerEntry(
      args.state,
      args.nowMs,
      contentHashKey(args.node.title, args.node.url)
    )
  ) {
    return true;
  }
  const nodeId = mintNodeId(args.mappingKey);
  args.changes.push(
    mappingUpsert(args.mappingId, {
      key: args.mappingKey,
      lastPushedAt: null,
      // Seeds "last known remote state" (content + parent): a later report
      // of exactly this state is a stale echo of what we ingested/minted,
      // not a browser-side edit (three-way rule, see remoteStateHashKey).
      lastPushedHash: remoteStateHashKey(
        args.node.title,
        args.node.url,
        args.node.parentExternalId
      ),
      lastSeenAt: toIso(args.state.now),
      nodeId,
      removedAt: null,
    }),
    rowUpsertFor(args, nodeId)
  );
  args.mintedNodeIds.set(args.node.externalId, nodeId);
  args.state.inRun.set(
    nodeId,
    canonicalFromParsed(nodeId, args.node, args.parsedParentId)
  );
  return false;
};

/**
 * Mapping without a canonical row (crash mid-ingest): repair the row and
 * seed the mapping's remote-state hash in the same breath.
 */
const emitRowRepair = (args: ReconcileArgs, mapping: MappingRow): void => {
  args.changes.push(
    rowUpsertFor(args, mapping.nodeId),
    mappingUpsert(args.mappingId, {
      key: args.mappingKey,
      lastPushedAt:
        mapping.lastPushedAt === null ? null : toIso(mapping.lastPushedAt),
      lastPushedHash: remoteStateHashKey(
        args.node.title,
        args.node.url,
        args.node.parentExternalId
      ),
      lastSeenAt: toIso(args.state.now),
      nodeId: mapping.nodeId,
      removedAt: mapping.removedAt === null ? null : toIso(mapping.removedAt),
    })
  );
  args.state.inRun.set(
    mapping.nodeId,
    canonicalFromParsed(mapping.nodeId, args.node, args.parsedParentId)
  );
};

/**
 * Three-way conflict predicate: the report matches the stored remote-state
 * hash while the canonical row differs (stale re-report — desktop wins), or
 * it matches a just-pushed echo still riding the in-memory ledger.
 */
const isStaleEcho = (
  args: ReconcileArgs,
  canonicalNode: CanonicalNode,
  node: IngestableNode,
  parentId: NodeId | null,
  parsedHash: string,
  remoteUnchanged: boolean
): boolean => {
  const contentDiffersFromCanonical = contentDiffers(canonicalNode, node);
  if (remoteUnchanged) {
    return contentDiffersFromCanonical || canonicalNode.parentId !== parentId;
  }
  return (
    contentDiffersFromCanonical &&
    suppressLedgerEntry(args.state, args.nowMs, parsedHash)
  );
};

const reconcileMappedNode = (
  args: ReconcileArgs,
  mapping: MappingRow,
  canonicalNode: CanonicalNode
): boolean => {
  const { changes, node, state } = args;

  // Delta `updated` ops carry no parent field: the canonical parent is
  // unchanged by definition, and such nodes are never repositioned.
  const parentUnspecified = node.parentUnspecified === true;
  const parentId = parentUnspecified
    ? canonicalNode.parentId
    : resolveParentNodeId(
        state,
        args.browser,
        args.profile,
        node.parentExternalId,
        args.mintedNodeIds
      );
  const parsedParentExternalId = parentUnspecified
    ? (state.externalIdByNodeId.get(canonicalNode.parentId ?? "") ?? null)
    : node.parentExternalId;
  const parsedHash = remoteStateHashKey(
    node.title,
    node.url,
    parsedParentExternalId
  );
  const remoteUnchanged =
    mapping.lastPushedHash !== null && parsedHash === mapping.lastPushedHash;

  // The node was removed earlier but is visibly back in the browser.
  const unRemove = mappingUpsert(args.mappingId, {
    key: args.mappingKey,
    lastPushedAt:
      mapping.lastPushedAt === null ? null : toIso(mapping.lastPushedAt),
    lastPushedHash: mapping.lastPushedHash,
    lastSeenAt: toIso(state.now),
    nodeId: mapping.nodeId,
    removedAt: null,
  });

  // Stale re-report of the last state we know the browser has (content or
  // parent matches the stored hash while the canonical row moved on): the
  // newer desktop state wins, the report is dropped. Our own in-flight push
  // echoing back before its ack lands suppresses the same way.
  if (
    isStaleEcho(
      args,
      canonicalNode,
      node,
      parentId,
      parsedHash,
      remoteUnchanged
    )
  ) {
    if (mapping.removedAt !== null) {
      changes.push(unRemove);
    }
    state.inRun.set(
      mapping.nodeId,
      canonicalFromParsed(mapping.nodeId, node, parentId)
    );
    return true;
  }

  const contentChanged = contentDiffers(canonicalNode, node);

  // Only emitted when the canonical row actually changed: lastPushedAt stays
  // (this is not a push), and a pending un-remove rides along (the node is
  // visibly back in the browser).
  const refreshMapping = mappingUpsert(args.mappingId, {
    key: args.mappingKey,
    lastPushedAt:
      mapping.lastPushedAt === null ? null : toIso(mapping.lastPushedAt),
    lastPushedHash: parsedHash,
    lastSeenAt: toIso(state.now),
    nodeId: mapping.nodeId,
    removedAt: null,
  });

  if (contentChanged) {
    changes.push(rowUpsertFor(args, mapping.nodeId, parentId), refreshMapping);
  } else if (!parentUnspecified && canonicalNode.parentId !== parentId) {
    // A move is a parent change only; sibling order is not ingested.
    changes.push(
      canonicalNode.kind === "collection"
        ? collectionPatch(mapping.nodeId, { parentId })
        : bookmarkPatch(mapping.nodeId, { parentId }),
      refreshMapping
    );
  } else if (mapping.removedAt !== null) {
    // No content or parent change; just persist the un-remove.
    changes.push(unRemove);
  }
  state.inRun.set(
    mapping.nodeId,
    canonicalFromParsed(mapping.nodeId, node, parentId)
  );
  return false;
};

const reconcileParsedNode = (
  state: ReconcileState,
  browser: string,
  profile: string,
  node: IngestableNode,
  mintedNodeIds: Map<string, NodeId>,
  changes: RowChange[],
  nowMs: number
): boolean => {
  const mappingKey = makeMappingKey(browser, profile, node.externalId);
  const mappingId = mintMappingId(mappingKey);
  const parsedParentId = resolveParentNodeId(
    state,
    browser,
    profile,
    node.parentExternalId,
    mintedNodeIds
  );
  const args: ReconcileArgs = {
    browser,
    changes,
    mappingId,
    mappingKey,
    mintedNodeIds,
    node,
    nowMs,
    parsedParentId,
    profile,
    state,
  };
  const mapping = state.mappingById.get(mappingId);

  if (mapping === undefined) {
    return emitMint(args);
  }
  const canonicalNode =
    state.inRun.get(mapping.nodeId) ?? state.canonicalById.get(mapping.nodeId);
  if (canonicalNode === undefined) {
    emitRowRepair(args, mapping);
    return false;
  }
  return reconcileMappedNode(args, mapping, canonicalNode);
};

const trashMissingNodes = (
  state: ReconcileState,
  changes: RowChange[],
  nowMs: number
): void => {
  for (const mapping of state.mappingById.values()) {
    if (!mapping.key.startsWith(state.mappingIdPrefix)) {
      continue;
    }
    const externalId = mapping.key.slice(state.mappingIdPrefix.length);
    if (
      state.parsedByExternalId.has(externalId) ||
      mapping.removedAt !== null
    ) {
      continue;
    }
    const canonicalNode = state.canonicalById.get(mapping.nodeId);
    if (canonicalNode === undefined || canonicalNode.deletedAt !== null) {
      continue;
    }
    // A recent push of this content to the browser explains its absence
    // (the browser has not applied/parsed it yet) — do not trash it.
    if (
      suppressLedgerEntry(
        state,
        nowMs,
        contentHashKey(canonicalNode.title, canonicalNode.url)
      )
    ) {
      continue;
    }
    changes.push(
      canonicalNode.kind === "collection"
        ? collectionPatch(mapping.nodeId, { deletedAt: toIso(state.now) })
        : bookmarkPatch(mapping.nodeId, { deletedAt: toIso(state.now) })
    );
  }
};

/**
 * Diffs a parsed browser tree against the canonical store.
 *
 * - new external nodes: mintNodeId + mappingUpsert (seeding the mapping's
 *   lastPushedHash with the parsed remote state) + bookmark/collection upsert
 * - content changes (including a trashed row seen again): a full upsert plus
 *   a mappingUpsert refreshing lastPushedHash to the accepted state
 * - parent changes: bookmark/collection patch {parentId} + hash refresh (a
 *   move is a parent change only; sibling order is not ingested)
 * - nodes missing from the parsed tree: a deletedAt patch, unless a recent
 *   ledger push of the same content (within SUPPRESSION_TTL_MS) explains it
 * - separators (and url-less bookmarks): no row, no mapping, never trashed as
 *   "missing" via their own id — they occupy no mapping
 *
 * Three-way conflict rule (see `remoteStateHashKey`): when a source re-reports
 * the exact state stored in the mapping's lastPushedHash while the canonical
 * row differs, the report is a stale echo of our own state — the desktop edit
 * wins and nothing is committed. A report differing from both canonical state
 * and the stored hash is a real browser-side edit and is accepted
 * (last-writer-wins) with a hash refresh.
 *
 * With `delta: true` the parsed input is a partial change set (extension
 * sensor batches), so the missing-node trashing is skipped entirely —
 * callers trash explicitly removed nodes themselves. Delta `updated` nodes
 * set `parentUnspecified` and are never repositioned.
 *
 * Running the same inputs through again after applying the first result's
 * changes produces zero changes (twice-idempotent).
 */
export const treeDiff = (input: TreeDiffInput): TreeDiffResult => {
  const {
    browser,
    canonical,
    delta = false,
    ledger,
    mappings,
    now,
    parsed,
    profile,
  } = input;
  const nowMs = now.getTime();
  const mappingIdPrefix = `${browser}:${profile}:`;
  const externalIdByNodeId = new Map<string, string>();
  for (const mapping of mappings) {
    if (mapping.key.startsWith(mappingIdPrefix)) {
      externalIdByNodeId.set(
        mapping.nodeId,
        mapping.key.slice(mappingIdPrefix.length)
      );
    }
  }
  const parsedByExternalId = new Map(
    parsed.map((node) => [node.externalId, node])
  );
  const state: ReconcileState = {
    canonicalById: new Map(canonical.map((node) => [node.id, node])),
    externalIdByNodeId,
    inRun: new Map(),
    ledgerForSource: ledger.filter(
      (entry) => entry.browser === browser && entry.profile === profile
    ),
    mappingById: new Map(mappings.map((mapping) => [mapping.id, mapping])),
    mappingIdPrefix,
    now,
    parsedByExternalId,
  };
  const mintedNodeIds = new Map<string, NodeId>();
  const changes: RowChange[] = [];
  let suppressedCount = 0;

  for (const node of orderedParsedNodes(parsed, parsedByExternalId)) {
    if (!isIngestable(node)) {
      continue;
    }
    const suppressed = reconcileParsedNode(
      state,
      browser,
      profile,
      node,
      mintedNodeIds,
      changes,
      nowMs
    );
    if (suppressed) {
      suppressedCount += 1;
    }
  }
  if (delta === false) {
    trashMissingNodes(state, changes, nowMs);
  }
  return { changes, suppressedCount };
};
