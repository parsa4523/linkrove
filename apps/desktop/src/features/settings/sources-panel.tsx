// Browsers panel: live connected extension count, per-browser Pause/Resume,
// and Remove for offline browser entries.
import { mintSourceId } from "@bookmark/schema/ids";
import { sources as sourceQueries } from "@bookmark/schema/queries";
import {
  browserSourceDelete,
  browserSourceUpsert,
} from "@bookmark/schema/writes";
import { sqliteFalse } from "@evolu/common";
import type { DateIso } from "@evolu/common";

import { applyLibraryWrites } from "../../evolu/apply";
import { useEvolu, useQuery } from "../../evolu/store";
import type { ExtensionStatus } from "../../lib/bridge";
import { sourceClientIdOf, sourceViewOf } from "../../lib/library";
import type { SourceView } from "../../lib/library";
import { StatusRow } from "../../ui/status-row";

interface SourcesPanelProps {
  readonly extensionStatus: ExtensionStatus;
}

const formatBrowserName = (sourceId: string): string => {
  const prefix = sourceId.split(":")[0] ?? sourceId;
  if (prefix === "") {
    return "Browser";
  }
  return prefix.charAt(0).toUpperCase() + prefix.slice(1);
};

const statusTextOf = (view: SourceView, connected: boolean): string => {
  if (!view.enabled) {
    return connected ? "paused" : "paused · offline";
  }
  if (view.error !== null) {
    return `error — ${view.error}`;
  }
  return connected ? "connected" : "offline";
};

export const SourcesPanel = ({ extensionStatus }: SourcesPanelProps) => {
  const evolu = useEvolu();
  const rows = useQuery(sourceQueries.status());
  const connectedIds = new Set(
    extensionStatus.clients.map((client) => client.browserClientId)
  );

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
        isDeleted: sqliteFalse,
        lastIngestAt,
        path: view.path,
        sourceKey: view.id,
        status: nextEnabled ? "ok" : "paused",
      }),
    ]);
  };

  const removeSource = (view: SourceView): void => {
    applyLibraryWrites(evolu, [browserSourceDelete(mintSourceId(view.id))]);
  };

  const views = rows.map(sourceViewOf);

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-ink text-md font-semibold">Browsers</h2>
        <p className="text-ink-soft text-xs">
          {extensionStatus.connected > 0
            ? `${String(extensionStatus.connected)} browser ${
                extensionStatus.connected === 1 ? "extension" : "extensions"
              } connected — new bookmarks import automatically; deletions are never synced.`
            : "No browsers connected right now. Open a browser with the Bookmark extension installed, or install it in Chrome, Firefox, Edge, Brave, Arc, or Vivaldi."}
        </p>
      </header>
      <ul className="flex flex-col gap-2">
        {views.map((view) => {
          const connected = connectedIds.has(sourceClientIdOf(view));
          return (
            <li key={view.id}>
              <StatusRow
                action={{
                  label: view.enabled ? "Pause" : "Resume",
                  onClick: () => {
                    toggleEnabled(view);
                  },
                }}
                dot={connected && view.enabled ? "ok" : "idle"}
                name={formatBrowserName(view.id)}
                secondaryAction={
                  connected
                    ? undefined
                    : {
                        label: "Remove",
                        onClick: () => {
                          removeSource(view);
                        },
                      }
                }
                status={statusTextOf(view, connected)}
                when={
                  view.lastIngestAt === null
                    ? "no imports yet"
                    : `imported ${view.lastIngestAt.toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}`
                }
              />
            </li>
          );
        })}
        {views.length === 0 ? (
          <li className="text-ink-faint text-xs">No browsers paired yet.</li>
        ) : null}
      </ul>
    </section>
  );
};
