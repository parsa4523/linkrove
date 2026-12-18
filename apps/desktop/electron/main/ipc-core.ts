// Core renderer-facing IPC handlers (config, ingest readiness, sensor acks,
// metadata, theme, peer sync). Channel names come from IPC_CHANNELS only.
import { SensorBatchAck } from "@linkrove/extension-protocol";
import type { PageMetadata } from "@linkrove/extension-protocol";
import type { Config } from "@linkrove/server-core/config";
import type { EvoluRelay } from "@linkrove/server-core/evolu-relay";
import type { ExtensionGateway } from "@linkrove/server-core/extension-gateway";
import type { AppServices } from "@linkrove/server-core/layers";
import type { SyncCoordinator } from "@linkrove/server-core/sync-coordinator";
import { Effect, Option, Predicate, Schema } from "effect";
import type { ManagedRuntime } from "effect";
import { nativeTheme } from "electron";

import { displayDomain } from "../../src/lib/site-detect";
import { registerBackupIpc } from "./backup-ipc";
import type { CapturePipeline } from "./capture-pipeline";
import { registerCapturesIpc } from "./captures-ipc";
import { handleAuthorized } from "./ipc-auth";
import type { GetMainWindow } from "./ipc-auth";
import { IPC_CHANNELS as CHANNELS } from "./ipc-channels";
import { isWebUrl } from "./safe-fetch";

interface IpcCoreDeps {
  readonly capturePipeline: CapturePipeline;
  readonly config: Config["Service"];
  readonly evoluRelay: EvoluRelay["Service"];
  readonly gateway: ExtensionGateway["Service"];
  readonly getMainWindow: GetMainWindow;
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly syncCoordinator: SyncCoordinator["Service"];
}

const StartPairingSchema = Schema.Struct({
  ownerId: Schema.String,
  ownerMnemonic: Schema.String,
});

const ApproveRequestSchema = Schema.Struct({
  ownerId: Schema.String,
  ownerMnemonic: Schema.String,
  requestId: Schema.String,
});

const ThemeSourceSchema = Schema.Literals(["dark", "light", "system"]);

const decodeStringOption = Schema.decodeUnknownOption(Schema.String);
const decodeThemeSourceOption = Schema.decodeUnknownOption(ThemeSourceSchema);

const runBestEffort = async (promise: Promise<unknown>): Promise<void> => {
  try {
    await promise;
  } catch {
    // Fire-and-forget cache warming; errors are logged inside resolvers.
  }
};

const errorText = (failure: unknown): string => {
  if (Predicate.isError(failure)) {
    return failure.message;
  }
  if (Predicate.isObject(failure) && Predicate.isString(failure.message)) {
    return failure.message;
  }
  return String(failure);
};

