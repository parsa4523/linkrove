// Core renderer-facing IPC handlers (config, ingest readiness, sensor acks,
// metadata, theme). Channel names come from IPC_CHANNELS only.
import { SensorBatchAck } from "@bookmark/extension-protocol";
import type { PageMetadata } from "@bookmark/extension-protocol";
import type { Config } from "@bookmark/server-core/config";
import type { EvoluRelay } from "@bookmark/server-core/evolu-relay";
import type { ExtensionGateway } from "@bookmark/server-core/extension-gateway";
import type { AppServices } from "@bookmark/server-core/layers";
import type { SqlClient } from "@bookmark/server-core/sql";
import { Effect, Schema } from "effect";
import type { ManagedRuntime } from "effect";
import { ipcMain, nativeTheme } from "electron";

import { displayDomain } from "../../src/lib/site-detect";
import type { CapturePipeline } from "./capture-pipeline";
import { registerCapturesIpc } from "./captures-ipc";
import { IPC_CHANNELS as CHANNELS } from "./ipc-channels";
import { isWebUrl } from "./page-metadata";

interface IpcCoreDeps {
  readonly capturePipeline: CapturePipeline;
  readonly config: Config["Service"];
  readonly evoluRelay: EvoluRelay["Service"];
  readonly gateway: ExtensionGateway["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly sql: SqlClient["Service"];
}

export const registerCoreIpcHandlers = (deps: IpcCoreDeps): void => {
  const { capturePipeline, config, evoluRelay, gateway, runtime } = deps;
  const {
    faviconResolver,
    manager,
    metadata: fetchMetadata,
    resolver,
  } = capturePipeline;
  registerCapturesIpc({
    capturesDir: config.paths.capturesDir,
    faviconResolver,
    manager,
    resolver,
  });

  ipcMain.handle(CHANNELS.getConfig, () => ({
    deviceName: config.deviceName,
    extensionPort: config.ports.extension,
    relayEnabled: true,
    relayPort: config.ports.relay,
  }));

  ipcMain.handle(CHANNELS.getExtensionStatus, () => gateway.status());

  ipcMain.handle(CHANNELS.registerEvoluOwnerId, (_event, payload: unknown) => {
    if (typeof payload !== "string") {
      return Promise.resolve(false);
    }
    return runtime.runPromise(
      Effect.gen(function* registerOwner() {
        const accepted = yield* evoluRelay.registerOwner(payload);
        if (accepted) {
          yield* gateway.setOwnerId(payload);
        }
        return accepted;
      })
    );
  });

  ipcMain.handle(CHANNELS.markIngestReady, () =>
    runtime.runPromise(gateway.markRendererReady())
  );

  // Full page metadata for a bookmark URL (title/description/image/logo),
  // persisted in desktop-cache.db's page_metadata cache (7-day TTL); null only on
  // invalid input. Fetches happen in the main process (renderer fetches are
  // CORS-bound). SQLite errors degrade to fetch-without-persistence.
  ipcMain.handle(CHANNELS.fetchPageMetadata, (_event, payload: unknown) => {
    const run = async (): Promise<PageMetadata | null> => {
      if (typeof payload !== "string" || !isWebUrl(payload)) {
        return null;
      }
      const metadata = await fetchMetadata(payload);
      void resolver.resolveCover(payload);
      void faviconResolver.resolveFavicon({
        host: displayDomain(payload),
        logoUrl: metadata?.logo ?? null,
        pageUrl: payload,
      });
      return metadata;
    };
    return run();
  });

  ipcMain.handle(CHANNELS.sendSensorBatchAck, (_event, payload: unknown) =>
    runtime.runPromise(
      Effect.gen(function* sendSensorBatchAck() {
        const ack = Schema.decodeUnknownSync(SensorBatchAck)(payload);
        yield* gateway.sendSensorBatchAck(ack);
      }).pipe(
        Effect.catchDefect((defect) =>
          Effect.logWarning("malformed sensorBatchAck payload", { defect })
        )
      )
    )
  );

  // Vibrancy materials follow the native appearance, so the sidebar blur must
  // track the in-app theme (use-theme.ts), not the OS — otherwise ink tokens
  // land on the wrong material whenever the two diverge.
  ipcMain.handle(CHANNELS.setThemeSource, (_event, payload: unknown) => {
    if (payload === "dark" || payload === "light" || payload === "system") {
      nativeTheme.themeSource = payload;
    }
  });
};
