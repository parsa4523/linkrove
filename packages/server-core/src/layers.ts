// Layer compositions:
// - AppLive: full Electron main runtime (Config, Logger, SqlClient, gateway,
//   ingest watch, host sync server).
// - RelayLive: relay-only runtime (Config, Logger, SqlClient, host sync server).
import { homedir } from "node:os";
import path from "node:path";

import { Layer } from "effect";

import { CaptureStoreLive } from "./capture-store.ts";
import type { CaptureStore } from "./capture-store.ts";
import { makeConfigLayer } from "./config.ts";
import type { Config, ConfigLayerArgs } from "./config.ts";
import type { ExtensionGateway } from "./extension-gateway.ts";
import { ExtensionGatewayLive } from "./extension-gateway.ts";
import type { HostSyncServer } from "./host-sync-server.ts";
import { HostSyncServerLive } from "./host-sync-server.ts";
import type { IngestWatch } from "./ingest-watch.ts";
import { IngestWatchLive } from "./ingest-watch.ts";
import { LoggerLive } from "./logger.ts";
import type { Logger } from "./logger.ts";
import { SqlClientLive } from "./sql.ts";
import type { SqlClient } from "./sql.ts";

export type AppServices =
  | Config
  | Logger
  | SqlClient
  | CaptureStore
  | ExtensionGateway
  | IngestWatch
  | HostSyncServer;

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

const defaultRelayDataDir = (): string =>
  process.env.BOOKMARK_RELAY_DATA ?? "./relay-data";

export const makeAppLive = (
  args: ConfigLayerArgs
): Layer.Layer<AppServices> => {
  const core = coreFromConfig(makeConfigLayer(args));
  return Layer.mergeAll(
    core,
    ExtensionGatewayLive.pipe(Layer.provide(core)),
    IngestWatchLive.pipe(Layer.provide(core)),
    HostSyncServerLive.pipe(Layer.provide(core))
  );
};

export const makeRelayLive = (
  args: ConfigLayerArgs
): Layer.Layer<Config | Logger | SqlClient | HostSyncServer> => {
  const core = coreFromConfig(makeConfigLayer(args));
  return Layer.mergeAll(core, HostSyncServerLive.pipe(Layer.provide(core)));
};

export const AppLive: Layer.Layer<AppServices> = makeAppLive({
  userDataDir: defaultUserDataDir(),
});

export const RelayLive: Layer.Layer<
  Config | Logger | SqlClient | HostSyncServer
> = makeRelayLive({
  relayDataDir: defaultRelayDataDir(),
  userDataDir: defaultRelayDataDir(),
});
