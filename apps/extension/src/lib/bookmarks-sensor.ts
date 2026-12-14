import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type {
  Browser,
  SensorBatchMessage,
  SensorCreatedMessage,
} from "@bookmark/extension-protocol";
import type { Browser as WxtBrowser } from "wxt/browser";

import { DEBOUNCE_MAX_WAIT_MS, SNAPSHOT_CHUNK_SIZE } from "./constants.ts";

export interface BrowserBookmarkNode extends Pick<
  WxtBrowser.bookmarks.BookmarkTreeNode,
  "id" | "index" | "parentId" | "url"
> {
  readonly children?: readonly BrowserBookmarkNode[];
  readonly title?: string;
  readonly type?: string;
}

export type CancelTimer = () => void;

export interface DebounceScheduler {
  schedule: (delayMs: number, fire: () => void) => CancelTimer;
}

export interface SensorDeps {
  browser: () => Browser | null;
  browserClientId: () => string | null;
  chunkSize?: number;
  debounceMs: number;
  maxWaitMs?: number;
  newBatchId: () => string;
  onBatch: (batch: SensorBatchMessage) => void;
  scheduler: DebounceScheduler;
}

export interface SensorCore {
  clear: () => void;
  flush: () => SensorBatchMessage[];
  pushCreated: (ops: readonly SensorCreatedMessage[]) => void;
}

export interface ResolvedAncestors {
  readonly ancestors: SensorCreatedMessage[];
  readonly parentExternalId: string | null;
}

export const SYNTHETIC_ROOT_IDS: ReadonlySet<string> = new Set([
  "0",
  "root________",
]);

/**
 * Identifies browser-owned synthetic root containers (`"0"`, `"root________"`,
 * or any folderless root with `parentId === undefined && url === undefined`).
 */
export const isSyntheticRootNode = (
  node: Pick<BrowserBookmarkNode, "id" | "parentId" | "url">
): boolean =>
  SYNTHETIC_ROOT_IDS.has(node.id) ||
  (node.parentId === undefined && node.url === undefined);

/**
 * Flattens `browser.bookmarks.getTree()` into pre-order (parents before
 * children) SensorCreated ops, skipping synthetic root containers and
 * separators.
 */
export const flattenBookmarkTree = (
  roots: readonly BrowserBookmarkNode[],
  happenedAt: string
): SensorCreatedMessage[] => {
  const ops: SensorCreatedMessage[] = [];

  const visit = (
    node: BrowserBookmarkNode,
    parentExternalId: string | null
  ): void => {
    if (node.type === "separator") {
      return;
    }
    if (isSyntheticRootNode(node)) {
      if (node.children !== undefined) {
        for (const child of node.children) {
          visit(child, null);
        }
      }
      return;
    }

    const isBookmark = node.url !== undefined;
    if (isBookmark) {
      ops.push({
        _tag: "created",
        externalId: node.id,
        happenedAt,
        index: node.index ?? 0,
        parentExternalId,
        title: node.title ?? "",
        url: node.url ?? null,
      });
      return;
    }

    if (node.children !== undefined) {
      ops.push({
        _tag: "created",
        externalId: node.id,
        happenedAt,
        index: node.index ?? 0,
        parentExternalId,
        title: node.title ?? "",
        url: null,
      });
      for (const child of node.children) {
        visit(child, node.id);
      }
    }
  };

  for (const root of roots) {
    visit(root, null);
  }
  return ops;
};

/**
 * Walks ancestor collections upward from `parentId` to root, stopping at
 * synthetic root containers using the same rule as `flattenBookmarkTree`.
 */
export const resolveAncestorOps = async (
  parentId: string | undefined,
  happenedAt: string,
  getNodes: (id: string) => Promise<readonly BrowserBookmarkNode[]>
): Promise<ResolvedAncestors> => {
  if (parentId === undefined || SYNTHETIC_ROOT_IDS.has(parentId)) {
    return { ancestors: [], parentExternalId: null };
  }

  const collected: BrowserBookmarkNode[] = [];
  const visited = new Set<string>();
  let cursor: string | undefined = parentId;
  let stoppedAtSyntheticRoot = false;

  while (
    cursor !== undefined &&
    !SYNTHETIC_ROOT_IDS.has(cursor) &&
    !visited.has(cursor)
  ) {
    visited.add(cursor);
    try {
      // oxlint-disable-next-line no-await-in-loop -- walk ancestor chain upward
      const nodes = await getNodes(cursor);
      const [node] = nodes;
      if (node === undefined) {
        break;
      }
      if (isSyntheticRootNode(node)) {
        stoppedAtSyntheticRoot = true;
        break;
      }
      collected.push(node);
      cursor = node.parentId;
    } catch {
      break;
    }
  }

  if (collected.length === 0) {
    return {
      ancestors: [],
      parentExternalId: stoppedAtSyntheticRoot ? null : parentId,
    };
  }

  const ordered = collected.toReversed();
  const ancestors: SensorCreatedMessage[] = ordered.map((node, index) => {
    const isTop = index === 0;
    let nextParent: string | null;
    if (isTop && stoppedAtSyntheticRoot) {
      nextParent = null;
    } else if (
      node.parentId !== undefined &&
      !SYNTHETIC_ROOT_IDS.has(node.parentId)
    ) {
      nextParent = node.parentId;
    } else {
      nextParent = null;
    }
    return {
      _tag: "created",
      externalId: node.id,
      happenedAt,
      index: node.index ?? 0,
      parentExternalId: nextParent,
      title: node.title ?? "",
      url: null,
    };
  });

  return {
    ancestors,
    parentExternalId: parentId,
  };
};

