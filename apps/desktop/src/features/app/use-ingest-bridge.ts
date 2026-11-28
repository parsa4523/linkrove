// The renderer side of the ingest pipeline: subscribes to the preload bridge
// (extension status, op acks, sensor batches, source snapshots), registers
// the Evolu instance for non-React consumers, loads the device name, and
// re-sends unacked actuator batches when an extension socket appears. One
// hook so App reads `{ deviceName, extensionStatus }` instead of wiring IPC.
import { useEffect, useRef, useState } from "react";

import { setActiveEvolu } from "../../evolu/store";
import type { AppEvolu } from "../../evolu/store";
import { flushUnackedBatches, handleOpAck } from "../../lib/actuator";
import { bookmarkBridge } from "../../lib/bridge";
import type { ExtensionStatus, SourceSnapshot } from "../../lib/bridge";
import { handleSensorBatch, handleSourceSnapshot } from "../../lib/diff-apply";

export interface IngestBridgeState {
  readonly deviceName: string | null;
  readonly extensionStatus: ExtensionStatus;
}

export const useIngestBridge = (evolu: AppEvolu): IngestBridgeState => {
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });

  useEffect(() => {
    setActiveEvolu(evolu);
    const bridge = bookmarkBridge();
    const unsubscribes = [
      bridge.onExtensionStatus(setExtensionStatus),
      bridge.onOpAck((ack) => {
        handleOpAck(evolu, ack);
      }),
      bridge.onSensorBatch((batch) => {
        void handleSensorBatch(evolu, batch);
      }),
      bridge.onSourceSnapshot((snapshot: SourceSnapshot) => {
        void handleSourceSnapshot(evolu, snapshot);
      }),
    ];
    const loadDeviceName = async (): Promise<void> => {
      try {
        const config = await bridge.getConfig();
        setDeviceName(config.deviceName);
      } catch {
        // Plain-browser dev: keep the placeholder name.
      }
    };
    void loadDeviceName();
    return () => {
      setActiveEvolu(null);
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  }, [evolu]);

  // Reconnect retry: an extension socket appearing after a dry spell re-sends
  // every batch whose ops were never acked (offline pushes survive).
  const prevConnected = useRef(0);
  useEffect(() => {
    if (extensionStatus.connected > 0 && prevConnected.current === 0) {
      flushUnackedBatches();
    }
    prevConnected.current = extensionStatus.connected;
  }, [extensionStatus.connected]);

  return { deviceName, extensionStatus };
};
