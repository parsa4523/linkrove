import { sources as sourceQueries } from "@bookmark/schema/queries";
// Sources panel: per-browser ingest source status rows and the extension
// connection status. (Pairing-token rotation moved out of the renderer;
// the main-process IPC channel stays for the extension gateway.)
import { useEffect, useState } from "react";

import { useQuery } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import type { ExtensionStatus } from "../../lib/bridge";
import { sourceViewOf } from "../../lib/library";
import { StatusRow } from "../../ui/status-row";

const REQUEST_REINGEST_LABEL = "Reingest";
const REQUEST_REINGEST_BUSY_LABEL = "Requesting…";

export const SourcesPanel = () => {
  const rows = useQuery(sourceQueries.status());
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });
  const [reingestingId, setReingestingId] = useState<string | null>(null);

  const reingest = (sourceId: string): void => {
    const request = async (): Promise<void> => {
      setReingestingId(sourceId);
      try {
        await bookmarkBridge().requestReingest(sourceId);
      } catch {
        // Bridge unavailable (browser dev) or main-process request failed.
      } finally {
        setReingestingId(null);
      }
    };
    void request();
  };

  useEffect(() => {
    const bridge = bookmarkBridge();
    const unsubscribe = bridge.onExtensionStatus(setExtensionStatus);
    return unsubscribe;
  }, []);

  const views = rows.map(sourceViewOf);

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-ink text-[15px] font-semibold">Browsers</h2>
        <p className="text-ink-soft text-xs">
          {extensionStatus.connected > 0
            ? `Connected — bookmarks sync both ways while the app is open.`
            : "No browser connected. Install the Bookmark extension and it will pair automatically."}
        </p>
      </header>
      <ul className="flex flex-col gap-2">
        {views.map((view) => (
          <li key={view.id}>
            <StatusRow
              action={{
                label:
                  reingestingId === view.id
                    ? REQUEST_REINGEST_BUSY_LABEL
                    : REQUEST_REINGEST_LABEL,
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
