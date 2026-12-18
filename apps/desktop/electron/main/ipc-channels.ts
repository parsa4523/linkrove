// The single source of truth for every `linkrove:*` IPC channel name, shared
// by main (ipcMain.handle/on) and preload (ipcRenderer). Adding a channel
// here is the only edit; both sides reference this map, so a typo or drift
// fails at compile time instead of silently mismatching at runtime.
export const IPC_CHANNELS = {
  captureImage: "linkrove:captureImage",
  extensionStatus: "linkrove:extensionStatus",
  fetchPageMetadata: "linkrove:fetchPageMetadata",
  getConfig: "linkrove:getConfig",
  getExtensionStatus: "linkrove:getExtensionStatus",
  markIngestReady: "linkrove:markIngestReady",
  openBackup: "linkrove:openBackup",
  registerEvoluOwnerId: "linkrove:registerEvoluOwnerId",
  resolveCover: "linkrove:resolveCover",
  resolveFavicon: "linkrove:resolveFavicon",
  saveBackup: "linkrove:saveBackup",
  sendSensorBatchAck: "linkrove:sendSensorBatchAck",
  sensorBatch: "linkrove:sensorBatch",
  setThemeSource: "linkrove:setThemeSource",
  syncAddCustomRelay: "linkrove:syncAddCustomRelay",
  syncApprovePairingRequest: "linkrove:syncApprovePairingRequest",
  syncCancelPairingSession: "linkrove:syncCancelPairingSession",
  syncDeclinePairingRequest: "linkrove:syncDeclinePairingRequest",
  syncGetState: "linkrove:syncGetState",
  syncJoinLibrary: "linkrove:syncJoinLibrary",
  syncPairNearby: "linkrove:syncPairNearby",
  syncPairingCompleted: "linkrove:syncPairingCompleted",
  syncRefresh: "linkrove:syncRefresh",
  syncRemoveCustomRelay: "linkrove:syncRemoveCustomRelay",
  syncRemovePairedPeer: "linkrove:syncRemovePairedPeer",
  syncSetMdnsEnabled: "linkrove:syncSetMdnsEnabled",
  syncSetTailscaleEnabled: "linkrove:syncSetTailscaleEnabled",
  syncStartPairingSession: "linkrove:syncStartPairingSession",
  syncState: "linkrove:syncState",
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
