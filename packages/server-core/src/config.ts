// Config service: file-backed paths and ports for the Electron main process.
// All state lives under a caller-supplied userData directory (Electron
// `app.getPath("userData")`).
import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";

import { EXTENSION_WS_PORT, RELAY_PORT } from "@linkrove/extension-protocol";
import { Context, Effect, Layer } from "effect";

const MIN_PORT = 1;
const MAX_PORT = 65_535;
const DECIMAL_RADIX = 10;
const PORT_DIGITS_REGEX = /^(?<digits>\d+)$/u;

export interface ConfigPaths {
  readonly cacheDbPath: string;
  readonly capturesDir: string;
  readonly logsDir: string;
  readonly pairedClientsPath: string;
  readonly syncStatePath: string;
  readonly userDataDir: string;
}

export interface ConfigPorts {
  readonly extension: number;
  readonly relay: number;
}

export interface ConfigService {
  readonly deviceName: string;
  readonly paths: ConfigPaths;
  readonly ports: ConfigPorts;
}

export class Config extends Context.Service<Config, ConfigService>()(
  "linkrove/server-core/Config"
) {}

/** Parse an env-provided port, falling back when absent or out of range. */
export const envPort = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!PORT_DIGITS_REGEX.test(trimmed)) {
    return fallback;
  }
  const parsed = Number.parseInt(trimmed, DECIMAL_RADIX);
  const inRange =
    Number.isInteger(parsed) && parsed >= MIN_PORT && parsed <= MAX_PORT;
  return inRange ? parsed : fallback;
};

export interface ConfigLayerArgs {
  readonly deviceName?: string;
  readonly userDataDir: string;
}

export const makeConfigLayer = (args: ConfigLayerArgs): Layer.Layer<Config> =>
  Layer.effect(
    Config,
    Effect.sync(() => {
      mkdirSync(args.userDataDir, { recursive: true });
      const logsDir = path.join(args.userDataDir, "logs");
      mkdirSync(logsDir, { recursive: true });
      const capturesDir = path.join(args.userDataDir, "captures");
      mkdirSync(capturesDir, { recursive: true });

      const paths: ConfigPaths = {
        cacheDbPath: path.join(args.userDataDir, "desktop-cache.db"),
        capturesDir,
        logsDir,
        pairedClientsPath: path.join(args.userDataDir, "paired-clients.json"),
        syncStatePath: path.join(args.userDataDir, "sync-state.json"),
        userDataDir: args.userDataDir,
      };
      const ports: ConfigPorts = {
        extension: envPort(
          process.env.BOOKMARK_EXTENSION_PORT,
          EXTENSION_WS_PORT
        ),
        relay: RELAY_PORT,
      };
      const deviceName = args.deviceName ?? hostname();

      return Config.of({
        deviceName,
        paths,
        ports,
      });
    })
  );
