// Pure tree diff between a freshly parsed browser tree and the canonical
// node store. Emits ready-to-commit LiveStore events and is twice-idempotent:
// feeding the materialized result back in yields zero commits.
import {
  SUPPRESSION_TTL_MS,
  contentHashKey,
  remoteStateHashKey,
} from "@bookmark/extension-protocol";
import { makeMappingId, mintNodeId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import type { LiveStoreEvent } from "@livestore/livestore";
import { generateKeyBetween } from "fractional-indexing";

import type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  ParsedNode,
  TreeDiffInput,
  TreeDiffResult,
} from "../types.ts";

export type {
  CanonicalNode,
  LedgerEntry,
  MappingRow,
  ParsedNode,
  TreeDiffInput,
  TreeDiffResult,
} from "../types.ts";

type Commit = LiveStoreEvent.Input.Decoded;

interface ReconcileState {
  readonly canonicalById: Map<string, CanonicalNode>;
  /** nodeId → external id under the current source (hash comparison for
   * parent-unspecified delta nodes). */
  readonly externalIdByNodeId: Map<string, string>;
  readonly ledgerForSource: LedgerEntry[];
  readonly mappingById: Map<string, MappingRow>;
  readonly mappingIdPrefix: string;
  readonly now: Date;
  readonly parsedByExternalId: Map<string, ParsedNode>;
  // shadow canonical state updated as events are emitted, so sibling order
  // keys stay ascending and freshly minted parents resolve for their children
  readonly shadow: Map<string, CanonicalNode>;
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
 * minted parent is registered before its children resolve their parentId and
 * inherit ascending order keys.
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
  mintedNodeIds: Map<string, string>
): string | null => {
  if (parentExternalId === null) {
    return null;
  }
  const mapping = state.mappingById.get(
    makeMappingId(browser, profile, parentExternalId)
  );
  if (mapping !== undefined) {
    return mapping.nodeId;
  }
  return mintedNodeIds.get(parentExternalId) ?? null;
};

