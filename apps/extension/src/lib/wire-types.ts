import type {
  ActuatorBatch,
  ClientHello,
  OpAck,
  PairAccepted,
  PairRejected,
  ReplayRequest,
  SensorBatch,
  SensorBatchAck,
  ServerHello,
} from "@bookmark/extension-protocol";

/**
 * The protocol package exports Effect `Schema` values for these messages (only
 * `SensorOp` and `WireMessage` get exported types), so the wire types are
 * derived once here and shared across the extension.
 */
export type ActuatorBatchMessage = typeof ActuatorBatch.Type;
export type ClientHelloMessage = typeof ClientHello.Type;
export type OpAckMessage = typeof OpAck.Type;
export type PairAcceptedMessage = typeof PairAccepted.Type;
export type PairRejectedMessage = typeof PairRejected.Type;
export type ReplayRequestMessage = typeof ReplayRequest.Type;
export type SensorBatchAckMessage = typeof SensorBatchAck.Type;
export type SensorBatchMessage = typeof SensorBatch.Type;
export type ServerHelloMessage = typeof ServerHello.Type;
