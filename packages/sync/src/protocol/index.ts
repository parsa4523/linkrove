// Wire protocol between @bookmark/sync clients and the bookmark relay.
// JSON frames over a single WebSocket, Effect Schema union with `_tag` discriminators.

// oxlint-disable no-redeclare -- each Schema const is paired with its mirror `type X = typeof X.Type` (Effect idiom)
//
// Pinned contract (docs/implementation-notes.md, @bookmark/sync section):
// Hello{storeId, clientId, token} HelloAck{backendId, head} PushBatch{events}
// PushAck{head, backendId} PullRequest{cursor: number|null} PullBatch{events, hasMore}
// Notify{head} SyncPing{t} SyncPong{t}.
//
// Deviations from the pinned contract (authorized by the sync agent brief):
// - `PushAck` carries additional `ok`/`reason` fields so the server can reject
//   invalid batches (see `PUSH_REJECT_*`). `ok: true` frames have `reason: null`.
// - `ProtocolError` frame for non-protocol or rejected-auth situations (server
//   sends it before closing the socket).
import { Schema } from "effect";

/** One synced LiveStore event on the wire. Mirrors `LiveStoreEvent.Global.Encoded`. */
export const EncodedEvent = Schema.Struct({
  args: Schema.Any,
  clientId: Schema.String,
  name: Schema.String,
  parentSeqNum: Schema.Int,
  seqNum: Schema.Int,
  sessionId: Schema.String,
});
export type EncodedEvent = typeof EncodedEvent.Type;

export const Hello = Schema.TaggedStruct("hello", {
  clientId: Schema.String,
  storeId: Schema.String,
  /** Pairing token from the sync payload; null when the client is unpaired. */
  token: Schema.NullOr(Schema.String),
});
export type Hello = typeof Hello.Type;

export const HelloAck = Schema.TaggedStruct("helloAck", {
  backendId: Schema.String,
  /** Current store head (last global seqNum); 0 when the eventlog is empty. */
  head: Schema.Int,
});
export type HelloAck = typeof HelloAck.Type;

export const PushBatch = Schema.TaggedStruct("pushBatch", {
  /** 1–100 events with strictly ascending seqNums, all greater than the server head. */
  events: Schema.Array(EncodedEvent),
});
export type PushBatch = typeof PushBatch.Type;

/** Rejection `reason` values used by `PushAck` when `ok` is false. */
export const PUSH_REJECT = {
  ahead: "ahead",
  empty: "empty",
  nonAscending: "non-ascending",
  tooLarge: "too-large",
} as const;

export const PushAck = Schema.TaggedStruct("pushAck", {
  backendId: Schema.String,
  /** Server head after applying the batch; unchanged when `ok` is false. */
  head: Schema.Int,
  ok: Schema.Boolean,
  /** One of `PUSH_REJECT_*` when rejected; null on success. */
  reason: Schema.NullOr(Schema.String),
});
export type PushAck = typeof PushAck.Type;

export const PullRequest = Schema.TaggedStruct("pullRequest", {
  /** Last seen seqNum; null = pull from the beginning of the eventlog. */
  cursor: Schema.NullOr(Schema.Int),
});
export type PullRequest = typeof PullRequest.Type;

export const PullBatch = Schema.TaggedStruct("pullBatch", {
  /** Up to 500 events with seqNums greater than the requested cursor, ascending. */
  events: Schema.Array(EncodedEvent),
  hasMore: Schema.Boolean,
});
export type PullBatch = typeof PullBatch.Type;

export const Notify = Schema.TaggedStruct("notify", {
  /** New store head after a push; broadcast to every socket of that store. */
  head: Schema.Int,
});
export type Notify = typeof Notify.Type;

export const SyncPing = Schema.TaggedStruct("syncPing", {
  /** Client timestamp (ms); echoed back by SyncPong. */
  t: Schema.Number,
});
export type SyncPing = typeof SyncPing.Type;

export const SyncPong = Schema.TaggedStruct("syncPong", {
  t: Schema.Number,
});
export type SyncPong = typeof SyncPong.Type;

/** Sent by the server for auth/protocol violations before it closes the socket. */
export const ProtocolError = Schema.TaggedStruct("protocolError", {
  reason: Schema.String,
});
export type ProtocolError = typeof ProtocolError.Type;

export const SyncFrameUnion = Schema.Union([
  Hello,
  HelloAck,
  Notify,
  ProtocolError,
  PullBatch,
  PullRequest,
  PushAck,
  PushBatch,
  SyncPing,
  SyncPong,
]);
export type SyncFrame = typeof SyncFrameUnion.Type;

export type ClientToServer =
  | typeof Hello.Type
  | typeof PullRequest.Type
  | typeof PushBatch.Type
  | typeof SyncPing.Type;
export type ServerToClient =
  | typeof HelloAck.Type
  | typeof Notify.Type
  | typeof ProtocolError.Type
  | typeof PullBatch.Type
  | typeof PushAck.Type
  | typeof SyncPong.Type;

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

const decodeFrame = Schema.decodeUnknownSync(SyncFrameUnion);
const encodeFrameSync = Schema.encodeSync(SyncFrameUnion);

/** Parse a JSON frame; returns a tagged error string on failure. */
export const parseFrame = (json: string): Result<SyncFrame, string> => {
  try {
    const parsed: unknown = JSON.parse(json);
    return { ok: true, value: decodeFrame(parsed) };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      ok: false,
    };
  }
};

export const encodeFrame = (message: SyncFrame): string =>
  JSON.stringify(encodeFrameSync(message));

/** Upper bound of events per PushBatch, enforced by server and LiveStore alike. */
export const MAX_BATCH_EVENTS = 100;

/** Page size used by relay pulls (`LIMIT 500` + hasMore). */
export const PULL_PAGE_SIZE = 500;
