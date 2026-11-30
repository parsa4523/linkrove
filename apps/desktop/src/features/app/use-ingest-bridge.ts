// The renderer side of the ingest pipeline: subscribes to the preload bridge
// (extension status, sensor batches), registers the Evolu instance, loads the
// device name, and signals readiness so buffered early batches drain.
import { useEffect, useState } from "react";

import { setActiveEvolu } from "../../evolu/store";
import type { AppEvolu } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import type { ExtensionStatus } from "../../lib/bridge";
import { handleSensorBatch } from "../../lib/diff-apply";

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
      bridge.onSensorBatch((batch) => {
        void handleSensorBatch(evolu, batch);
      }),
    ];
    void bridge.markIngestReady();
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

  return { deviceName, extensionStatus };
};