/**
 * Computes a deterministic SHA-256 hex digest of flattened bookmark tree ops
 * (excluding volatile `happenedAt` / `index` fields) so idle reconnects can
 * skip re-sending unchanged trees.
 */
export const computeTreeHash = async (
  ops: readonly SensorCreatedMessage[]
): Promise<string> => {
  const payload = ops
    .map(
      (op) =>
        `${op.externalId}\u0000${op.parentExternalId ?? ""}\u0000${op.title}\u0000${op.url ?? ""}`
    )
    .join("\u0001");
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const collectAncestors = (
  op: SensorCreatedMessage,
  collectionsById: ReadonlyMap<string, SensorCreatedMessage>
): SensorCreatedMessage[] => {
  const chain: SensorCreatedMessage[] = [];
  const visited = new Set<string>([op.externalId]);
  let cursor = op.parentExternalId;

  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    const parent = collectionsById.get(cursor);
    if (parent === undefined) {
      break;
    }
    chain.push(parent);
    cursor = parent.parentExternalId;
  }

  return chain.toReversed();
};

const filterMissingAncestors = (
  ancestors: readonly SensorCreatedMessage[],
  present: ReadonlySet<string>
): SensorCreatedMessage[] =>
  ancestors.filter((ancestor) => !present.has(ancestor.externalId));

/**
 * Splits flattened bookmark ops into self-contained chunks up to `chunkSize`.
 * Every chunk carries all required ancestor collection ops (in root-to-leaf
 * topological order) for the bookmarks inside it, so a chunk never orphans
 * bookmarks at Library root even if earlier chunks were URL-deduped.
 */
export const chunkOps = (
  ops: readonly SensorCreatedMessage[],
  chunkSize: number
): SensorCreatedMessage[][] => {
  const limit = Math.max(1, Math.floor(chunkSize));
  const collectionsById = new Map<string, SensorCreatedMessage>();

  for (const op of ops) {
    if (op.url === null) {
      collectionsById.set(op.externalId, op);
    }
  }

  const chunks: SensorCreatedMessage[][] = [];
  let current: SensorCreatedMessage[] = [];
  let inChunk = new Set<string>();

  for (const op of ops) {
    if (op.url === null || inChunk.has(op.externalId)) {
      continue;
    }

    const ancestors = collectAncestors(op, collectionsById);
    let missingAncestors = filterMissingAncestors(ancestors, inChunk);
    const needed = missingAncestors.length + 1;

    if (current.length > 0 && current.length + needed > limit) {
      chunks.push(current);
      current = [];
      inChunk = new Set<string>();
      missingAncestors = ancestors;
    }

    for (const ancestor of missingAncestors) {
      current.push(ancestor);
      inChunk.add(ancestor.externalId);
    }
    current.push(op);
    inChunk.add(op.externalId);
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
};

/**
 * Live `onCreated` debouncer: buffers newly created bookmarks (and their
 * ancestor collections), deduplicating by `externalId` while preserving
 * insertion order. Uses true trailing debounce with a `maxWait` cap and chunks
 * bursts larger than `chunkSize`.
 */
export const createSensorCore = (deps: SensorDeps): SensorCore => {
  const chunkSize = deps.chunkSize ?? SNAPSHOT_CHUNK_SIZE;
  const maxWaitMs = deps.maxWaitMs ?? DEBOUNCE_MAX_WAIT_MS;
  let debounceCancel: CancelTimer | null = null;
  let maxWaitCancel: CancelTimer | null = null;
  const pending = new Map<string, SensorCreatedMessage>();

  const cancelTimers = (): void => {
    if (debounceCancel !== null) {
      debounceCancel();
      debounceCancel = null;
    }
    if (maxWaitCancel !== null) {
      maxWaitCancel();
      maxWaitCancel = null;
    }
  };

  const flush = (): SensorBatchMessage[] => {
    cancelTimers();
    const ops = [...pending.values()];
    pending.clear();

    const browser = deps.browser();
    const browserClientId = deps.browserClientId();
    if (ops.length === 0 || browser === null || browserClientId === null) {
      return [];
    }

    const chunks = chunkOps(ops, chunkSize);
    const batches: SensorBatchMessage[] = [];
    for (const chunk of chunks) {
      const batch: SensorBatchMessage = {
        _tag: "sensorBatch",
        batchId: deps.newBatchId(),
        browser,
        browserClientId,
        ops: chunk,
        v: PROTOCOL_VERSION,
      };
      batches.push(batch);
      deps.onBatch(batch);
    }
    return batches;
  };

  const arm = (): void => {
    if (debounceCancel !== null) {
      debounceCancel();
    }
    debounceCancel = deps.scheduler.schedule(deps.debounceMs, () => {
      flush();
    });
    if (maxWaitCancel === null && maxWaitMs > 0) {
      maxWaitCancel = deps.scheduler.schedule(maxWaitMs, () => {
        flush();
      });
    }
  };

  return {
    clear: (): void => {
      cancelTimers();
      pending.clear();
    },
    flush,
    pushCreated: (ops): void => {
      for (const op of ops) {
        if (!pending.has(op.externalId)) {
          pending.set(op.externalId, op);
        }
      }
      if (pending.size > 0) {
        arm();
      }
    },
  };
};
