// The single source of truth for every `bookmark:*` IPC channel name, shared
// by main (ipcMain.handle/on) and preload (ipcRenderer). Adding a channel
// here is the only edit; both sides reference this map, so a typo or drift
// fails at compile time instead of silently mismatching at runtime.
export const IPC_CHANNELS = {
  captureImage: "bookmark:captureImage",
  extensionStatus: "bookmark:extensionStatus",
  fetchPageMetadata: "bookmark:fetchPageMetadata",
  getConfig: "bookmark:getConfig",
  getExtensionStatus: "bookmark:getExtensionStatus",
  markIngestReady: "bookmark:markIngestReady",
  openBackup: "bookmark:openBackup",
  registerEvoluOwnerId: "bookmark:registerEvoluOwnerId",
  resolveCover: "bookmark:resolveCover",
  resolveFavicon: "bookmark:resolveFavicon",
  saveBackup: "bookmark:saveBackup",
  sendSensorBatchAck: "bookmark:sendSensorBatchAck",
  sensorBatch: "bookmark:sensorBatch",
  setThemeSource: "bookmark:setThemeSource",
  syncAddCustomRelay: "bookmark:syncAddCustomRelay",
  syncApprovePairingRequest: "bookmark:syncApprovePairingRequest",
  syncCancelPairingSession: "bookmark:syncCancelPairingSession",
  syncDeclinePairingRequest: "bookmark:syncDeclinePairingRequest",
  syncGetState: "bookmark:syncGetState",
  syncJoinLibrary: "bookmark:syncJoinLibrary",
  syncPairNearby: "bookmark:syncPairNearby",
  syncPairingCompleted: "bookmark:syncPairingCompleted",
  syncRefresh: "bookmark:syncRefresh",
  syncRemoveCustomRelay: "bookmark:syncRemoveCustomRelay",
  syncRemovePairedPeer: "bookmark:syncRemovePairedPeer",
  syncSetMdnsEnabled: "bookmark:syncSetMdnsEnabled",
  syncSetTailscaleEnabled: "bookmark:syncSetTailscaleEnabled",
  syncStartPairingSession: "bookmark:syncStartPairingSession",
  syncState: "bookmark:syncState",
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
