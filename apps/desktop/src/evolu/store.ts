import {
  AppName,
  Mnemonic,
  createConsole,
  createEvoluApp,
  mnemonicToOwnerSecret,
} from "@evolu/common";
import {
  createOwnerWebSocketTransport,
  RelayUrl,
} from "@evolu/common/local-first";
import type {
  AppOwnerEvolu,
  EvoluDeps,
  OwnerSyncStatus,
  OwnerTransport,
  UnuseOwner,
} from "@evolu/common/local-first";
import { createEvoluBinding } from "@evolu/react";
import { createEvoluDeps } from "@evolu/react-web";
import { createRun } from "@evolu/web";
// Evolu bootstrap: one Run + shared deps, the typed React binding, and the
// app promise created once at module scope (the Run must outlive the app).
// Sync transports come from Electron main's SyncCoordinator (local loopback
// relay + authenticated peer bridges for mDNS/Tailscale + custom relays) and
// update dynamically via evolu.useOwner as peers/relays change or owners switch.
import type { BookmarkSchema } from "@linkrove/schema/schema";
import { bookmarkIndexes, bookmarkSchema } from "@linkrove/schema/schema";
import { useSyncExternalStore } from "react";

import { EMPTY_SYNC_SNAPSHOT, bookmarkBridge } from "../lib/bridge";
import type { SyncSnapshot } from "../lib/bridge";

const run = createRun(
  createEvoluDeps({
    console: createConsole({ level: import.meta.env.DEV ? "log" : "warn" }),
  })
);

export type AppEvolu = AppOwnerEvolu<BookmarkSchema>;

/** Shared deps: syncState feeds useOwnerSyncStatus; evoluError surfaces errors. */
export const evoluDeps: EvoluDeps = run.deps;

evoluDeps.evoluError.subscribe(() => {
  const error = evoluDeps.evoluError.get();
  if (error !== null) {
    console.error("[evolu] database error:", error);
  }
});

const binding = createEvoluBinding<BookmarkSchema>();

export const { EvoluAppProvider, useEvolu, useEvoluApp, useQueries, useQuery } =
  binding;
export const useOwnerSyncStatus = (): OwnerSyncStatus =>
  binding.useOwnerSyncStatus(evoluDeps.syncState);

/** The app promise for the root provider; created exactly once. */
export const appPromise = run.orThrow(
  createEvoluApp(bookmarkSchema, {
    appName: AppName.orThrow("linkrove"),
    auth: { type: "InstantStart" },
    createFirstAppOwner: true,
    indexes: bookmarkIndexes,
    // Sync is managed below once owner registration and SyncCoordinator load.
    transports: [],
  })
);

// --- Live SyncSnapshot external store ---

let currentSyncSnapshot: SyncSnapshot = EMPTY_SYNC_SNAPSHOT;
const syncListeners = new Set<() => void>();

const setSyncSnapshot = (next: SyncSnapshot): void => {
  currentSyncSnapshot = next;
  for (const listener of syncListeners) {
    listener();
  }
};

const subscribeSyncSnapshot = (listener: () => void): (() => void) => {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
};

const getSyncSnapshot = (): SyncSnapshot => currentSyncSnapshot;

export const useSyncSnapshot = (): SyncSnapshot =>
  useSyncExternalStore(subscribeSyncSnapshot, getSyncSnapshot);

// --- Dynamic transport reconciliation ---

const buildTransports = (
  ownerId: string,
  urls: readonly string[]
): OwnerTransport[] => {
  const seen = new Set<string>();
  const transports: OwnerTransport[] = [];
  for (const rawUrl of urls) {
    if (rawUrl === "" || seen.has(rawUrl)) {
      continue;
    }
    const parsed = RelayUrl.fromUnknown(rawUrl);
    if (!parsed.ok) {
      continue;
    }
    seen.add(rawUrl);
    transports.push(
      createOwnerWebSocketTransport({
        ownerId: ownerId as Parameters<
          typeof createOwnerWebSocketTransport
        >[0]["ownerId"],
        url: parsed.value,
      })
    );
  }
  return transports;
};

