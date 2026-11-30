// The renderer side of the ingest pipeline: subscribes to the preload bridge
// (extension status, sensor batches), ensures connected extensions have a
// `_browserSource` row immediately, loads device name, and signals readiness.
import { makeSourceKey, mintSourceId } from "@bookmark/schema/ids";
import { sources as sourceQueries } from "@bookmark/schema/queries";
import { browserSourceUpsert } from "@bookmark/schema/writes";
import { sqliteFalse } from "@evolu/common";
import { useEffect, useState } from "react";

import { applyLibraryWrites } from "../../evolu/apply";
import { setActiveEvolu } from "../../evolu/store";
import type { AppEvolu } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import type { ConnectedExtension, ExtensionStatus } from "../../lib/bridge";
import { handleSensorBatch } from "../../lib/diff-apply";

export interface IngestBridgeState {
  readonly deviceName: string | null;
  readonly extensionStatus: ExtensionStatus;
}

const ensureConnectedSources = async (
  evolu: AppEvolu,
  clients: readonly ConnectedExtension[]
): Promise<void> => {
  for (const client of clients) {
    const sourceKey = makeSourceKey(client.browser, client.browserClientId);
    const sourceId = mintSourceId(sourceKey);
    // oxlint-disable-next-line no-await-in-loop -- serial check per client
    const [existing] = await evolu.loadQuery(sourceQueries.byId(sourceId));
    if (existing === undefined) {
      applyLibraryWrites(evolu, [
        browserSourceUpsert(sourceId, {
          enabled: true,
          error: null,
          isDeleted: sqliteFalse,
          lastIngestAt: null,
          path: client.browserClientId,
          sourceKey,
          status: "ok",
        }),
      ]);
    }
  }
};

export const useIngestBridge = (evolu: AppEvolu): IngestBridgeState => {
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    clients: [],
    connected: 0,
  });

  useEffect(() => {
    setActiveEvolu(evolu);
    const bridge = bookmarkBridge();
    const applyStatus = (status: ExtensionStatus): void => {
      setExtensionStatus(status);
      void ensureConnectedSources(evolu, status.clients);
    };
    const unsubscribes = [
      bridge.onExtensionStatus(applyStatus),
      bridge.onSensorBatch((batch) => {
        void handleSensorBatch(evolu, batch);
      }),
    ];
    const hydrate = async (): Promise<void> => {
      try {
        const [config, status] = await Promise.all([
          bridge.getConfig(),
          bridge.getExtensionStatus(),
          bridge.markIngestReady(),
        ]);
        setDeviceName(config.deviceName);
        applyStatus(status);
      } catch {
        // Plain-browser dev: keep placeholder values.
      }
    };
    void hydrate();
    return () => {
      setActiveEvolu(null);
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  }, [evolu]);

  return { deviceName, extensionStatus };
};
