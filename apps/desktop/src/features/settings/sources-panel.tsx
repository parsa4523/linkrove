// Browsers panel: connected extension status and per-browser Pause/Resume
// control backed by local `_browserSource` rows.
import { mintSourceId } from "@bookmark/schema/ids";
import { sources as sourceQueries } from "@bookmark/schema/queries";
import { browserSourceUpsert } from "@bookmark/schema/writes";
import type { DateIso } from "@evolu/common";
import { useEffect, useState } from "react";

import { applyLibraryWrites } from "../../evolu/apply";
import { useEvolu, useQuery } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import type { ExtensionStatus } from "../../lib/bridge";
import { sourceViewOf } from "../../lib/library";
import type { SourceView } from "../../lib/library";
import { StatusRow } from "../../ui/status-row";

const formatBrowserName = (sourceId: string): string => {
  const prefix = sourceId.split(":")[0] ?? sourceId;
  if (prefix === "") {
    return "Browser";
  }
  return prefix.charAt(0).toUpperCase() + prefix.slice(1);
};

const statusTextOf = (view: SourceView): string => {
  if (!view.enabled) {
    return "paused";
  }
  return view.error === null ? "importing" : `error — ${view.error}`;
};

export const SourcesPanel = () => {
  const evolu = useEvolu();
  const rows = useQuery(sourceQueries.status());
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus>({
    connected: 0,
  });

  const toggleEnabled = (view: SourceView): void => {
    const nextEnabled = !view.enabled;
    const lastIngestAt =
      view.lastIngestAt === null
        ? null
        : (view.lastIngestAt.toISOString() as DateIso);
    applyLibraryWrites(evolu, [
      browserSourceUpsert(mintSourceId(view.id), {
        enabled: nextEnabled,
        error: view.error,
        lastIngestAt,
        path: view.path,
        sourceKey: view.id,
        status: nextEnabled ? "ok" : "paused",
      }),
    ]);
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
            ? `${String(extensionStatus.connected)} browser ${
                extensionStatus.connected === 1 ? "extension" : "extensions"
              } connected — new bookmarks import automatically; deletions are never synced.`
            : "Install the Bookmark extension in Chrome, Firefox, Edge, Brave, Arc, or Vivaldi to import bookmarks automatically."}
        </p>
      </header>
      <ul className="flex flex-col gap-2">
        {views.map((view) => (
          <li key={view.id}>
            <StatusRow
              action={{
                label: view.enabled ? "Pause" : "Resume",
                onClick: () => {
                  toggleEnabled(view);
                },
              }}
              dot={view.enabled ? "ok" : "idle"}
              name={formatBrowserName(view.id)}
              status={statusTextOf(view)}
              when={
                view.lastIngestAt === null
                  ? "never"
                  : `imported ${view.lastIngestAt.toLocaleTimeString()}`
              }
            />
          </li>
        ))}
        {views.length === 0 ? (
          <li className="text-ink-faint text-xs">No browsers connected yet.</li>
        ) : null}
      </ul>
    </section>
  );
};