void (async () => {
  try {
    const bridge = bookmarkBridge();
    const app = await appPromise;

    let activeOwnerId: string | null = null;
    let activeEvoluInstance: AppEvolu | null = null;
    let activeUnuse: UnuseOwner | null = null;
    let activeTransportKey = "";
    let fallbackUrls: readonly string[] = [];
    let reconcileQueue: Promise<void> = Promise.resolve();

    const releaseActiveTransports = (): void => {
      activeUnuse?.();
      activeUnuse = null;
      activeTransportKey = "";
    };

    const runReconcile = async (): Promise<void> => {
      const current = app.current.get();
      if (current === null) {
        releaseActiveTransports();
        activeOwnerId = null;
        activeEvoluInstance = null;
        return;
      }
      const ownerId = current.appOwner.id;
      const evolu = await current.evolu;
      // Bail if current changed while awaiting current.evolu.
      if (app.current.get()?.appOwner.id !== ownerId) {
        return;
      }

      if (activeEvoluInstance !== evolu) {
        releaseActiveTransports();
        activeEvoluInstance = evolu;
      }

      if (activeOwnerId !== ownerId) {
        await bridge.registerEvoluOwnerId(ownerId);
        activeOwnerId = ownerId;
      }

      const urls =
        currentSyncSnapshot.desiredRelayUrls.length > 0
          ? currentSyncSnapshot.desiredRelayUrls
          : fallbackUrls;
      const transports = buildTransports(ownerId, urls);
      if (transports.length === 0) {
        releaseActiveTransports();
        return;
      }

      const nextKey = `${ownerId}|${transports.map((t) => t.url).join(",")}`;
      if (nextKey === activeTransportKey) {
        return;
      }

      // Register the new transport set BEFORE calling previous unuse() so
      // Evolu's reference-counted WebSocket connections stay open seamlessly.
      const prevUnuse = activeUnuse;
      const [first, ...rest] = transports;
      if (first === undefined) {
        releaseActiveTransports();
        return;
      }
      activeUnuse = evolu.useOwner(current.appOwner, [first, ...rest]);
      activeTransportKey = nextKey;
      prevUnuse?.();
    };

    const reconcileTransports = (): Promise<void> => {
      const previous = reconcileQueue;
      const task = (async () => {
        await previous;
        try {
          await runReconcile();
        } catch (error) {
          console.error("[evolu] transport reconciliation failed:", error);
        }
      })();
      reconcileQueue = task;
      return task;
    };

    bridge.onSyncState((snapshot) => {
      setSyncSnapshot(snapshot);
      void reconcileTransports();
    });

    bridge.onSyncPairingCompleted((event) => {
      void (async () => {
        try {
          const currentOwnerId = app.current.get()?.appOwner.id;
          if (event.ownerId === currentOwnerId) {
            return;
          }
          const parsed = Mnemonic.fromUnknown(event.ownerMnemonic);
          if (!parsed.ok) {
            return;
          }
          await app.add(mnemonicToOwnerSecret(parsed.value));
        } catch (error) {
          console.error("[evolu] pairing owner switch failed:", error);
        }
      })();
    });

    app.current.subscribe(() => {
      void reconcileTransports();
    });

    const [config, initialSync] = await Promise.all([
      bridge.getConfig(),
      bridge.syncGetState(),
    ]);
    if (config.localRelayPort > 0) {
      fallbackUrls = [`ws://127.0.0.1:${String(config.localRelayPort)}/`];
    }
    setSyncSnapshot(initialSync);
    await reconcileTransports();
  } catch (error) {
    console.warn("[evolu] sync bootstrap skipped:", error);
  }
})();

/**
 * The AppOwner instance for non-React consumers (diff-apply, actuator).
 * App sets it on mount; bridge handlers registered from App's effects only
 * run after it is set.
 */
let activeEvolu: AppEvolu | null = null;
export const setActiveEvolu = (evolu: AppEvolu | null): void => {
  activeEvolu = evolu;
};
export const activeEvoluOrNull = (): AppEvolu | null => activeEvolu;