export const registerCoreIpcHandlers = (deps: IpcCoreDeps): void => {
  const {
    capturePipeline,
    config,
    evoluRelay,
    gateway,
    getMainWindow,
    runtime,
    syncCoordinator,
  } = deps;
  const {
    faviconResolver,
    manager,
    metadata: fetchMetadata,
    resolver,
  } = capturePipeline;

  registerCapturesIpc({
    capturesDir: config.paths.capturesDir,
    faviconResolver,
    getMainWindow,
    manager,
    resolver,
  });
  registerBackupIpc({ getMainWindow });

  handleAuthorized(CHANNELS.getConfig, getMainWindow, () => ({
    deviceName: config.deviceName,
    extensionPort: config.ports.extension,
    localRelayPort: evoluRelay.port,
    relayEnabled: true,
    relayPort: config.ports.relay,
  }));

  handleAuthorized(CHANNELS.getExtensionStatus, getMainWindow, () =>
    gateway.status()
  );

  handleAuthorized(
    CHANNELS.registerEvoluOwnerId,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* registerOwner() {
          const ownerId = yield* Schema.decodeUnknownEffect(Schema.String)(
            payload
          );
          const accepted = yield* evoluRelay.registerOwner(ownerId);
          if (accepted) {
            yield* gateway.setOwnerId(ownerId);
          }
          return accepted;
        }).pipe(Effect.catchTag("SchemaError", () => Effect.succeed(false)))
      )
  );

  handleAuthorized(CHANNELS.markIngestReady, getMainWindow, () =>
    runtime.runPromise(gateway.markRendererReady())
  );

  // Full page metadata for a bookmark URL (title/description/image/logo),
  // persisted in desktop-cache.db's page_metadata cache (7-day TTL); null only on
  // invalid input. Fetches happen in the main process (renderer fetches are
  // CORS-bound). SQLite errors degrade to fetch-without-persistence.
  handleAuthorized(
    CHANNELS.fetchPageMetadata,
    getMainWindow,
    async (_event, payload): Promise<PageMetadata | null> => {
      const pageUrl = Option.getOrNull(decodeStringOption(payload));
      if (pageUrl === null || !isWebUrl(pageUrl)) {
        return null;
      }
      const metadata = await fetchMetadata(pageUrl);
      void runBestEffort(resolver.resolveCover(pageUrl));
      void runBestEffort(
        faviconResolver.resolveFavicon({
          host: displayDomain(pageUrl),
          logoUrl: metadata?.logo ?? null,
          pageUrl,
        })
      );
      return metadata;
    }
  );

  handleAuthorized(
    CHANNELS.sendSensorBatchAck,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* sendSensorBatchAck() {
          const ack =
            yield* Schema.decodeUnknownEffect(SensorBatchAck)(payload);
          yield* gateway.sendSensorBatchAck(ack);
        }).pipe(
          Effect.catchTag("SchemaError", (issue) =>
            Effect.logWarning("malformed sensorBatchAck payload", {
              error: issue.message,
            })
          )
        )
      )
  );

  // Vibrancy materials follow the native appearance, so the sidebar blur must
  // track the in-app theme (use-theme.ts), not the OS — otherwise ink tokens
  // land on the wrong material whenever the two diverge.
  handleAuthorized(
    CHANNELS.setThemeSource,
    getMainWindow,
    (_event, payload) => {
      const theme = Option.getOrNull(decodeThemeSourceOption(payload));
      if (theme !== null) {
        nativeTheme.themeSource = theme;
      }
    }
  );

  // --- Peer Sync IPC handlers ---

  handleAuthorized(CHANNELS.syncGetState, getMainWindow, () =>
    syncCoordinator.getSnapshot()
  );

  handleAuthorized(CHANNELS.syncRefresh, getMainWindow, () =>
    runtime.runPromise(syncCoordinator.refreshDiscovery())
  );

  handleAuthorized(
    CHANNELS.syncStartPairingSession,
    getMainWindow,
    async (_event, payload) => {
      const outcome = await runtime.runPromise(
        Effect.gen(function* startPairing() {
          const parsed =
            yield* Schema.decodeUnknownEffect(StartPairingSchema)(payload);
          return yield* syncCoordinator.startPairingSession(
            parsed.ownerMnemonic,
            parsed.ownerId
          );
        }).pipe(
          Effect.match({
            onFailure: (failure) => ({
              error:
                Predicate.isObject(failure) && failure._tag === "SchemaError"
                  ? "Invalid pairing session payload"
                  : errorText(failure),
              ok: false as const,
            }),
            onSuccess: (value) => ({ ok: true as const, value }),
          })
        )
      );
      if (!outcome.ok) {
        throw new Error(outcome.error);
      }
      return outcome.value;
    }
  );

  handleAuthorized(CHANNELS.syncCancelPairingSession, getMainWindow, () =>
    runtime.runPromise(syncCoordinator.cancelPairingSession())
  );

  handleAuthorized(
    CHANNELS.syncApprovePairingRequest,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* approveRequest() {
          const parsed =
            yield* Schema.decodeUnknownEffect(ApproveRequestSchema)(payload);
          return yield* syncCoordinator.approveIncomingRequest(
            parsed.requestId,
            parsed.ownerMnemonic,
            parsed.ownerId
          );
        }).pipe(
          Effect.catchTag("SchemaError", (issue) =>
            Effect.logWarning("malformed syncApprovePairingRequest payload", {
              error: issue.message,
            }).pipe(Effect.as(false))
          )
        )
      )
  );

  handleAuthorized(
    CHANNELS.syncDeclinePairingRequest,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* declineRequest() {
          const requestId = yield* Schema.decodeUnknownEffect(Schema.String)(
            payload
          );
          yield* syncCoordinator.declineIncomingRequest(requestId);
        }).pipe(Effect.catchTag("SchemaError", () => Effect.void))
      )
  );

  handleAuthorized(CHANNELS.syncPairNearby, getMainWindow, (_event, payload) =>
    runtime.runPromise(
      Effect.gen(function* pairNearby() {
        const peerId = yield* Schema.decodeUnknownEffect(Schema.String)(
          payload
        );
        return yield* syncCoordinator.pairWithNearbyPeer(peerId);
      }).pipe(
        Effect.match({
          onFailure: (failure) => ({
            error:
              Predicate.isObject(failure) && failure._tag === "SchemaError"
                ? "Invalid peer id"
                : errorText(failure),
            ok: false as const,
          }),
          onSuccess: (value) => ({ ok: true as const, value }),
        })
      )
    )
  );

  handleAuthorized(CHANNELS.syncJoinLibrary, getMainWindow, (_event, payload) =>
    runtime.runPromise(
      Effect.gen(function* joinLibrary() {
        const input = yield* Schema.decodeUnknownEffect(Schema.String)(payload);
        return yield* syncCoordinator.joinWithInput(input);
      }).pipe(
        Effect.match({
          onFailure: (failure) => ({
            error:
              Predicate.isObject(failure) && failure._tag === "SchemaError"
                ? "Invalid pairing input"
                : errorText(failure),
            ok: false as const,
          }),
          onSuccess: (value) => ({ ok: true as const, value }),
        })
      )
    )
  );

  handleAuthorized(
    CHANNELS.syncRemovePairedPeer,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* removePeer() {
          const peerId = yield* Schema.decodeUnknownEffect(Schema.String)(
            payload
          );
          yield* syncCoordinator.removePairedPeer(peerId);
        }).pipe(Effect.catchTag("SchemaError", () => Effect.void))
      )
  );

  handleAuthorized(
    CHANNELS.syncSetMdnsEnabled,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* setMdns() {
          const enabled = yield* Schema.decodeUnknownEffect(Schema.Boolean)(
            payload
          );
          yield* syncCoordinator.setMdnsEnabled(enabled);
        }).pipe(Effect.catchTag("SchemaError", () => Effect.void))
      )
  );

  handleAuthorized(
    CHANNELS.syncSetTailscaleEnabled,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* setTailscale() {
          const enabled = yield* Schema.decodeUnknownEffect(Schema.Boolean)(
            payload
          );
          yield* syncCoordinator.setTailscaleEnabled(enabled);
        }).pipe(Effect.catchTag("SchemaError", () => Effect.void))
      )
  );

  handleAuthorized(
    CHANNELS.syncAddCustomRelay,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* addCustomRelay() {
          const relayUrl = yield* Schema.decodeUnknownEffect(Schema.String)(
            payload
          );
          return yield* syncCoordinator.addCustomRelay(relayUrl);
        }).pipe(
          Effect.match({
            onFailure: (failure) => ({
              error:
                Predicate.isObject(failure) && failure._tag === "SchemaError"
                  ? "Invalid relay URL"
                  : errorText(failure),
              ok: false as const,
            }),
            onSuccess: (value) => ({ ok: true as const, value }),
          })
        )
      )
  );

  handleAuthorized(
    CHANNELS.syncRemoveCustomRelay,
    getMainWindow,
    (_event, payload) =>
      runtime.runPromise(
        Effect.gen(function* removeCustomRelay() {
          const relayId = yield* Schema.decodeUnknownEffect(Schema.String)(
            payload
          );
          yield* syncCoordinator.removeCustomRelay(relayId);
        }).pipe(Effect.catchTag("SchemaError", () => Effect.void))
      )
  );
};
