// Bridge contracts: Effect Schema descriptions of UI-facing result shapes.
// The contract test validates named-query builder results against these.
import { Schema } from "@livestore/livestore";

export const BookmarkRowSchema = Schema.Struct({
  createdAt: Schema.Date,
  deletedAt: Schema.NullOr(Schema.Date),
  externalId: Schema.NullOr(Schema.String),
  id: Schema.String,
  kind: Schema.String,
  lastSeenAt: Schema.Date,
  orderKey: Schema.String,
  originClientId: Schema.NullOr(Schema.String),
  parentId: Schema.NullOr(Schema.String),
  sourceBrowser: Schema.NullOr(Schema.String),
  sourceProfile: Schema.NullOr(Schema.String),
  title: Schema.String,
  updatedAt: Schema.Date,
  url: Schema.NullOr(Schema.String),
  urlNormalized: Schema.NullOr(Schema.String),
});
export type BookmarkRow = typeof BookmarkRowSchema.Type;

export const SourceStatusRowSchema = Schema.Struct({
  enabled: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  id: Schema.String,
  lastIngestAt: Schema.NullOr(Schema.Date),
  path: Schema.String,
  status: Schema.String,
});
export type SourceStatusRow = typeof SourceStatusRowSchema.Type;

export const PeerRowSchema = Schema.Struct({
  id: Schema.String,
  lastSeenAt: Schema.NullOr(Schema.Date),
  name: Schema.String,
  originClientId: Schema.NullOr(Schema.String),
  platform: Schema.String,
});
export type PeerRow = typeof PeerRowSchema.Type;
