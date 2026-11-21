// Evolu bootstrap: one Run + shared deps, the typed React binding, and the
// app promise created once at module scope (the Run must outlive the app).
// The embedded relay (Electron main, a later phase) serves
// ws://127.0.0.1:49872; the renderer never waits on it — Evolu queues and
// reconnects on its parent's own, so the UI renders with the relay down.
import type { BookmarkSchema } from "@bookmark/schema/schema";
import { bookmarkIndexes, bookmarkSchema } from "@bookmark/schema/schema";
import {
  AppName,
  WebSocketUrl,
  createConsole,
  createEvoluApp,
} from "@evolu/common";
import type {
  AppOwnerEvolu,
  EvoluDeps,
  OwnerSyncStatus,
} from "@evolu/common/local-first";
import { createEvoluBinding } from "@evolu/react";
import { createEvoluDeps } from "@evolu/react-web";
import { createRun } from "@evolu/web";

/** The embedded relay (Evolu main process) endpoint. */
export const RELAY_WS_URL = "ws://127.0.0.1:49872/";

const run = createRun(
  createEvoluDeps({
    console: createConsole({ level: "log" }),
  })
);

export type AppEvolu = AppOwnerEvolu<BookmarkSchema>;

/** Shared deps: syncState feeds useOwnerSyncStatus; evoluError the boundary. */
export const evoluDeps: EvoluDeps = run.deps;

const binding = createEvoluBinding<BookmarkSchema>();

export const { EvoluAppProvider, useEvolu, useEvoluApp, useQuery } = binding;
export const useOwnerSyncStatus = (): OwnerSyncStatus =>
  binding.useOwnerSyncStatus(evoluDeps.syncState);

/** The app promise for the root provider; created exactly once. */
export const appPromise = run.orThrow(
  createEvoluApp(bookmarkSchema, {
    appName: AppName.orThrow("bookmark"),
    auth: { type: "InstantStart" },
    createFirstAppOwner: true,
    indexes: bookmarkIndexes,
    transports: [
      { type: "WebSocket", url: WebSocketUrl.orThrow(RELAY_WS_URL) },
    ],
  })
);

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
