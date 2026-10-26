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
        <h2 className="text-sm font-semibold text-neutral-100">Sources</h2>
        <p className="text-xs text-neutral-500">
          Browser extension:{" "}
          {extensionStatus.connected > 0
            ? `${extensionStatus.connected} connected`
            : "not connected"}
        </p>
        {config === null ? null : (
          <p className="text-xs text-neutral-500">
            Device {config.deviceName} · pairing token{" "}
            {config.hasPairingToken ? "configured" : "missing"} · extension port{" "}
            {config.extensionPort} · relay{" "}
            {config.relayEnabled ? `on :${config.relayPort}` : "off"}
          </p>
        )}
        <button
          className="w-fit rounded bg-neutral-800 px-3 py-1 text-xs text-neutral-100 hover:bg-neutral-700"
          onClick={() => {
            void rotateToken();
          }}
          type="button"
        >
          Rotate pairing token
        </button>
        {pairingToken === null || pairingToken === "" ? null : (
          <p className="rounded bg-neutral-900 px-2 py-1 font-mono text-xs text-emerald-300">
            New token (shown once): {pairingToken}
          </p>
        )}
      </header>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li
            className="flex items-center gap-3 rounded bg-neutral-900 px-3 py-2 text-xs"
            key={row.id}
          >
            <span className="font-mono text-neutral-200">{row.id}</span>
            <span className="text-neutral-500">{row.status}</span>
            <span
              className={row.enabled ? "text-emerald-400" : "text-neutral-600"}
            >
              {row.enabled ? "enabled" : "disabled"}
            </span>
            <span className="truncate text-neutral-600">{row.path}</span>
            {row.error === null ? null : (
              <span className="truncate text-red-300">{row.error}</span>
            )}
            <span className="ml-auto text-neutral-600">
              {row.lastIngestAt === null
                ? "never"
                : `ingested ${row.lastIngestAt.toLocaleTimeString()}`}
            </span>
            <button
              className="rounded bg-neutral-800 px-2 py-1 text-neutral-100 hover:bg-neutral-700"
              onClick={() => reingest(row.id)}
              type="button"
            >
              {REQUEST_REINGEST_LABEL}
            </button>
          </li>
        ))}
        {rows.length === 0 ? (
          <li className="text-xs text-neutral-500">
            No browser sources registered yet.
          </li>
        ) : null}
      </ul>
    </section>
  );
};
