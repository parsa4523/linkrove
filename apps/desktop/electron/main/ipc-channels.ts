// The single source of truth for every `bookmark:*` IPC channel name, shared
// by main (ipcMain.handle/on) and preload (ipcRenderer). Adding a channel
// here is the only edit; both sides reference this map, so a typo or drift
// fails at compile time instead of silently mismatching at runtime.
export const IPC_CHANNELS = {
  captureImage: "bookmark:captureImage",
  extensionStatus: "bookmark:extensionStatus",
  fetchPageMetadata: "bookmark:fetchPageMetadata",
  getConfig: "bookmark:getConfig",
  opAck: "bookmark:opAck",
  registerEvoluOwnerId: "bookmark:registerEvoluOwnerId",
  requestReingest: "bookmark:requestReingest",
  resolveCover: "bookmark:resolveCover",
  resolveFavicon: "bookmark:resolveFavicon",
  rotatePairingToken: "bookmark:rotatePairingToken",
  sendActuatorBatch: "bookmark:sendActuatorBatch",
  sendSensorBatchAck: "bookmark:sendSensorBatchAck",
  sensorBatch: "bookmark:sensorBatch",
  setThemeSource: "bookmark:setThemeSource",
  sourceSnapshot: "bookmark:sourceSnapshot",
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
