// Wire message types, re-exported from @bookmark/extension-protocol. The
// schema values live there; the derived `*Message` type aliases are the
// package's own exports now (single derivation point repo-wide).
export type {
  ActuatorBatchMessage,
  ClientHelloMessage,
  OpAckMessage,
  PairAcceptedMessage,
  PairRejectedMessage,
  ReplayRequestMessage,
  SensorBatchAckMessage,
  SensorBatchMessage,
  ServerHelloMessage,
} from "@bookmark/extension-protocol";
