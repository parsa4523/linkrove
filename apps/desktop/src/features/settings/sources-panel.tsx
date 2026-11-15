// Sources panel: per-browser ingest source status rows, extension connection
// status, pairing token presence + rotate, and a per-source reingest button.
import { sources as sourceQueries } from "@bookmark/schema/queries";
import { useEffect, useState } from "react";

import { bookmarkBridge } from "../../lib/bridge";
import type { BridgeConfig, ExtensionStatus } from "../../lib/bridge";
import { useAppStore } from "../../livestore/store";
import { Button } from "../../ui/button";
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
  const store = useAppStore();
  const rows = store.useQuery(sourceQueries.status());
  const [config, setConfig] = useState<BridgeConfig | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });
  const [pairingToken, setPairingToken] = useState<string | null>(null);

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

  const rotateToken = async (): Promise<void> => {
    try {
      setPairingToken(await bookmarkBridge().rotatePairingToken());
    } catch {
      // Rotation failed; keep showing no token.
    }
  };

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
        <Button
          className="w-fit"
          onClick={() => {
            void rotateToken();
          }}
          shape="pill"
          size="sm"
          variant="soft"
        >
          Rotate pairing token
        </Button>
        {pairingToken === null || pairingToken === "" ? null : (
          <p className="bg-surface-muted rounded-xl px-2 py-1 font-mono text-xs text-emerald-500">
            New token (shown once): {pairingToken}
          </p>
        )}
      </header>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id}>
            <StatusRow
              action={{
                label: REQUEST_REINGEST_LABEL,
                onClick: () => {
                  reingest(row.id);
                },
              }}
              dot={row.enabled ? "ok" : "idle"}
              name={row.id}
              path={row.path}
              status={row.error === null ? row.status : `error — ${row.error}`}
              when={
                row.lastIngestAt === null
                  ? "never"
                  : `ingested ${row.lastIngestAt.toLocaleTimeString()}`
              }
            />
          </li>
        ))}
        {rows.length === 0 ? (
          <li className="text-ink-faint text-xs">
            No browser sources registered yet.
          </li>
        ) : null}
      </ul>
    </section>
  );
};
