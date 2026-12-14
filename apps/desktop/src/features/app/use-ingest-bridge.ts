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
  clients: readonly ConnectedExtension[],
  isActive: () => boolean
): Promise<void> => {
  for (const client of clients) {
    if (!isActive()) {
      return;
    }
    const sourceKey = makeSourceKey(client.browser, client.browserClientId);
    const sourceId = mintSourceId(sourceKey);
    // oxlint-disable-next-line no-await-in-loop -- serial check per client
    const [existing] = await evolu.loadQuery(sourceQueries.byId(sourceId));
    if (!isActive()) {
      return;
    }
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
    let active = true;
    setActiveEvolu(evolu);
    const bridge = bookmarkBridge();
    const isActive = (): boolean => active;
    const applyStatus = (status: ExtensionStatus): void => {
      if (!active) {
        return;
      }
      setExtensionStatus(status);
      void ensureConnectedSources(evolu, status.clients, isActive);
    };
    const unsubscribes = [
      bridge.onExtensionStatus(applyStatus),
      bridge.onSensorBatch((batch) => {
        if (active) {
          void handleSensorBatch(evolu, batch);
        }
      }),
    ];
    const hydrate = async (): Promise<void> => {
      try {
        const [config, status] = await Promise.all([
          bridge.getConfig(),
          bridge.getExtensionStatus(),
        ]);
        if (!active) {
          return;
        }
        setDeviceName(config.deviceName);
        applyStatus(status);
        await bridge.markIngestReady();
      } catch {
        // Plain-browser dev: keep placeholder values.
      }
    };
    void hydrate();
    return () => {
      active = false;
      setActiveEvolu(null);
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  }, [evolu]);

  return { deviceName, extensionStatus };
};
