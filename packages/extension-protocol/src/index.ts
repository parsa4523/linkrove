// Wire protocol between browser extensions, the Electron gateway, and the renderer.
// JSON frames over WS (extension leg) and IPC (main <-> renderer leg). Envelope version `v: 1`.
import { Schema } from "effect";

export const PROTOCOL_VERSION = 1;
export const EXTENSION_WS_PORT = 49_871;
export const RELAY_PORT = 49_872;

export const BrowserSchema = Schema.Literals([
  "chrome",
  "chromium",
  "brave",
  "edge",
  "arc",
  "vivaldi",
  "firefox",
  "safari",
]);
export type Browser = typeof BrowserSchema.Type;

const frameFields = { v: Schema.Literal(1) };

// --- Sensor ops (browser -> app, add-only) ---

export const SensorCreated = Schema.TaggedStruct("created", {
  externalId: Schema.String,
  happenedAt: Schema.String,
  index: Schema.Number,
  parentExternalId: Schema.NullOr(Schema.String),
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
});
export type SensorCreatedMessage = typeof SensorCreated.Type;

export const SensorOpSchema = Schema.Union([SensorCreated]);
export type SensorOp = typeof SensorOpSchema.Type;

// --- Messages ---

export const ClientHello = Schema.TaggedStruct("clientHello", {
  ...frameFields,
  browser: BrowserSchema,
  browserClientId: Schema.NullOr(Schema.String),
  extensionId: Schema.String,
  profileAlias: Schema.String,
  protocolVersion: Schema.Number,
});
export type ClientHelloMessage = typeof ClientHello.Type;

export const ServerHello = Schema.TaggedStruct("serverHello", {
  ...frameFields,
  browserClientId: Schema.String,
  deviceName: Schema.NullOr(Schema.String),
  ownerId: Schema.NullOr(Schema.String),
});
export type ServerHelloMessage = typeof ServerHello.Type;

export const SensorBatch = Schema.TaggedStruct("sensorBatch", {
  ...frameFields,
  batchId: Schema.String,
  browser: BrowserSchema,
  browserClientId: Schema.String,
  ops: Schema.Array(SensorOpSchema),
});
export type SensorBatchMessage = typeof SensorBatch.Type;

export const SensorBatchAck = Schema.TaggedStruct("sensorBatchAck", {
  ...frameFields,
  batchId: Schema.String,
  browserClientId: Schema.String,
  ok: Schema.Boolean,
  paused: Schema.optionalKey(Schema.Boolean),
  skippedCount: Schema.Number,
});
export type SensorBatchAckMessage = typeof SensorBatchAck.Type;

export const Ping = Schema.TaggedStruct("ping", {
  ...frameFields,
  t: Schema.Number,
});
export type PingMessage = typeof Ping.Type;

export const Pong = Schema.TaggedStruct("pong", {
  ...frameFields,
  t: Schema.Number,
});
export type PongMessage = typeof Pong.Type;

export const WireMessageUnion = Schema.Union([
  ClientHello,
  ServerHello,
  SensorBatch,
  SensorBatchAck,
  Ping,
  Pong,
]);
export type WireMessage = typeof WireMessageUnion.Type;

export type ClientToServer =
  | typeof ClientHello.Type
  | typeof SensorBatch.Type
  | typeof Ping.Type;
export type ServerToClient =
  | typeof ServerHello.Type
  | typeof SensorBatchAck.Type
  | typeof Pong.Type;
export type ExtensionToApp = typeof SensorBatch.Type;

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

const decodeMessage = Schema.decodeUnknownSync(WireMessageUnion);
const encodeMessage = Schema.encodeSync(WireMessageUnion);

/** Parse a JSON frame; returns a tagged error string on failure. */
export const parseFrame = (json: string): Result<WireMessage, string> => {
  try {
    const parsed: unknown = JSON.parse(json);
    return { ok: true, value: decodeMessage(parsed) };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      ok: false,
    };
  }
};

export const encodeFrame = (message: WireMessage): string =>
  JSON.stringify(encodeMessage(message));

// --- Page metadata (main-process extraction, IPC to renderer) ---

/** Site-specific structured fields (tweets, repos, duration, price, music). */
export const RichPageMetadataSchema = Schema.Struct({
  authorAvatar: Schema.NullOr(Schema.String),
  authorHandle: Schema.NullOr(Schema.String),
  authorName: Schema.NullOr(Schema.String),
  duration: Schema.NullOr(Schema.String),
  forks: Schema.NullOr(Schema.Number),
  language: Schema.NullOr(Schema.String),
  mediaImages: Schema.Array(Schema.String),
  price: Schema.NullOr(Schema.String),
  stars: Schema.NullOr(Schema.Number),
  text: Schema.NullOr(Schema.String),
});
export type RichPageMetadata = typeof RichPageMetadataSchema.Type;

/** All-nullable page metadata extracted from a bookmark URL's HTML / APIs. */
export const PageMetadataSchema = Schema.Struct({
  description: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
  logo: Schema.NullOr(Schema.String),
  rich: Schema.optionalKey(Schema.NullOr(RichPageMetadataSchema)),
  title: Schema.NullOr(Schema.String),
});
export type PageMetadata = typeof PageMetadataSchema.Type;

/** The all-null metadata: extraction ran but found nothing (bot walls etc.). */
export const EMPTY_PAGE_METADATA: PageMetadata = {
  description: null,
  image: null,
  logo: null,
  rich: null,
  title: null,
};
