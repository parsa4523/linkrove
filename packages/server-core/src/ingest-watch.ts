/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// IngestWatch service: watches browser bookmark sources for changes and
// delivers parsed snapshots to the renderer bridge. Chromium Bookmarks files
// and the Safari plist use fs.watch (debounced 2s); Firefox profiles use a 30s
// mtime poll. TCC permission denials disable the watcher for that source
// (never retried) and surface a status error.
import {
  existsSync,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import type { FSWatcher } from "node:fs";
import { setTimeout as scheduleTimeout } from "node:timers";

import { Context, Effect, Layer, Schema } from "effect";

import { Config } from "./config.ts";
import { Logger } from "./logger.ts";
import { errorMessage, isPermissionDenied, loadIngestClient } from "./ports.ts";
import type {
  BrowserSource,
  IngestClient,
  SourceErrorEvent,
  SourceSnapshot,
} from "./ports.ts";

export const WATCH_DEBOUNCE_MS = 2000;
export const WATCH_POLL_INTERVAL_MS = 30_000;

export type SourceStatus = "disabled" | "error" | "ok" | "pending";

export interface SourceRuntime {
  readonly enabled: boolean;
  error: string | null;
  lastParsedAt: string | null;
  readonly source: BrowserSource;
  status: SourceStatus;
}

export interface IngestWatchBridge {
  readonly onSourceError?: (error: SourceErrorEvent) => void;
  readonly onSourceSnapshot?: (snapshot: SourceSnapshot) => void;
}

export interface SourcesConfigFile {
  sources: Record<string, { enabled: boolean }>;
}

export const emptySourcesConfig = (): SourcesConfigFile => ({ sources: {} });

const SourcesConfigSchema = Schema.Struct({
  sources: Schema.Record(
    Schema.String,
    Schema.Struct({ enabled: Schema.Boolean })
  ),
});

const decodeSourcesConfig = Schema.decodeUnknownSync(SourcesConfigSchema);

export const readSourcesConfig = (filePath: string): SourcesConfigFile => {
  if (!existsSync(filePath)) {
    return emptySourcesConfig();
  }
  try {
    const decoded = decodeSourcesConfig(
      JSON.parse(readFileSync(filePath, "utf-8"))
    );
    return { sources: { ...decoded.sources } };
  } catch {
    return emptySourcesConfig();
  }
};

export const writeSourcesConfig = (
  filePath: string,
  file: SourcesConfigFile
): void => {
  writeFileSync(filePath, `${JSON.stringify(file)}\n`, "utf-8");
};

/** Merge discovered sources into the stored config; new sources default on. */
export const mergeSourcesConfig = (
  stored: SourcesConfigFile,
  discovered: BrowserSource[]
): SourcesConfigFile => {
  const file = emptySourcesConfig();
  for (const source of discovered) {
    const existing = stored.sources[source.id];
    file.sources[source.id] = { enabled: existing?.enabled ?? true };
  }
  return file;
};

export type LogLevel = "debug" | "info" | "warn";

export interface IngestWatchCoreArgs {
  readonly client: () => Promise<IngestClient | null>;
  readonly log: (level: LogLevel, message: string, details?: unknown) => void;
  readonly onSourceError: (error: SourceErrorEvent) => void;
  readonly onSourceSnapshot: (snapshot: SourceSnapshot) => void;
  readonly sourcesConfigPath: () => string;
}

type ParsedNodes = SourceSnapshot["nodes"];

export interface IngestWatchCore {
  readonly requestReingest: (sourceId: string) => Promise<boolean>;
  readonly setBridge: (bridge: IngestWatchBridge) => void;
  readonly start: () => Promise<
    { ok: true } | { readonly error: string; readonly ok: false }
  >;
  readonly sources: () => SourceRuntime[];
  readonly stop: () => void;
}

interface ActiveWatch {
  debounceTimer: NodeJS.Timeout | null;
  pollTimer: NodeJS.Timeout | null;
  watcher: FSWatcher | null;
}

export const makeIngestWatchCore = (
  args: IngestWatchCoreArgs
): IngestWatchCore => {
  const watches = new Map<string, ActiveWatch>();
  const runtimes = new Map<string, SourceRuntime>();
  const inFlight = new Set<string>();
  let bridge: IngestWatchBridge = {};
  let started = false;

  const teardown = (sourceId: string): void => {
    const active = watches.get(sourceId);
    if (active === undefined) {
      return;
    }
    if (active.watcher !== null) {
      active.watcher.close();
    }
    if (active.pollTimer !== null) {
      clearInterval(active.pollTimer);
    }
    if (active.debounceTimer !== null) {
      clearTimeout(active.debounceTimer);
    }
    watches.delete(sourceId);
  };

  const emitSnapshot = (runtime: SourceRuntime, nodes: ParsedNodes): void => {
    bridge.onSourceSnapshot?.({
      browser: runtime.source.browser,
      nodes,
      parsedAt: new Date().toISOString(),
      profile: runtime.source.profile,
      sourceId: runtime.source.id,
    });
  };

  const parseSource = async (runtime: SourceRuntime): Promise<void> => {
    if (inFlight.has(runtime.source.id)) {
      return;
    }
    inFlight.add(runtime.source.id);
    try {
      const client = await args.client();
      if (client === null) {
        runtime.status = "error";
        runtime.error = "@bookmark/ingest is not available yet";
        return;
      }
      const nodes = await client.parseSource(runtime.source);
      runtime.error = null;
      runtime.lastParsedAt = new Date().toISOString();
      runtime.status = "ok";
      emitSnapshot(runtime, nodes);
    } catch (error) {
      const message = errorMessage(error);
      runtime.error = message;
      runtime.status = "error";
      const denied = isPermissionDenied(error);
      if (denied) {
        teardown(runtime.source.id);
      }
      bridge.onSourceError?.({ message, sourceId: runtime.source.id });
      args.log("warn", `source parse failed (${runtime.source.id})`, {
        denied,
        message,
      });
    } finally {
      inFlight.delete(runtime.source.id);
    }
  };

  const scheduleParse = (sourceId: string): void => {
    const runtime = runtimes.get(sourceId);
    const active = watches.get(sourceId);
    if (runtime === undefined || active === undefined) {
      return;
    }
    if (active.debounceTimer !== null) {
      clearTimeout(active.debounceTimer);
    }
    active.debounceTimer = scheduleTimeout(() => {
      active.debounceTimer = null;
      void parseSource(runtime);
    }, WATCH_DEBOUNCE_MS);
    active.debounceTimer.unref();
  };

  const readMtime = (runtime: SourceRuntime): number | null => {
    try {
      return statSync(runtime.source.bookmarkPath).mtimeMs;
    } catch {
      return null;
    }
  };

  const watchByMtime = (runtime: SourceRuntime): ActiveWatch => {
    let lastMtime = readMtime(runtime);
    const pollTimer = setInterval(() => {
      const current = readMtime(runtime);
      if (current !== null && current !== lastMtime) {
        lastMtime = current;
        void parseSource(runtime);
      }
    }, WATCH_POLL_INTERVAL_MS);
    pollTimer.unref();
    return { debounceTimer: null, pollTimer, watcher: null };
  };

  const watchByFile = (runtime: SourceRuntime): ActiveWatch => {
    const watcher = watch(
      runtime.source.bookmarkPath,
      { persistent: true },
      () => {
        scheduleParse(runtime.source.id);
      }
    );
    watcher.on("error", (error) => {
      if (isPermissionDenied(error)) {
        teardown(runtime.source.id);
      }
    });
    return { debounceTimer: null, pollTimer: null, watcher };
  };

  const startWatching = (runtime: SourceRuntime): void => {
    if (runtime.source.kind === "firefox") {
      watches.set(runtime.source.id, watchByMtime(runtime));
      return;
    }
    try {
      watches.set(runtime.source.id, watchByFile(runtime));
    } catch (error) {
      if (isPermissionDenied(error)) {
        runtime.error = errorMessage(error);
        runtime.status = "error";
        args.onSourceError({
          message: runtime.error,
          sourceId: runtime.source.id,
        });
        return;
      }
      // File missing or unwatchable (e.g. not created yet): fall back to poll.
      watches.set(runtime.source.id, watchByMtime(runtime));
    }
  };

  const persistConfig = (discovered: BrowserSource[]): SourceRuntime[] => {
    const filePath = args.sourcesConfigPath();
    let stored = emptySourcesConfig();
    try {
      stored = readSourcesConfig(filePath);
    } catch (error) {
      args.log("warn", "failed to read sources config", {
        error: errorMessage(error),
      });
    }
    const merged = mergeSourcesConfig(stored, discovered);
    for (const runtime of runtimes.values()) {
      const entry = merged.sources[runtime.source.id];
      if (entry !== undefined) {
        entry.enabled = runtime.enabled;
      }
    }
    try {
      writeSourcesConfig(filePath, merged);
    } catch (error) {
      args.log("warn", "failed to write sources config", {
        error: errorMessage(error),
      });
    }
    const next = new Map<string, SourceRuntime>();
    for (const source of discovered) {
      const entry = merged.sources[source.id];
      const existing = runtimes.get(source.id);
      const enabled = existing?.enabled ?? entry?.enabled ?? true;
      next.set(source.id, {
        enabled,
        error: existing?.error ?? null,
        lastParsedAt: existing?.lastParsedAt ?? null,
        source,
        status: enabled ? "pending" : "disabled",
      });
    }
    return [...next.values()];
  };

  return {
    requestReingest: async (sourceId) => {
      const runtime = runtimes.get(sourceId);
      if (runtime === undefined || !runtime.enabled) {
        return false;
      }
      await parseSource(runtime);
      return true;
    },
    setBridge: (next) => {
      bridge = next;
    },
    sources: () => [...runtimes.values()],
    start: async () => {
      if (started) {
        return { ok: true };
      }
      const client = await args.client();
      if (client === null) {
        args.log(
          "warn",
          "@bookmark/ingest unavailable; source watching disabled"
        );
        started = true;
        return { ok: true };
      }
      let discovered: BrowserSource[];
      try {
        discovered = client.listBrowserSources();
      } catch (error) {
        return { error: errorMessage(error), ok: false };
      }
      for (const runtime of persistConfig(discovered)) {
        runtimes.set(runtime.source.id, runtime);
        if (!runtime.enabled) {
          continue;
        }
        void parseSource(runtime);
        startWatching(runtime);
      }
      started = true;
      args.log(
        "info",
        `ingest watch started for ${String(runtimes.size)} sources`
      );
      return { ok: true };
    },
    stop: () => {
      for (const sourceId of watches.keys()) {
        teardown(sourceId);
      }
      runtimes.clear();
      started = false;
    },
  };
};

export class IngestWatchError extends Schema.TaggedError<IngestWatchError>()(
  "IngestWatchError",
  { message: Schema.String }
) {}

export interface IngestWatchService {
  readonly requestReingest: (
    sourceId: string
  ) => Effect.Effect<void, IngestWatchError>;
  readonly setRendererBridge: (bridge: IngestWatchBridge) => void;
  readonly sources: () => Effect.Effect<SourceRuntime[]>;
  readonly start: () => Effect.Effect<void, IngestWatchError>;
  readonly stop: () => Effect.Effect<void>;
}

export class IngestWatch extends Context.Service<
  IngestWatch,
  IngestWatchService
>()("bookmark/server-core/IngestWatch") {}

export const IngestWatchLive: Layer.Layer<IngestWatch, never, Config | Logger> =
  Layer.effect(
    IngestWatch,
    Effect.gen(function* IngestWatchLive() {
      const config = yield* Config;
      const logger = yield* Logger;

      const core = makeIngestWatchCore({
        client: () => loadIngestClient(),
        log: (level, message, details) => {
          if (level === "debug") {
            logger.debug(message, details);
            return;
          }
          if (level === "info") {
            logger.info(message, details);
            return;
          }
          logger.warn(message, details);
        },
        onSourceError: (error) => {
          logger.warn(`source error (${error.sourceId})`, {
            message: error.message,
          });
        },
        onSourceSnapshot: (snapshot) => {
          logger.debug(`snapshot parsed (${snapshot.sourceId})`, {
            nodes: snapshot.nodes.length,
          });
        },
        sourcesConfigPath: () => config.paths.sourcesConfigPath,
      });

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          core.stop();
        })
      );

      return IngestWatch.of({
        requestReingest: (sourceId) =>
          Effect.gen(function* requestReingestEffect() {
            const handled = yield* Effect.promise(() =>
              core.requestReingest(sourceId)
            );
            if (!handled) {
              return yield* new IngestWatchError({
                message: `unknown or disabled source: ${sourceId}`,
              });
            }
          }),
        setRendererBridge: (bridge) => {
          core.setBridge(bridge);
        },
        sources: () => Effect.sync(() => core.sources()),
        start: () =>
          Effect.gen(function* startIngestWatch() {
            const result = yield* Effect.promise(() => core.start());
            if (!result.ok) {
              return yield* new IngestWatchError({ message: result.error });
            }
          }),
        stop: () =>
          Effect.sync(() => {
            core.stop();
          }),
      });
    })
  );
