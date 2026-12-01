// Layer compositions:
// - AppLive: full Electron main runtime (Config, Logger, SqlClient, capture
//   store, extension gateway, embedded Evolu relay, mDNS/Tailscale peer sync).
import { homedir } from "node:os";
import path from "node:path";

import { Layer } from "effect";

import { CaptureStoreLive } from "./capture-store.ts";
import type { CaptureStore } from "./capture-store.ts";
import { makeConfigLayer } from "./config.ts";
import type { Config, ConfigLayerArgs } from "./config.ts";
import type { EvoluRelay } from "./evolu-relay.ts";
import { EvoluRelayLive } from "./evolu-relay.ts";
import type { ExtensionGateway } from "./extension-gateway.ts";
import { ExtensionGatewayLive } from "./extension-gateway.ts";
import { LoggerLive } from "./logger.ts";
import type { Logger } from "./logger.ts";
import type { MdnsDiscovery } from "./mdns.ts";
import { MdnsDiscoveryLive } from "./mdns.ts";
import { SqlClientLive } from "./sql.ts";
import type { SqlClient } from "./sql.ts";
import type { SyncCoordinator } from "./sync-coordinator.ts";
import { SyncCoordinatorLive } from "./sync-coordinator.ts";
import type { Tailscale } from "./tailscale.ts";
import { TailscaleLive } from "./tailscale.ts";

export type AppServices =
  | Config
  | Logger
  | SqlClient
  | CaptureStore
  | ExtensionGateway
  | EvoluRelay
  | MdnsDiscovery
  | Tailscale
  | SyncCoordinator;

const coreFromConfig = (
  configLayer: Layer.Layer<Config>
): Layer.Layer<Config | Logger | SqlClient | CaptureStore> => {
  const core = Layer.mergeAll(
    configLayer,
    LoggerLive.pipe(Layer.provide(configLayer)),
    SqlClientLive.pipe(Layer.provide(configLayer))
  );
  return Layer.mergeAll(core, CaptureStoreLive.pipe(Layer.provide(core)));
};

const defaultUserDataDir = (): string =>
  process.env.BOOKMARK_USER_DATA_DIR ?? path.join(homedir(), ".bookmark");

export const makeAppLive = (
  args: ConfigLayerArgs
): Layer.Layer<AppServices> => {
  const core = coreFromConfig(makeConfigLayer(args));
  const base = Layer.mergeAll(
    core,
    ExtensionGatewayLive.pipe(Layer.provide(core)),
    EvoluRelayLive.pipe(Layer.provide(core)),
    MdnsDiscoveryLive.pipe(Layer.provide(core)),
    TailscaleLive
  );
  return Layer.mergeAll(base, SyncCoordinatorLive.pipe(Layer.provide(base)));
};

export const AppLive: Layer.Layer<AppServices> = makeAppLive({
  userDataDir: defaultUserDataDir(),
});
