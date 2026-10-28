// LiveStore store wiring: persisted OPFS adapter + leader worker + optional
// relay sync backend. The adapter is built once, after the preload bridge
// reports whether the sync relay is enabled (plain-browser dev runs local-only).
// The relay URL reaches the worker as a `syncUrl` query parameter because
// workers cannot access the preload bridge and makeWorker runs at module init.
import { schema } from "@bookmark/schema/livestore/schema";
import {
  makePersistedAdapter,
  makeSingleTabAdapter,
} from "@livestore/adapter-web";
// oxlint-disable-next-line import/default -- Vite virtual module (?sharedworker)
import LiveStoreSharedWorker from "@livestore/adapter-web/shared-worker?sharedworker";
import type { Adapter, Store } from "@livestore/livestore";
import { useStore } from "@livestore/react";
import type { ReactApi } from "@livestore/react";
import { use } from "react";
import { unstable_batchedUpdates } from "react-dom";

import { bookmarkBridge } from "../lib/bridge";
import type { BridgeConfig } from "../lib/bridge";
// oxlint-disable-next-line import/default -- Vite virtual module (?worker&url)
import liveStoreWorkerUrl from "./livestore.worker.ts?worker&url";

const STORE_ID = "bookmarks";
const DEFAULT_RELAY_HOST = "ws://127.0.0.1";

export type AppStore = Store<typeof schema> & ReactApi;

interface AppStoreOptions {
  readonly adapter: Adapter;
}

let optionsPromise: Promise<AppStoreOptions> | undefined;
let resetNextAdapter = false;

const relayUrlFromConfig = (config: BridgeConfig): string | undefined =>
  config.relayEnabled ? `${DEFAULT_RELAY_HOST}:${config.relayPort}` : undefined;

const makeWorkerFactory = (
  relayUrl: string | undefined
): ((options: { name: string }) => Worker) => {
  const workerUrl = new URL(liveStoreWorkerUrl, import.meta.url);
  if (relayUrl !== undefined) {
    workerUrl.searchParams.set("syncUrl", relayUrl);
  }
  return (options) =>
    new Worker(workerUrl, { name: options.name, type: "module" });
};

const buildOptions = (resetPersistence: boolean): Promise<AppStoreOptions> => {
  const promise = (async (): Promise<AppStoreOptions> => {
    const config = await bookmarkBridge().getConfig();
    const worker = makeWorkerFactory(relayUrlFromConfig(config));
    // Dev runs LiveStore's single-tab mode (upstream's supported fallback,
    // same code path as browsers without SharedWorker). The shared-worker
    // relay realm cannot be made internally consistent under vite dev — its
    // raw relative-import graph coexists with leaked optimized deps chunks,
    // leaving two Effect/@livestore-common generations in one realm whose
    // schema decode then rejects valid RPC payloads ("Expected an integer at
    // cursor.global"), dying the client-session boot. Single-tab mode drops
    // the shared worker entirely; page + leader worker were always
    // consistent. Prod keeps the shared worker (single bundle, no split).
    const adapter = import.meta.env.DEV
      ? makeSingleTabAdapter({
          resetPersistence,
          storage: { type: "opfs" },
          worker,
        })
      : makePersistedAdapter({
          resetPersistence,
          sharedWorker: LiveStoreSharedWorker,
          storage: { type: "opfs" },
          worker,
        });
    return { adapter };
  })();
  return promise;
};

const loadOptions = (): Promise<AppStoreOptions> => {
  if (optionsPromise === undefined || resetNextAdapter) {
    const resetPersistence = resetNextAdapter;
    resetNextAdapter = false;
    optionsPromise = buildOptions(resetPersistence);
  }
  return optionsPromise;
};

/**
 * Flags the adapter for a rebuild with `resetPersistence: true`, wiping the
 * local app DB + eventlog on the next boot. Used by the error boundary.
 */
export const resetLocalStore = (): void => {
  resetNextAdapter = true;
};

export const useAppStore = (): AppStore => {
  const options = use(loadOptions());
  return useStore({
    adapter: options.adapter,
    batchUpdates: unstable_batchedUpdates,
    schema,
    storeId: STORE_ID,
  });
};
