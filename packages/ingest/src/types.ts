// Shared types for ingest: parsed browser trees, canonical store rows, diff I/O.
import type { LiveStoreEvent } from "@livestore/livestore";

export type NodeKind = "bookmark" | "collection" | "separator";

/** A node parsed from a browser's bookmark store (flat, parent-linked list). */
export interface ParsedNode {
  /** Unix epoch milliseconds when the source records it; absent otherwise. */
  dateAdded?: number;
  /** Stable per-node id in the source browser (guid / uuid / numeric id). */
  externalId: string;
  /** Sibling position within the parent (0-based). */
  index: number;
  kind: NodeKind;
  parentExternalId: string | null;
  /**
   * Delta `updated` ops carry no parent field: when set, the canonical parent
   * is unchanged by definition and the node is never repositioned by the
   * diff. Never set by full-tree parsers.
   */
  parentUnspecified?: boolean;
  title: string;
  /** null for collections and separators. */
  url: string | null;
}

/** A row of the canonical `nodes` table. */
export interface CanonicalNode {
  deletedAt: Date | null;
  id: string;
  kind: NodeKind;
  orderKey: string;
  parentId: string | null;
  title: string;
  url: string | null;
}

/** A row of the canonical `browser_node_map` table. */
export interface MappingRow {
  id: string;
  lastPushedAt: Date | null;
  lastPushedHash: string | null;
  lastSeenAt: Date;
  nodeId: string;
  removedAt: Date | null;
}

/** An echo-suppression ledger row (content we recently pushed to a browser). */
export interface LedgerEntry {
  browser: string;
  hash: string;
  profile: string;
  pushedAt: Date;
}

export interface TreeDiffInput {
  /**
   * Browser id of the parsed source (e.g. "chrome"). Pinned contract omits it,
   * but mappingId minting (`browser:profile:externalId`) and ledger scoping
   * require it; the renderer passes it from `bookmark:sourceSnapshot`.
   */
  browser: string;
  canonical: CanonicalNode[];
  /**
   * Delta mode: `parsed` carries only the changed nodes (extension sensor
   * batches), so nodes missing from `parsed` are NOT trashed — callers handle
   * explicit removals themselves. Default (`false`) treats `parsed` as the
   * full browser tree and trashes source-mapped canonical nodes absent from
   * it.
   */
  delta?: boolean;
  ledger: LedgerEntry[];
  mappings: MappingRow[];
  now: Date;
  parsed: ParsedNode[];
  /** Profile id of the parsed source (see `browser`). */
  profile: string;
}

export interface TreeDiffResult {
  /** Ready-to-commit LiveStore events (`store.commit(result.commits)`). */
  commits: LiveStoreEvent.Input.Decoded[];
  /** Created ops skipped because a recent ledger push explains them. */
  suppressedCount: number;
}

/** One discovered browser bookmark store on this machine. */
export interface BrowserSource {
  /** Path to the bookmark store file (Bookmarks JSON, places.sqlite, plist). */
  bookmarkPath: string;
  browser: string;
  /** `${browser}:${profile}` (matches `makeSourceId`). */
  id: string;
  kind: SourceKind;
  profile: string;
}

export type SourceKind = "chromium" | "firefox" | "safari";