const canonicalFromParsed = (
  nodeId: string,
  parsed: ParsedNode,
  parentId: string | null,
  orderKey: string
): CanonicalNode => ({
  deletedAt: null,
  id: nodeId,
  kind: parsed.kind,
  orderKey,
  parentId,
  title: parsed.title,
  url: parsed.url,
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
const contentDiffers = (canonical: CanonicalNode, node: ParsedNode): boolean =>
  canonical.deletedAt !== null ||
  canonical.kind !== node.kind ||
  canonical.title !== node.title ||
  canonical.url !== node.url;

interface ReconcileArgs {
  readonly browser: string;
  readonly commits: Commit[];
  readonly mappingId: string;
  readonly mintedNodeIds: Map<string, string>;
  readonly nowMs: number;
  readonly parsedParentId: string | null;
  readonly prevKeyByParent: Map<string | null, string>;
  readonly prevKey: string | null;
  readonly profile: string;
  readonly state: ReconcileState;
  readonly node: ParsedNode;
}

/** First sighting: mint node id + mapping (hash-seeded) + node row. */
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
  const nodeId = mintNodeId(args.mappingId);
  const orderKey = generateKeyBetween(args.prevKey, null);
  args.commits.push(
    events.mappingUpserted({
      // Seeds "last known remote state" (content + parent): a later report
      // of exactly this state is a stale echo of what we ingested/minted,
      // not a browser-side edit (three-way rule, see remoteStateHashKey).
      lastPushedAt: null,
      lastPushedHash: remoteStateHashKey(
        args.node.title,
        args.node.url,
        args.node.parentExternalId
      ),
      lastSeenAt: args.state.now,
      mappingId: args.mappingId,
      nodeId,
      removedAt: null,
    }),
    events.nodeUpserted({
      externalId: args.node.externalId,
      happenedAt: args.state.now,
      kind: args.node.kind,
      nodeId,
      orderKey,
      originClientId: null,
      parentId: args.parsedParentId,
      sourceBrowser: args.browser,
      sourceProfile: args.profile,
      title: args.node.title,
      url: args.node.url,
    })
  );
  args.mintedNodeIds.set(args.node.externalId, nodeId);
  args.state.shadow.set(
    nodeId,
    canonicalFromParsed(nodeId, args.node, args.parsedParentId, orderKey)
  );
  args.prevKeyByParent.set(args.parsedParentId, orderKey);
  return false;
};

/**
 * Mapping without a canonical row (crash mid-ingest): repair the row and
 * seed the mapping's remote-state hash in the same breath.
 */
const emitRowRepair = (args: ReconcileArgs, mapping: MappingRow): void => {
  const orderKey = generateKeyBetween(args.prevKey, null);
  args.commits.push(
    events.nodeUpserted({
      externalId: args.node.externalId,
      happenedAt: args.state.now,
      kind: args.node.kind,
      nodeId: mapping.nodeId,
      orderKey,
      originClientId: null,
      parentId: args.parsedParentId,
      sourceBrowser: args.browser,
      sourceProfile: args.profile,
      title: args.node.title,
      url: args.node.url,
    }),
    events.mappingUpserted({
      lastPushedAt: mapping.lastPushedAt,
      lastPushedHash: remoteStateHashKey(
        args.node.title,
        args.node.url,
        args.node.parentExternalId
      ),
      lastSeenAt: args.state.now,
      mappingId: args.mappingId,
      nodeId: mapping.nodeId,
      removedAt: mapping.removedAt,
    })
  );
  args.state.shadow.set(
    mapping.nodeId,
    canonicalFromParsed(
      mapping.nodeId,
      args.node,
      args.parsedParentId,
      orderKey
    )
  );
  args.prevKeyByParent.set(args.parsedParentId, orderKey);
};

/**
 * Three-way conflict predicate: the report matches the stored remote-state
 * hash while the canonical row differs (stale re-report — desktop wins), or
 * it matches a just-pushed echo still riding the in-memory ledger.
 */
const isStaleEcho = (
  args: ReconcileArgs,
  canonicalNode: CanonicalNode,
  node: ParsedNode,
  parentId: string | null,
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
  const { commits, node, state } = args;
  const { prevKey, prevKeyByParent } = args;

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
  const unRemoveEvent = () =>
    events.mappingUpserted({
      lastPushedAt: mapping.lastPushedAt,
      lastPushedHash: mapping.lastPushedHash,
      lastSeenAt: state.now,
      mappingId: args.mappingId,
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
      commits.push(unRemoveEvent());
    }
    prevKeyByParent.set(parentId, canonicalNode.orderKey);
    return true;
  }

  const contentChanged = contentDiffers(canonicalNode, node);
  // Fractional keys sort lexicographically, so keeping the canonical key is
  // valid exactly when it places the node after the already-placed sibling.
  const keyReusable =
    canonicalNode.parentId === parentId &&
    (prevKey === null || canonicalNode.orderKey > prevKey);
  let { orderKey } = canonicalNode;
  if (!parentUnspecified && !keyReusable) {
    orderKey = generateKeyBetween(prevKey, null);
  }

  // Only emitted when the canonical row actually changed: lastPushedAt stays
  // (this is not a push), and a pending un-remove rides along (the node is
  // visibly back in the browser).
  const refreshMapping = () =>
    events.mappingUpserted({
      lastPushedAt: mapping.lastPushedAt,
      lastPushedHash: parsedHash,
      lastSeenAt: state.now,
      mappingId: args.mappingId,
      nodeId: mapping.nodeId,
      removedAt: null,
    });

  if (contentChanged) {
    commits.push(
      events.nodeUpserted({
        externalId: node.externalId,
        happenedAt: state.now,
        kind: node.kind,
        nodeId: mapping.nodeId,
        orderKey,
        originClientId: null,
        parentId,
        sourceBrowser: args.browser,
        sourceProfile: args.profile,
        title: node.title,
        url: node.url,
      }),
      refreshMapping()
    );
  } else if (
    !parentUnspecified &&
    (canonicalNode.parentId !== parentId || orderKey !== canonicalNode.orderKey)
  ) {
    commits.push(
      events.nodeMoved({
        happenedAt: state.now,
        nodeId: mapping.nodeId,
        orderKey,
        parentId,
      }),
      refreshMapping()
    );
  } else if (mapping.removedAt !== null) {
    // No content/position change; just persist the un-remove.
    commits.push(unRemoveEvent());
  }
  state.shadow.set(
    mapping.nodeId,
    canonicalFromParsed(mapping.nodeId, node, parentId, orderKey)
  );
  prevKeyByParent.set(parentId, orderKey);
  return false;
};

const reconcileParsedNode = (
  state: ReconcileState,
  browser: string,
  profile: string,
  node: ParsedNode,
  mintedNodeIds: Map<string, string>,
  prevKeyByParent: Map<string | null, string>,
  commits: Commit[],
  nowMs: number
): boolean => {
  const mappingId = makeMappingId(browser, profile, node.externalId);
  const parsedParentId = resolveParentNodeId(
    state,
    browser,
    profile,
    node.parentExternalId,
    mintedNodeIds
  );
  const args: ReconcileArgs = {
    browser,
    commits,
    mappingId,
    mintedNodeIds,
    node,
    nowMs,
    parsedParentId,
    prevKey: prevKeyByParent.get(parsedParentId) ?? null,
    prevKeyByParent,
    profile,
    state,
  };
  const mapping = state.mappingById.get(mappingId);

  if (mapping === undefined) {
    return emitMint(args);
  }
  const canonicalNode = state.shadow.get(mapping.nodeId);
  if (canonicalNode === undefined) {
    emitRowRepair(args, mapping);
    return false;
  }
  return reconcileMappedNode(args, mapping, canonicalNode);
};

const trashMissingNodes = (
  state: ReconcileState,
  commits: Commit[],
  nowMs: number
): void => {
  for (const mapping of state.mappingById.values()) {
    if (!mapping.id.startsWith(state.mappingIdPrefix)) {
      continue;
    }
    const externalId = mapping.id.slice(state.mappingIdPrefix.length);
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
    commits.push(
      events.nodeTrashed({ happenedAt: state.now, nodeId: mapping.nodeId })
    );
  }
};

/**
 * Diffs a parsed browser tree against the canonical store.
 *
 * - new external nodes: mintNodeId + mappingUpserted (seeding the mapping's
 *   lastPushedHash with the parsed remote state) + nodeUpserted
 * - content changes: nodeUpserted (also restores trashed nodes) + a
 *   mappingUpserted refreshing lastPushedHash to the accepted state
 * - parent/order changes: nodeMoved (fractional-index order keys) + hash
 *   refresh
 * - nodes missing from the parsed tree: nodeTrashed, unless a recent ledger
 *   push of the same content (within SUPPRESSION_TTL_MS) explains the absence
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
 * Running the same inputs through again after materializing the first
 * result's commits produces zero commits (twice-idempotent).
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
  const externalIdByNodeId = new Map<string, string>();
  for (const mapping of mappings) {
    if (mapping.id.startsWith(`${browser}:${profile}:`)) {
      externalIdByNodeId.set(
        mapping.nodeId,
        mapping.id.slice(`${browser}:${profile}:`.length)
      );
    }
  }
  const state: ReconcileState = {
    canonicalById: new Map(canonical.map((node) => [node.id, node])),
    externalIdByNodeId,
    ledgerForSource: ledger.filter(
      (entry) => entry.browser === browser && entry.profile === profile
    ),
    mappingById: new Map(mappings.map((mapping) => [mapping.id, mapping])),
    mappingIdPrefix: `${browser}:${profile}:`,
    now,
    parsedByExternalId: new Map(parsed.map((node) => [node.externalId, node])),
    shadow: new Map(canonical.map((node) => [node.id, node])),
  };
  const mintedNodeIds = new Map<string, string>();
  const prevKeyByParent = new Map<string | null, string>();
  const commits: Commit[] = [];
  let suppressedCount = 0;

  for (const node of orderedParsedNodes(parsed, state.parsedByExternalId)) {
    const suppressed = reconcileParsedNode(
      state,
      browser,
      profile,
      node,
      mintedNodeIds,
      prevKeyByParent,
      commits,
      nowMs
    );
    if (suppressed) {
      suppressedCount += 1;
    }
  }
  if (delta === false) {
    trashMissingNodes(state, commits, nowMs);
  }
  return { commits, suppressedCount };
};
