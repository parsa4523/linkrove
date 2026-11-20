// Shared types for ingest: parsed browser trees, canonical store rows, diff I/O.
import type { MappingId, NodeId } from "@bookmark/schema/ids";
import type { SchemaWrite } from "@bookmark/schema/writes";

/** Kind as a browser reports it; the diff skips separators entirely. */
export type NodeKind = "bookmark" | "collection" | "separator";

/**
 * Canonical rows live in two Evolu tables; the caller merges them into one
 * list and `kind` says which table a row came from.
 */
export type CanonicalKind = "bookmark" | "collection";

/** A node parsed from a browser's bookmark store (flat, parent-linked list). */
export interface ParsedNode {
  /** Unix epoch milliseconds when the source records it; absent otherwise. */
  dateAdded?: number;
  /** Stable per-node id in the source browser (guid / uuid / numeric id). */
  externalId: string;
  /**
   * Sibling position within the parent (0-based). Recorded by callers; the
   * diff ignores it — sibling order is not ingested.
   */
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

/**
 * One canonical row, merged by the caller from the Evolu bookmark and
 * collection tables. Collections carry url null (that table has no url
 * column); dates arrive as `Date` from the caller.
 */
export interface CanonicalNode {
  deletedAt: Date | null;
  id: NodeId;
  kind: CanonicalKind;
  parentId: NodeId | null;
  title: string;
  url: string | null;
}

/** A row of the canonical `mapping` table; `key` is the literal
 * `${browser}:${profile}:${externalId}` correlation string (the id is its
 * hash). Source scoping keys off `key`, not the hashed id. */
export interface MappingRow {
  id: MappingId;
  key: string;
  lastPushedAt: Date | null;
  lastPushedHash: string | null;
  lastSeenAt: Date;
  nodeId: NodeId;
  removedAt: Date | null;
}

/** An echo-suppression ledger row (content we recently pushed to a browser). */
export interface LedgerEntry {
  browser: string;
  hash: string;
  profile: string;
  pushedAt: Date;
}

/**
 * One treeDiff emission: the output of a write builder from the schema
 * package ({table, kind, id, values}), applied by the caller through
 * the schema's `applyWrites`. treeDiff emits bookmark/collection upserts
 * and patches plus mapping upserts.
 */
export type RowChange = SchemaWrite;

export interface TreeDiffInput {
  /**
   * Browser id of the parsed source (e.g. "chrome"). Mapping-key minting
   * (`browser:profile:externalId`) and ledger scoping require it; the
   * renderer passes it from `bookmark:sourceSnapshot`.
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
  /** Row change-sets; apply with `applyWrites` from @bookmark/schema/apply. */
  changes: RowChange[];
  /** Created ops skipped because a recent ledger push explains them, plus
   * mapped re-reports suppressed as stale echoes. */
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
