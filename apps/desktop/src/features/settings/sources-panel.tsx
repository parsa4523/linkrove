import { sources as sourceQueries } from "@bookmark/schema/queries";
// Sources panel: per-browser ingest source status rows and the extension
// connection status. (Pairing-token rotation moved out with the renderer's
// LiveStore era; main-process IPC keeps the channel until P5 cleans up.)
import { useEffect, useState } from "react";

import { useQuery } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import type { BridgeConfig, ExtensionStatus } from "../../lib/bridge";
import { sourceViewOf } from "../../lib/library";
import { StatusRow } from "../../ui/status-row";

const REQUEST_REINGEST_LABEL = "Reingest";

const reingest = (sourceId: string): void => {
  const request = async (): Promise<void> => {
    try {
      await bookmarkBridge().requestReingest(sourceId);
    } catch {
      // Bridge unavailable (browser dev) or main-process request failed.
    }
  };
  void request();
};

export const SourcesPanel = () => {
  const rows = useQuery(sourceQueries.status());
  const [config, setConfig] = useState<BridgeConfig | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });

  useEffect(() => {
    const bridge = bookmarkBridge();
    const unsubscribe = bridge.onExtensionStatus(setExtensionStatus);
    const loadConfig = async (): Promise<void> => {
      try {
        setConfig(await bridge.getConfig());
      } catch {
        // Config stays null; the header simply omits the config line.
      }
    };
    void loadConfig();
    return unsubscribe;
  }, []);

  const views = rows.map(sourceViewOf);

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-ink text-sm font-semibold">Sources</h2>
        <p className="text-ink-soft text-xs">
          Browser extension:{" "}
          {extensionStatus.connected > 0
            ? `${String(extensionStatus.connected)} connected`
            : "not connected"}
        </p>
        {config === null ? null : (
          <p className="text-ink-soft text-xs">
            Device {config.deviceName} · pairing token{" "}
            {config.hasPairingToken ? "configured" : "missing"} · extension port{" "}
            {String(config.extensionPort)} · relay{" "}
            {config.relayEnabled ? `on :${String(config.relayPort)}` : "off"}
          </p>
        )}
      </header>
      <ul className="flex flex-col gap-2">
        {views.map((view) => (
          <li key={view.id}>
            <StatusRow
              action={{
                label: REQUEST_REINGEST_LABEL,
                onClick: () => {
                  reingest(view.id);
                },
              }}
              dot={view.enabled ? "ok" : "idle"}
              name={view.id}
              path={view.path}
              status={
                view.error === null ? view.status : `error — ${view.error}`
              }
              when={
                view.lastIngestAt === null
                  ? "never"
                  : `ingested ${view.lastIngestAt.toLocaleTimeString()}`
              }
            />
          </li>
        ))}
        {views.length === 0 ? (
          <li className="text-ink-faint text-xs">
            No browser sources registered yet.
          </li>
        ) : null}
      </ul>
    </section>
  );
};
