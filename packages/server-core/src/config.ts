/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// Config service: file-backed paths, ports and pairing-token management shared
// by the Electron main process and the relay app. All state lives under a
// caller-supplied userData directory (Electron `app.getPath("userData")` or a
// plain directory for the relay).
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import path from "node:path";

import { EXTENSION_WS_PORT, RELAY_PORT } from "@bookmark/extension-protocol";
import { Context, Effect, Layer, Schema } from "effect";

export const PAIRING_TOKEN_BYTES = 32;
export const PAIRING_TOKEN_LENGTH = PAIRING_TOKEN_BYTES * 2;

const TOKEN_PATTERN = /^[0-9a-f]{64}$/u;
const MIN_PORT = 1;
const MAX_PORT = 65_535;
const DECIMAL_RADIX = 10;

export interface ConfigPaths {
  readonly capturesDir: string;
  readonly logsDir: string;
  readonly pairedClientsPath: string;
  readonly pairingTokenPath: string;
  readonly relayDataDir: string;
  readonly relayDbPath: string;
  readonly relayEnabledFlagPath: string;
  readonly sourcesConfigPath: string;
  readonly userDataDir: string;
}

export interface ConfigPorts {
  readonly extension: number;
  readonly relay: number;
}

export class ConfigError extends Schema.TaggedError<ConfigError>()(
  "ConfigError",
  { cause: Schema.Defect(), message: Schema.String }
) {}

export interface ConfigService {
  readonly deviceName: string;
  readonly paths: ConfigPaths;
  readonly ports: ConfigPorts;
  readonly getToken: () => Effect.Effect<string, ConfigError>;
  readonly isRelayEnabled: () => Effect.Effect<boolean, ConfigError>;
  readonly rotateToken: () => Effect.Effect<string, ConfigError>;
  readonly setRelayEnabled: (
    enabled: boolean
  ) => Effect.Effect<void, ConfigError>;
}

export class Config extends Context.Service<Config, ConfigService>()(
  "bookmark/server-core/Config"
) {}

/** 32 random bytes as lowercase hex — the pairing token format. */
export const generateToken = (): string =>
  randomBytes(PAIRING_TOKEN_BYTES).toString("hex");

/** Pairing tokens must be 64 lowercase hex characters. */
export const isValidTokenFormat = (token: string): boolean =>
  TOKEN_PATTERN.test(token);

/** Constant-time pairing-token comparison; invalid formats never match. */
export const tokenMatches = (candidate: string, expected: string): boolean => {
  if (!isValidTokenFormat(candidate) || !isValidTokenFormat(expected)) {
    return false;
  }
  const candidateBytes = Buffer.from(candidate, "utf-8");
  const expectedBytes = Buffer.from(expected, "utf-8");
  return timingSafeEqual(candidateBytes, expectedBytes);
};

/** Parse an env-provided port, falling back when absent or out of range. */
export const envPort = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, DECIMAL_RADIX);
  const inRange =
    Number.isInteger(parsed) && parsed >= MIN_PORT && parsed <= MAX_PORT;
  return inRange ? parsed : fallback;
};

const attempt = <A>(
  message: string,
  thunk: () => A
): Effect.Effect<A, ConfigError> =>
  Effect.sync(thunk).pipe(
    Effect.catchDefect((defect) => new ConfigError({ cause: defect, message }))
  );

const readToken = (tokenPath: string): string => {
  if (existsSync(tokenPath)) {
    const existing = readFileSync(tokenPath, "utf-8").trim();
    if (isValidTokenFormat(existing)) {
      return existing;
    }
  }
  const token = generateToken();
  writeFileSync(tokenPath, `${token}\n`, { mode: 0o600 });
  return token;
};

export interface ConfigLayerArgs {
  readonly deviceName?: string;
  readonly relayDataDir?: string;
  readonly userDataDir: string;
}

export const makeConfigLayer = (args: ConfigLayerArgs): Layer.Layer<Config> =>
  Layer.effect(
    Config,
    Effect.sync(() => {
      mkdirSync(args.userDataDir, { recursive: true });
      const relayDataDir =
        args.relayDataDir ?? path.join(args.userDataDir, "relay-data");
      mkdirSync(relayDataDir, { recursive: true });
      const logsDir = path.join(args.userDataDir, "logs");
      mkdirSync(logsDir, { recursive: true });
      const capturesDir = path.join(args.userDataDir, "captures");
      mkdirSync(capturesDir, { recursive: true });

      const paths: ConfigPaths = {
        capturesDir,
        logsDir,
        pairedClientsPath: path.join(args.userDataDir, "paired-clients.json"),
        pairingTokenPath: path.join(args.userDataDir, "pairing-token"),
        relayDataDir,
        relayDbPath: path.join(relayDataDir, "relay.db"),
        relayEnabledFlagPath: path.join(args.userDataDir, "relay-enabled"),
        sourcesConfigPath: path.join(args.userDataDir, "sources.json"),
        userDataDir: args.userDataDir,
      };
      const ports: ConfigPorts = {
        extension: envPort(
          process.env.BOOKMARK_EXTENSION_PORT,
          EXTENSION_WS_PORT
        ),
        relay: envPort(process.env.BOOKMARK_RELAY_PORT, RELAY_PORT),
      };
      const deviceName = args.deviceName ?? hostname();

      return Config.of({
        deviceName,
        getToken: () =>
          attempt("read pairing token", () =>
            readToken(paths.pairingTokenPath)
          ),
        isRelayEnabled: () =>
          attempt("check relay flag", () =>
            existsSync(paths.relayEnabledFlagPath)
          ),
        paths,
        ports,
        rotateToken: () =>
          attempt("rotate pairing token", () => {
            const token = generateToken();
            writeFileSync(paths.pairingTokenPath, `${token}\n`, {
              mode: 0o600,
            });
            return token;
          }),
        setRelayEnabled: (enabled) =>
          attempt("set relay flag", () => {
            if (enabled) {
              writeFileSync(paths.relayEnabledFlagPath, "enabled\n", "utf-8");
              return;
            }
            rmSync(paths.relayEnabledFlagPath, { force: true });
          }),
      });
    })
  );
