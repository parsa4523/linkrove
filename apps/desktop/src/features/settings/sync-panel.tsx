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
        <h2 className="text-sm font-semibold text-neutral-100">Sync</h2>
        <p className="flex items-center gap-2 text-xs text-neutral-500">
          <span
            className={`inline-block size-2 rounded-full ${
              synced ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {synced
            ? "Synced"
            : `${status.pendingCount} event(s) pending · local ${status.localHead} · upstream ${status.upstreamHead}`}
        </p>
      </header>
      <ul className="flex flex-col gap-2">
        {peers.map((peer) => (
          <li
            className="flex items-center gap-3 rounded bg-neutral-900 px-3 py-2 text-xs"
            key={peer.id}
          >
            <span className="text-neutral-200">
              {peer.name === "" ? peer.id : peer.name}
            </span>
            <span className="text-neutral-500">{peer.platform}</span>
            <span className="ml-auto text-neutral-600">
              {peer.lastSeenAt === null
                ? "never seen"
                : peer.lastSeenAt.toLocaleString()}
            </span>
          </li>
        ))}
        {peers.length === 0 ? (
          <li className="text-xs text-neutral-500">No known peers.</li>
        ) : null}
      </ul>
    </section>
  );
};
