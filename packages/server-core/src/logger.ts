// Logger service: Effect.log-based output plus an optional rotating file
// (userData/logs/main.log, keep ~1MB x 3). Methods are sync so they can be
// called from plain callback contexts (fs.watch, ws handlers) as well.
import {
  appendFileSync,
  existsSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";

import { Context, Effect, Layer } from "effect";

import { Config } from "./config.ts";

export const LOG_FILE_NAME = "main.log";
export const LOG_MAX_BYTES = 1_000_000;
export const LOG_RETENTION_FILES = 3;

export interface LoggerService {
  readonly debug: (message: string, details?: unknown) => void;
  readonly error: (message: string, details?: unknown) => void;
  readonly info: (message: string, details?: unknown) => void;
  readonly warn: (message: string, details?: unknown) => void;
}

export interface LoggerOptions {
  readonly maxBytes?: number;
  readonly retentionFiles?: number;
}

export class Logger extends Context.Service<Logger, LoggerService>()(
  "bookmark/server-core/Logger"
) {}

const rotatedFileName = (index: number): string =>
  index === 0 ? LOG_FILE_NAME : `main.${String(index)}.log`;

export const rotateLogs = (
  dir: string,
  retentionFiles: number = LOG_RETENTION_FILES
): void => {
  const keep = Math.max(1, Math.trunc(retentionFiles));
  if (keep === 1) {
    const current = path.join(dir, LOG_FILE_NAME);
    if (existsSync(current)) {
      rmSync(current, { force: true });
    }
    return;
  }
  for (let index = keep - 1; index >= 1; index -= 1) {
    const fromPath = path.join(dir, rotatedFileName(index - 1));
    const toPath = path.join(dir, rotatedFileName(index));
    if (existsSync(fromPath)) {
      renameSync(fromPath, toPath);
    }
  }
};

const formatDetails = (details: unknown): string => {
  try {
    return JSON.stringify(details) ?? "";
  } catch {
    return "[unserializable details]";
  }
};

export const formatLine = (
  level: string,
  message: string,
  details?: unknown
): string => {
  const stamp = new Date().toISOString();
  const suffix = details === undefined ? "" : ` ${formatDetails(details)}`;
  return `${stamp} [${level}] ${message}${suffix}`;
};

const logEffectFor = (level: string, message: string): Effect.Effect<void> => {
  if (level === "debug") {
    return Effect.logDebug(message);
  }
  if (level === "error") {
    return Effect.logError(message);
  }
  if (level === "warn") {
    return Effect.logWarning(message);
  }
  return Effect.logInfo(message);
};

const emitConsoleLog = (level: string, message: string): void => {
  try {
    Effect.runSync(logEffectFor(level, message));
  } catch {
    // Logging must never crash the caller.
  }
};

/**
 * Build a logger that appends to `dir/main.log` (rotating at ~1MB, keeping
 * LOG_RETENTION_FILES files). Pass `null` to log via Effect.log only.
 */
export const makeLogger = (
  dir: string | null,
  options?: LoggerOptions
): LoggerService => {
  const maxBytes = options?.maxBytes ?? LOG_MAX_BYTES;
  const retentionFiles = options?.retentionFiles ?? LOG_RETENTION_FILES;

  const write = (line: string): void => {
    if (dir === null) {
      return;
    }
    try {
      const current = path.join(dir, LOG_FILE_NAME);
      const entry = `${line}\n`;
      const entryBytes = Buffer.byteLength(entry, "utf-8");
      const needsRotation =
        existsSync(current) && statSync(current).size + entryBytes > maxBytes;
      if (needsRotation) {
        rotateLogs(dir, retentionFiles);
      }
      appendFileSync(current, entry, "utf-8");
    } catch (error) {
      // File logging must never crash the app; fall back to console log.
      emitConsoleLog(
        "error",
        `logger file write failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const emit = (level: string, message: string, details?: unknown): void => {
    write(formatLine(level, message, details));
    emitConsoleLog(level, message);
  };

  return {
    debug: (message, details) => emit("debug", message, details),
    error: (message, details) => emit("error", message, details),
    info: (message, details) => emit("info", message, details),
    warn: (message, details) => emit("warn", message, details),
  };
};

/** Logger bound to Config.paths.logsDir. */
export const LoggerLive: Layer.Layer<Logger, never, Config> = Layer.effect(
  Logger,
  Effect.gen(function* LoggerLive() {
    const config = yield* Config;
    return Logger.of(makeLogger(config.paths.logsDir));
  })
);
