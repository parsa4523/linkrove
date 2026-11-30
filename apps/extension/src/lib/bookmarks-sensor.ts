import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type { Browser } from "@bookmark/extension-protocol";

import type { SensorBatchMessage, SensorCreatedMessage } from "./wire-types.ts";

export interface BrowserBookmarkNodeLike {
  readonly children?: readonly BrowserBookmarkNodeLike[];
  readonly id: string;
  readonly index?: number;
  readonly parentId?: string;
  readonly title?: string;
  readonly type?: string;
  readonly url?: string;
}

export interface DebounceScheduler {
  delay: (delayMs: number, fire: () => void) => void;
}

export interface SensorDeps {
  browser: () => Browser | null;
  browserClientId: () => string | null;
  debounceMs: number;
  newBatchId: () => string;
  onBatch: (batch: SensorBatchMessage) => void;
  scheduler: DebounceScheduler;
}

export interface SensorCore {
  clear: () => void;
  flush: () => SensorBatchMessage[];
  pushCreated: (ops: readonly SensorCreatedMessage[]) => void;
}

export const SYNTHETIC_ROOT_IDS: ReadonlySet<string> = new Set([
  "0",
  "root________",
]);

/**
 * Flattens `browser.bookmarks.getTree()` into pre-order (parents before
 * children) SensorCreated ops, skipping synthetic root containers (`"0"`,
 * `"root________"`) and separators.
 */
export const flattenBookmarkTree = (
  roots: readonly BrowserBookmarkNodeLike[],
  happenedAt: string
): SensorCreatedMessage[] => {
  const ops: SensorCreatedMessage[] = [];

  const visit = (
    node: BrowserBookmarkNodeLike,
    parentExternalId: string | null
  ): void => {
    if (node.type === "separator") {
      return;
    }
    if (
      SYNTHETIC_ROOT_IDS.has(node.id) ||
      (node.parentId === undefined && node.url === undefined)
    ) {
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

/** Splits ops into fixed-size chunks while preserving pre-order. */
export const chunkOps = (
  ops: readonly SensorCreatedMessage[],
  chunkSize: number
): SensorCreatedMessage[][] => {
  const chunks: SensorCreatedMessage[][] = [];
  for (let offset = 0; offset < ops.length; offset += chunkSize) {
    chunks.push(ops.slice(offset, offset + chunkSize));
  }
  return chunks;
};

/**
 * Live `onCreated` debouncer: buffers newly created bookmarks (and their
 * ancestor folders), deduplicating by `externalId` while preserving insertion
 * order so ancestor folders always precede bookmarks.
 */
export const createSensorCore = (deps: SensorDeps): SensorCore => {
  let armed = false;
  const pending = new Map<string, SensorCreatedMessage>();

  const flush = (): SensorBatchMessage[] => {
    armed = false;
    const ops = [...pending.values()];
    pending.clear();

    const browser = deps.browser();
    const browserClientId = deps.browserClientId();
    if (ops.length === 0 || browser === null || browserClientId === null) {
      return [];
    }

    const batch: SensorBatchMessage = {
      _tag: "sensorBatch",
      batchId: deps.newBatchId(),
      browser,
      browserClientId,
      ops,
      v: PROTOCOL_VERSION,
    };
    deps.onBatch(batch);
    return [batch];
  };

  const arm = (): void => {
    if (armed) {
      return;
    }
    armed = true;
    deps.scheduler.delay(deps.debounceMs, () => {
      flush();
    });
  };

  return {
    clear: () => {
      armed = false;
      pending.clear();
    },
    flush,
    pushCreated: (ops) => {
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
