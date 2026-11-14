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

// --- Sensor ops (browser -> app) ---

export const SensorCreated = Schema.TaggedStruct("created", {
  externalId: Schema.String,
  happenedAt: Schema.String,
  index: Schema.Number,
  parentExternalId: Schema.NullOr(Schema.String),
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
});
export const SensorUpdated = Schema.TaggedStruct("updated", {
  externalId: Schema.String,
  happenedAt: Schema.String,
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
});
export const SensorMoved = Schema.TaggedStruct("moved", {
  externalId: Schema.String,
  happenedAt: Schema.String,
  index: Schema.Number,
  parentExternalId: Schema.NullOr(Schema.String),
});
export const SensorRemoved = Schema.TaggedStruct("removed", {
  externalId: Schema.String,
  happenedAt: Schema.String,
});

export const SensorOpSchema = Schema.Union([
  SensorCreated,
  SensorUpdated,
  SensorMoved,
  SensorRemoved,
]);
export type SensorOp = typeof SensorOpSchema.Type;

// --- Actuator ops (app -> browser) ---

export const ActuatorCreate = Schema.TaggedStruct("create", {
  index: Schema.NullOr(Schema.Number),
  opId: Schema.String,
  parentExternalId: Schema.NullOr(Schema.String),
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
});
export const ActuatorUpdate = Schema.TaggedStruct("update", {
  externalId: Schema.String,
  opId: Schema.String,
  title: Schema.NullOr(Schema.String),
  // Required field (lockstep monorepo): null = leave the url untouched
  // (collection renames); a string = set the bookmark's url.
  url: Schema.NullOr(Schema.String),
});
export const ActuatorMove = Schema.TaggedStruct("move", {
  externalId: Schema.String,
  index: Schema.NullOr(Schema.Number),
  opId: Schema.String,
  parentExternalId: Schema.NullOr(Schema.String),
});
export const ActuatorRemove = Schema.TaggedStruct("remove", {
  externalId: Schema.String,
  opId: Schema.String,
});

export const ActuatorOpSchema = Schema.Union([
  ActuatorCreate,
  ActuatorUpdate,
  ActuatorMove,
  ActuatorRemove,
]);
export type ActuatorOp = typeof ActuatorOpSchema.Type;

// --- Messages ---

export const ClientHello = Schema.TaggedStruct("clientHello", {
  ...frameFields,
  browser: BrowserSchema,
  browserClientId: Schema.NullOr(Schema.String),
  extensionId: Schema.String,
  lastAckedBatchId: Schema.NullOr(Schema.String),
  pairingToken: Schema.NullOr(Schema.String),
  profileAlias: Schema.String,
  protocolVersion: Schema.Number,
});

export const ServerHello = Schema.TaggedStruct("serverHello", {
  ...frameFields,
  deviceName: Schema.NullOr(Schema.String),
  pairingRequired: Schema.Boolean,
});

export const PairRequest = Schema.TaggedStruct("pairRequest", {
  ...frameFields,
  deviceName: Schema.String,
  pairingToken: Schema.String,
});

export const PairAccepted = Schema.TaggedStruct("pairAccepted", {
  ...frameFields,
  browserClientId: Schema.String,
  deviceName: Schema.NullOr(Schema.String),
});

export const PairRejected = Schema.TaggedStruct("pairRejected", {
  ...frameFields,
  reason: Schema.String,
});

export const SensorBatch = Schema.TaggedStruct("sensorBatch", {
  ...frameFields,
  batchId: Schema.String,
  browserClientId: Schema.String,
  ops: Schema.Array(SensorOpSchema),
});

export const SensorBatchAck = Schema.TaggedStruct("sensorBatchAck", {
  ...frameFields,
  batchId: Schema.String,
  ok: Schema.Boolean,
  suppressedCount: Schema.Number,
});

export const ReplayRequest = Schema.TaggedStruct("replayRequest", {
  ...frameFields,
  afterBatchId: Schema.NullOr(Schema.String),
});

export const ActuatorBatch = Schema.TaggedStruct("actuatorBatch", {
  ...frameFields,
  batchId: Schema.String,
  ops: Schema.Array(ActuatorOpSchema),
  originClientId: Schema.String,
});

export const OpAck = Schema.TaggedStruct("opAck", {
  ...frameFields,
  batchId: Schema.String,
  code: Schema.NullOr(Schema.String),
  externalId: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  ok: Schema.Boolean,
  opId: Schema.String,
});

export const Ping = Schema.TaggedStruct("ping", {
  ...frameFields,
  t: Schema.Number,
});
export const Pong = Schema.TaggedStruct("pong", {
  ...frameFields,
  t: Schema.Number,
});

export const WireMessageUnion = Schema.Union([
  ClientHello,
  ServerHello,
  PairRequest,
  PairAccepted,
  PairRejected,
  SensorBatch,
  SensorBatchAck,
  ReplayRequest,
  ActuatorBatch,
  OpAck,
  Ping,
  Pong,
]);
export type WireMessage = typeof WireMessageUnion.Type;

export type ClientToServer =
  | typeof ClientHello.Type
  | typeof PairRequest.Type
  | typeof SensorBatch.Type
  | typeof OpAck.Type
  | typeof Ping.Type;
export type ServerToClient =
  | typeof ServerHello.Type
  | typeof PairAccepted.Type
  | typeof PairRejected.Type
  | typeof SensorBatchAck.Type
  | typeof ReplayRequest.Type
  | typeof ActuatorBatch.Type
  | typeof Pong.Type;
export type AppToExtension =
  | typeof ActuatorBatch.Type
  | typeof ReplayRequest.Type;
export type ExtensionToApp = typeof SensorBatch.Type | typeof OpAck.Type;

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

// --- Echo-suppression helpers (pure, renderer-enforced) ---

export const SUPPRESSION_TTL_MS = 10_000;

/** Stable content hash key for a created-bookmark echo check. */
export const contentHashKey = (title: string, url: string | null): string =>
  `${title} ${url ?? ""}`;

/**
 * Stable hash of a node's remote-visible state (content + parent); position
 * is deliberately excluded because sibling indexes churn on unrelated edits.
 * Stored in `browser_node_map.lastPushedHash` at push-ack time and compared
 * against freshly parsed trees so ingest can tell a stale re-report of state
 * we pushed (suppress — desktop wins) from a real browser-side edit (accept —
 * last-writer-wins).
 */
export const remoteStateHashKey = (
  title: string,
  url: string | null,
  parentExternalId: string | null
): string => `${title} ${url ?? ""} ${parentExternalId ?? ""}`;

// --- Page metadata (main-process extraction, IPC to renderer) ---

/** All-nullable page metadata extracted from a bookmark URL's HTML. */
export const PageMetadataSchema = Schema.Struct({
  description: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
  logo: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
});
export type PageMetadata = typeof PageMetadataSchema.Type;

/** The all-null metadata: extraction ran but found nothing (bot walls etc.). */
export const EMPTY_PAGE_METADATA: PageMetadata = {
  description: null,
  image: null,
  logo: null,
  title: null,
};
