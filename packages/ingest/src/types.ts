// Shared types for add-only browser ingest: parsed browser nodes, canonical
// store rows, and diff I/O.
import type { MappingId, NodeId } from "@linkrove/schema/ids";
import type { SchemaWrite } from "@linkrove/schema/writes";

/** Kind as a browser reports it; the diff skips separators entirely. */
export type NodeKind = "bookmark" | "collection" | "separator";

/**
 * Canonical rows live in two Evolu tables; the caller merges them into one
 * list and `kind` says which table a row came from.
 */
export type CanonicalKind = "bookmark" | "collection";

/** A node received from a browser extension (flat, parent-linked list). */
export interface ParsedNode {
  /** Unix epoch milliseconds when the source records it; absent otherwise. */
  dateAdded?: number;
  /** Stable per-node id in the source browser (guid / uuid / numeric id). */
  externalId: string;
  /** Sibling position within the parent (0-based; ignored by add-only diff). */
  index: number;
  kind: NodeKind;
  parentExternalId: string | null;
  title: string;
  /** null for collections and separators. */
  url: string | null;
}

/**
 * One canonical row, merged by the caller from the Evolu bookmark and
 * collection tables (including Archived and permanently deleted tombstones).
 */
export interface CanonicalNode {
  deletedAt: Date | null;
  id: NodeId;
  readonly isDeleted?: boolean | number | null;
  kind: CanonicalKind;
  parentId: NodeId | null;
  title: string;
  url: string | null;
  urlNormalized: string | null;
}

/** A row of the canonical `mapping` table; `key` is the literal
 * `${browser}:${profile}:${externalId}` correlation string. */
export interface MappingRow {
  id: MappingId;
  key: string;
  lastSeenAt: Date;
  nodeId: NodeId;
}

/**
 * One treeDiff emission: the output of a write builder from the schema
 * package ({table, kind, id, values}), applied by the caller through
 * the schema's `applyWrites`.
 */
export type RowChange = SchemaWrite;

export interface TreeDiffInput {
  browser: string;
  canonical: CanonicalNode[];
  mappings: MappingRow[];
  now: Date;
  parsed: ParsedNode[];
  profile: string;
}

export interface TreeDiffResult {
  changes: RowChange[];
  skippedCount: number;
}
