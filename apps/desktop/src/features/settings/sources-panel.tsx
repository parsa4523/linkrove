// Sources panel: per-browser ingest source status rows, extension connection
// status, pairing token presence + rotate, and a per-source reingest button.
import { sources as sourceQueries } from "@bookmark/schema/queries";
import { useEffect, useState } from "react";

import { bookmarkBridge } from "../../lib/bridge";
import type { BridgeConfig, ExtensionStatus } from "../../lib/bridge";
import { useAppStore } from "../../livestore/store";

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
        <button
          className="bg-surface-muted text-ink hover:bg-line w-fit rounded-xl px-3 py-1.5 text-xs font-medium"
          onClick={() => {
            void rotateToken();
          }}
          type="button"
        >
          Rotate pairing token
        </button>
        {pairingToken === null || pairingToken === "" ? null : (
          <p className="bg-surface-muted rounded-xl px-2 py-1 font-mono text-xs text-emerald-500">
            New token (shown once): {pairingToken}
          </p>
        )}
      </header>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li
            className="bg-surface-muted flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs"
            key={row.id}
          >
            <span className="text-ink font-mono">{row.id}</span>
            <span className="text-ink-soft">{row.status}</span>
            <span
              className={row.enabled ? "text-emerald-500" : "text-ink-faint"}
            >
              {row.enabled ? "enabled" : "disabled"}
            </span>
            <span className="text-ink-faint truncate">{row.path}</span>
            {row.error === null ? null : (
              <span className="truncate text-red-500">{row.error}</span>
            )}
            <span className="text-ink-faint ml-auto">
              {row.lastIngestAt === null
                ? "never"
                : `ingested ${row.lastIngestAt.toLocaleTimeString()}`}
            </span>
            <button
              className="bg-surface text-ink shadow-card hover:bg-canvas rounded-lg px-2 py-1"
              onClick={() => reingest(row.id)}
              type="button"
            >
              {REQUEST_REINGEST_LABEL}
            </button>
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
