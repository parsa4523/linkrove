// Sync panel: LiveStore sync status (from store.useSyncStatus) + known peers.
import { sync as syncQueries } from "@bookmark/schema/queries";

import { useAppStore } from "../../livestore/store";

export const SyncPanel = () => {
  const store = useAppStore();
  const status = store.useSyncStatus();
  const peers = store.useQuery(syncQueries.peers());
  const synced = status.isSynced;
  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-ink text-sm font-semibold">Sync</h2>
        <p className="text-ink-soft flex items-center gap-2 text-xs">
          <span
            className={`inline-block size-2 rounded-full ${
              synced ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {synced
            ? "Synced"
            : `${String(status.pendingCount)} event(s) pending · local ${status.localHead} · upstream ${status.upstreamHead}`}
        </p>
      </header>
      <ul className="flex flex-col gap-2">
        {peers.map((peer) => (
          <li
            className="bg-surface-muted flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs"
            key={peer.id}
          >
            <span className="text-ink">
              {peer.name === "" ? peer.id : peer.name}
            </span>
            <span className="text-ink-soft">{peer.platform}</span>
            <span className="text-ink-faint ml-auto">
              {peer.lastSeenAt === null
                ? "never seen"
                : peer.lastSeenAt.toLocaleString()}
            </span>
          </li>
        ))}
        {peers.length === 0 ? (
          <li className="text-ink-faint text-xs">No known peers.</li>
        ) : null}
      </ul>
    </section>
  );
};
