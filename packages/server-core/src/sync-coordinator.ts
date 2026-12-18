/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// SyncCoordinator: Effect service facade composing the HTTPS/WSS peer gateway,
// local loopback WS bridge, ECDH/SAS & link/code pairing state machine, and
// mDNS + Tailscale endpoint discovery.
import { mkdirSync } from "node:fs";
import os from "node:os";

import { RELAY_PORT } from "@linkrove/extension-protocol";
import {
  Context,
  Duration,
  Effect,
  Layer,
  Predicate,
  Schedule,
  Schema,
} from "effect";

import { Config } from "./config.ts";
import { EvoluRelay } from "./evolu-relay.ts";
import { Logger } from "./logger.ts";
import { MdnsDiscovery } from "./mdns.ts";
import type { DiscoveredLanPeer } from "./mdns.ts";
import { generateSecretToken, parsePairingInput } from "./pairing.ts";
import { loadOrCreateSyncIdentity, writeSyncState } from "./sync-identity.ts";
import type {
  CustomRelayRecord,
  PairedPeerRecord,
  PersistedSyncState,
} from "./sync-identity.ts";
import {
  PEER_PATH_PREFIX,
  createLoopbackBridge,
} from "./sync/loopback-bridge.ts";
import type { PeerTransportKind } from "./sync/loopback-bridge.ts";
import { HTTP_OK, createPairingMachine } from "./sync/pairing-machine.ts";
import type {
  ActivePairingSessionView,
  IncomingPairingRequestView,
  InitiateNearbyPairingResult,
  PairingCompletedEvent,
} from "./sync/pairing-machine.ts";
import { createPeerGateway } from "./sync/peer-gateway.ts";
import { formatHostPort, tlsJsonRequest } from "./sync/peer-tls-client.ts";
import type { PeerEndpointCandidate } from "./sync/peer-tls-client.ts";
import { Tailscale, isTailscaleAddress } from "./tailscale.ts";
import type { TailscaleInfo } from "./tailscale.ts";

export type { PeerTransportKind } from "./sync/loopback-bridge.ts";
export type {
  ActivePairingSessionView,
  IncomingPairingRequestView,
  InitiateNearbyPairingResult,
  PairingCompletedEvent,
} from "./sync/pairing-machine.ts";

const TAILSCALE_REFRESH_INTERVAL_MS = 30_000;
// oxlint-disable-next-line no-empty-function -- placeholder until snapshot emitter is bound
const NOOP = (): void => {};

export class SyncCoordinatorError extends Schema.TaggedError<SyncCoordinatorError>()(
  "SyncCoordinatorError",
  {
    message: Schema.String,
  }
) {}

export interface PairedPeerView {
  readonly activeTransport: PeerTransportKind;
  readonly connected: boolean;
  readonly deviceName: string;
  readonly lanAddress: string | null;
  readonly lastError: string | null;
  readonly lastSyncedAt: string | null;
  readonly pairedAt: string;
  readonly peerId: string;
  readonly tailscaleAddress: string | null;
}

export interface NearbyPeerView {
  readonly deviceName: string;
  readonly error: string | null;
  readonly host: string;
  readonly lastSeenAt: string;
  readonly pairingStatus: "idle" | "waitingApproval" | "failed";
  readonly peerId: string;
  readonly port: number;
  readonly sasCode: string | null;
}

export interface SyncSnapshot {
  readonly activePairingSession: ActivePairingSessionView | null;
  readonly bridgePort: number;
  readonly customRelays: readonly CustomRelayRecord[];
  readonly desiredRelayUrls: readonly string[];
  readonly deviceName: string;
  readonly fingerprint: string;
  readonly incomingRequests: readonly IncomingPairingRequestView[];
  readonly localRelayUrl: string;
  readonly mdnsActive: boolean;
  readonly mdnsEnabled: boolean;
  readonly mdnsError: string | null;
  readonly nearbyPeers: readonly NearbyPeerView[];
  readonly pairedPeers: readonly PairedPeerView[];
  readonly peerId: string;
  readonly relayPort: number;
  readonly tailscale: TailscaleInfo;
  readonly tailscaleEnabled: boolean;
}

export type JoinLibraryResult =
  | {
      readonly deviceName: string;
      readonly kind: "paired";
      readonly ownerId: string;
      readonly ownerMnemonic: string;
      readonly peerId: string;
    }
  | {
      readonly deviceName: string;
      readonly kind: "pendingApproval";
      readonly peerId: string;
      readonly requestId: string;
      readonly sasCode: string;
    }
  | {
      readonly kind: "customRelayAdded";
      readonly relay: CustomRelayRecord;
    };

export interface SyncCoordinatorEvents {
  readonly onPairingCompleted?: (event: PairingCompletedEvent) => void;
  readonly onSnapshot?: (snapshot: SyncSnapshot) => void;
}

export interface SyncCoordinatorService {
  readonly addCustomRelay: (
    url: string
  ) => Effect.Effect<CustomRelayRecord, SyncCoordinatorError>;
  readonly approveIncomingRequest: (
    requestId: string,
    ownerMnemonic: string,
    ownerId: string
  ) => Effect.Effect<boolean>;
  readonly cancelPairingSession: () => Effect.Effect<void>;
  readonly declineIncomingRequest: (requestId: string) => Effect.Effect<void>;
  readonly getSnapshot: () => SyncSnapshot;
  readonly joinWithInput: (
    input: string
  ) => Effect.Effect<JoinLibraryResult, SyncCoordinatorError>;
  readonly pairWithNearbyPeer: (
    peerId: string
  ) => Effect.Effect<InitiateNearbyPairingResult, SyncCoordinatorError>;
  readonly refreshDiscovery: () => Effect.Effect<SyncSnapshot>;
  readonly removeCustomRelay: (id: string) => Effect.Effect<void>;
  readonly removePairedPeer: (peerId: string) => Effect.Effect<void>;
  readonly setEventSink: (sink: SyncCoordinatorEvents) => void;
  readonly setMdnsEnabled: (enabled: boolean) => Effect.Effect<void>;
  readonly setTailscaleEnabled: (enabled: boolean) => Effect.Effect<void>;
  readonly startPairingSession: (
    ownerMnemonic: string,
    ownerId: string
  ) => Effect.Effect<ActivePairingSessionView>;
}

export class SyncCoordinator extends Context.Service<
  SyncCoordinator,
  SyncCoordinatorService
>()("linkrove/server-core/SyncCoordinator") {}

const toCoordinatorError = (error: unknown): SyncCoordinatorError =>
  error instanceof SyncCoordinatorError
    ? error
    : new SyncCoordinatorError({
        message: error instanceof Error ? error.message : String(error),
      });

const firstLanIpv4 = (): string | null => {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (entries === undefined) {
      continue;
    }
    for (const entry of entries) {
      if (
        entry.family === "IPv4" &&
        !entry.internal &&
        !isTailscaleAddress(entry.address) &&
        !entry.address.startsWith("169.254.")
      ) {
        return entry.address;
      }
    }
  }
  return null;
};

const normalizeRelayUrl = (raw: string): string => {
  const url = new URL(raw.trim());
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error("Relay URL must start with ws:// or wss://");
  }
  url.search = "";
  url.hash = "";
  return url.toString();
};

const resolveActiveTransport = (params: {
  readonly connected: boolean;
  readonly hasLiveLan: boolean;
  readonly hasTailscale: boolean;
  readonly runtimeTransport: PeerTransportKind | undefined;
}): PeerTransportKind => {
  if (!params.connected) {
    return "offline";
  }
  if (
    params.runtimeTransport !== undefined &&
    params.runtimeTransport !== "offline"
  ) {
    return params.runtimeTransport;
  }
  if (params.hasLiveLan) {
    return "lan";
  }
  return params.hasTailscale ? "tailscale" : "lan";
};

export interface SyncCoordinatorLayerArgs {
  /** Override advertised LAN host (tests pass "127.0.0.1"). */
  readonly advertiseHost?: string;
  /** Override gateway port for tests; defaults to config.ports.relay (49872). */
  readonly gatewayPort?: number;
}

export const makeSyncCoordinatorLive = (
  args: SyncCoordinatorLayerArgs = {}
): Layer.Layer<
  SyncCoordinator,
  never,
  Config | EvoluRelay | Logger | MdnsDiscovery | Tailscale
> =>
  Layer.effect(
    SyncCoordinator,
    Effect.gen(function* SyncCoordinatorEffect() {
      const config = yield* Config;
      const evoluRelay = yield* EvoluRelay;
      const logger = yield* Logger;
      const mdns = yield* MdnsDiscovery;
      const tailscale = yield* Tailscale;
      const scope = yield* Effect.scope;

      mkdirSync(config.paths.userDataDir, { recursive: true });
      const loaded = loadOrCreateSyncIdentity(
        config.paths.syncStatePath,
        (message, details) => {
          logger.warn(message, details);
        }
      );
      let state: PersistedSyncState = loaded.state;
      const ownFingerprint = loaded.fingerprint;

      const requestedGatewayPort = args.gatewayPort ?? config.ports.relay;
      let actualGatewayPort = requestedGatewayPort;
      let bridgePort = 0;
      let eventSink: SyncCoordinatorEvents = {};
      let lastSnapshotSignature = "";

      const persistState = (next: PersistedSyncState): void => {
        state = next;
        writeSyncState(config.paths.syncStatePath, state);
      };

      const ownLanEndpoint = (): string | null => {
        if (!state.settings.mdnsEnabled || actualGatewayPort <= 0) {
          return null;
        }
        const ip = args.advertiseHost ?? firstLanIpv4();
        return ip === null ? null : formatHostPort(ip, actualGatewayPort);
      };

      const ownTailscaleEndpoint = (): string | null => {
        if (!state.settings.tailscaleEnabled || actualGatewayPort <= 0) {
          return null;
        }
        const ts = tailscale.getStatus();
        if (!ts.running) {
          return null;
        }
        const host = ts.dnsName ?? ts.tailscaleIp;
        return host === null ? null : formatHostPort(host, actualGatewayPort);
      };

      const liveLanByPeerId = (): Map<string, DiscoveredLanPeer> => {
        const map = new Map<string, DiscoveredLanPeer>();
        if (!state.settings.mdnsEnabled) {
          return map;
        }
        for (const peer of mdns.getNearbyPeers()) {
          map.set(peer.peerId, peer);
        }
        return map;
      };

      const candidateEndpointsForPeer = (
        peer: PairedPeerRecord
      ): PeerEndpointCandidate[] => {
        const candidates: PeerEndpointCandidate[] = [];
        if (state.settings.mdnsEnabled) {
          const live = liveLanByPeerId().get(peer.peerId);
          if (live !== undefined) {
            candidates.push({
              endpoint: formatHostPort(live.host, live.port),
              kind: "lan",
            });
          } else if (peer.lanAddress !== null) {
            candidates.push({ endpoint: peer.lanAddress, kind: "lan" });
          }
        }
        if (state.settings.tailscaleEnabled && peer.tailscaleAddress !== null) {
          candidates.push({
            endpoint: peer.tailscaleAddress,
            kind: "tailscale",
          });
        }
        return candidates;
      };

      // Forward-referenced handlers resolved once gateway/bridge/pairing are constructed.
      let emitSnapshot: () => void = NOOP;
      let emitSnapshotIfChanged: () => void = NOOP;

      const upsertPairedPeer = (record: PairedPeerRecord): void => {
        const filtered = state.pairedPeers.filter(
          (peer) => peer.peerId !== record.peerId
        );
        persistState({
          ...state,
          pairedPeers: [...filtered, record],
        });
        emitSnapshot();
      };

      const touchPeerSynced = (peerId: string): void => {
        const now = new Date().toISOString();
        const existing = state.pairedPeers.find((p) => p.peerId === peerId);
        if (existing === undefined) {
          return;
        }
        // Throttle disk writes to at most once every 5s per peer.
        if (
          existing.lastSyncedAt !== null &&
          Date.now() - Date.parse(existing.lastSyncedAt) < 5000
        ) {
          return;
        }
        persistState({
          ...state,
          pairedPeers: state.pairedPeers.map((peer) =>
            peer.peerId === peerId ? { ...peer, lastSyncedAt: now } : peer
          ),
        });
        emitSnapshot();
      };

      const pairing = createPairingMachine({
        deviceName: config.deviceName,
        emitSnapshot: () => emitSnapshot(),
        getActualGatewayPort: () => actualGatewayPort,
        getNearbyPeers: () => mdns.getNearbyPeers(),
        getOwnLanEndpoint: ownLanEndpoint,
        getOwnPeerId: () => state.peerId,
        getOwnTailscaleEndpoint: ownTailscaleEndpoint,
        getPairedPeers: () => state.pairedPeers,
        getTailscaleInfo: () => tailscale.getStatus(),
        isTailscaleEnabled: () => state.settings.tailscaleEnabled,
        onPairingCompleted: (event) => {
          eventSink.onPairingCompleted?.(event);
        },
        ownFingerprint,
        scope,
        upsertPairedPeer,
      });

      const gateway = createPeerGateway({
        certPem: state.certPem,
        deviceName: config.deviceName,
        emitSnapshot: () => emitSnapshot(),
        getEvoluRelayPort: () => evoluRelay.port,
        getOwnPeerId: () => state.peerId,
        getOwnTailscaleEndpoint: ownTailscaleEndpoint,
        getPairedPeers: () => state.pairedPeers,
        hasOwner: (ownerId) => evoluRelay.hasOwner(ownerId),
        isMdnsEnabled: () => state.settings.mdnsEnabled,
        isTailscaleEnabled: () => state.settings.tailscaleEnabled,
        keyPem: state.keyPem,
        logger,
        pairing,
        touchPeerSynced,
      });

      const bridge = createLoopbackBridge({
        candidateEndpointsForPeer,
        emitSnapshot: () => emitSnapshot(),
        getPeer: (peerId) => state.pairedPeers.find((p) => p.peerId === peerId),
        logger,
        touchPeerSynced,
        upsertPairedPeer,
      });

      const closePeerSockets = (
        peerId: string,
        transportFilter?: "lan" | "tailscale"
      ): void => {
        bridge.closeOutboundSockets(peerId, transportFilter);
        if (transportFilter === undefined) {
          gateway.closeInboundSockets(peerId);
        } else {
          gateway.closeInboundSockets(
            peerId,
            transportFilter === "lan" ? "mdns" : "tailscale"
          );
        }
      };

      const buildSnapshot = (): SyncSnapshot => {
        pairing.pruneExpired();
        const lanPeers = liveLanByPeerId();
        const pairedById = new Map(
          state.pairedPeers.map((peer) => [peer.peerId, peer])
        );
        const localRelayUrl =
          evoluRelay.port > 0
            ? `ws://127.0.0.1:${String(evoluRelay.port)}/`
            : "";

        const desiredRelayUrls: string[] = [];
        if (localRelayUrl !== "") {
          desiredRelayUrls.push(localRelayUrl);
        }
        if (bridgePort > 0) {
          for (const peer of state.pairedPeers) {
            if (candidateEndpointsForPeer(peer).length > 0) {
              desiredRelayUrls.push(
                `ws://127.0.0.1:${String(bridgePort)}${PEER_PATH_PREFIX}${peer.peerId}/`
              );
            }
          }
        }
        for (const relay of state.customRelays) {
          desiredRelayUrls.push(relay.url);
        }

        const pairedPeers: PairedPeerView[] = state.pairedPeers.map((peer) => {
          const rt = bridge.getRuntime(peer.peerId);
          const liveLan = lanPeers.get(peer.peerId);
          const lanAddress =
            liveLan === undefined
              ? peer.lanAddress
              : formatHostPort(liveLan.host, liveLan.port);
          const inboundActive = gateway.hasActiveInbound(peer.peerId);
          const connected = (rt?.connected ?? false) || inboundActive;
          const activeTransport = resolveActiveTransport({
            connected,
            hasLiveLan: liveLan !== undefined,
            hasTailscale: peer.tailscaleAddress !== null,
            runtimeTransport: rt?.activeTransport,
          });
          return {
            activeTransport,
            connected,
            deviceName: liveLan?.deviceName ?? peer.deviceName,
            lanAddress,
            lastError: rt?.lastError ?? null,
            lastSyncedAt: peer.lastSyncedAt,
            pairedAt: peer.pairedAt,
            peerId: peer.peerId,
            tailscaleAddress: peer.tailscaleAddress,
          };
        });

        const nearbyPeers: NearbyPeerView[] = [...lanPeers.values()]
          .filter((peer) => !pairedById.has(peer.peerId))
          .map((peer) => {
            const pending = pairing.getOutboundState(peer.peerId);
            return {
              deviceName: peer.deviceName,
              error: pending?.error ?? null,
              host: peer.host,
              lastSeenAt: peer.lastSeenAt,
              pairingStatus: pending?.pairingStatus ?? "idle",
              peerId: peer.peerId,
              port: peer.port,
              sasCode: pending?.sasCode ?? null,
            };
          });

        return {
          activePairingSession: pairing.getActiveSessionView(),
          bridgePort,
          customRelays: state.customRelays,
          desiredRelayUrls,
          deviceName: config.deviceName,
          fingerprint: ownFingerprint,
          incomingRequests: pairing.getIncomingRequestViews(),
          localRelayUrl,
          mdnsActive: mdns.isActive(),
          mdnsEnabled: state.settings.mdnsEnabled,
          mdnsError: mdns.lastError(),
          nearbyPeers,
          pairedPeers,
          peerId: state.peerId,
          relayPort: actualGatewayPort,
          tailscale: tailscale.getStatus(),
          tailscaleEnabled: state.settings.tailscaleEnabled,
        };
      };

      emitSnapshot = (): void => {
        const snapshot = buildSnapshot();
        lastSnapshotSignature = JSON.stringify(snapshot);
        eventSink.onSnapshot?.(snapshot);
      };

      emitSnapshotIfChanged = (): void => {
        const snapshot = buildSnapshot();
        const signature = JSON.stringify(snapshot);
        if (signature !== lastSnapshotSignature) {
          lastSnapshotSignature = signature;
          eventSink.onSnapshot?.(snapshot);
        }
      };

      // Acquire gateway and bridge cleanly so partial startup failures never leak sockets.
      actualGatewayPort = yield* Effect.acquireRelease(
        Effect.promise(() => gateway.listen(requestedGatewayPort)),
        () => Effect.promise(() => gateway.close())
      );

      bridgePort = yield* Effect.acquireRelease(
        Effect.promise(() => bridge.listen()),
        () => Effect.promise(() => bridge.close())
      );

      logger.info(
        `sync peer gateway listening on wss://*:${String(actualGatewayPort)} (bridge 127.0.0.1:${String(bridgePort)})`
      );

      yield* tailscale.refresh();
      yield* mdns.setEnabled(state.settings.mdnsEnabled, {
        deviceName: config.deviceName,
        peerId: state.peerId,
        port: actualGatewayPort,
      });

      const unsubscribeMdns = mdns.subscribe((discovered) => {
        let changed = false;
        const updatedPeers = state.pairedPeers.map((peer) => {
          const match = discovered.find((d) => d.peerId === peer.peerId);
          if (match === undefined) {
            return peer;
          }
          const nextLan = formatHostPort(match.host, match.port);
          if (
            nextLan !== peer.lanAddress ||
            match.deviceName !== peer.deviceName
          ) {
            changed = true;
            return {
              ...peer,
              deviceName: match.deviceName,
              lanAddress: nextLan,
            };
          }
          return peer;
        });
        if (changed) {
          persistState({ ...state, pairedPeers: updatedPeers });
        }
        emitSnapshotIfChanged();
      });

      yield* Effect.addFinalizer(() =>
        Effect.gen(function* cleanupListeners() {
          unsubscribeMdns();
          yield* pairing.stopPolling();
        })
      );

      // React immediately when the embedded loopback Evolu relay finishes binding
      // (eliminates the previous 31-second startup delay for localRelayUrl).
      yield* Effect.forkScoped(
        Effect.gen(function* awaitRelayReady() {
          yield* evoluRelay.waitReady();
          emitSnapshotIfChanged();
        })
      );

      // Background Tailscale refresher — only emits when snapshot changes.
      yield* Effect.forkScoped(
        Effect.gen(function* refreshTailscaleStep() {
          yield* tailscale.refresh();
          emitSnapshotIfChanged();
        }).pipe(
          Effect.repeat(
            Schedule.spaced(Duration.millis(TAILSCALE_REFRESH_INTERVAL_MS))
          )
        )
      );

      const addCustomRelayRecord = (
        rawUrl: string
      ): Effect.Effect<CustomRelayRecord, SyncCoordinatorError> =>
        Effect.try({
          catch: toCoordinatorError,
          try: () => {
            const normalized = normalizeRelayUrl(rawUrl);
            const existing = state.customRelays.find(
              (r) => r.url === normalized
            );
            if (existing !== undefined) {
              return existing;
            }
            const record: CustomRelayRecord = {
              addedAt: new Date().toISOString(),
              id: generateSecretToken(8),
              url: normalized,
            };
            persistState({
              ...state,
              customRelays: [...state.customRelays, record],
            });
            emitSnapshot();
            return record;
          },
        });

      return SyncCoordinator.of({
        addCustomRelay: Effect.fn("SyncCoordinator.addCustomRelay")(
          function* addCustomRelay(rawUrl: string) {
            return yield* addCustomRelayRecord(rawUrl);
          }
        ),
        approveIncomingRequest: Effect.fn(
          "SyncCoordinator.approveIncomingRequest"
        )(function* approveIncomingRequest(
          requestId: string,
          ownerMnemonic: string,
          ownerId: string
        ) {
          return yield* Effect.sync(() =>
            pairing.approveIncomingRequest(requestId, ownerMnemonic, ownerId)
          );
        }),
        cancelPairingSession: Effect.fn("SyncCoordinator.cancelPairingSession")(
          function* cancelPairingSession() {
            yield* Effect.sync(() => {
              pairing.cancelPairingSession();
            });
          }
        ),
        declineIncomingRequest: Effect.fn(
          "SyncCoordinator.declineIncomingRequest"
        )(function* declineIncomingRequest(requestId: string) {
          yield* Effect.sync(() => {
            pairing.declineIncomingRequest(requestId);
          });
        }),
        getSnapshot: () => buildSnapshot(),
        joinWithInput: Effect.fn("SyncCoordinator.joinWithInput")(
          function* joinWithInput(
            input: string
          ): Effect.fn.Return<JoinLibraryResult, SyncCoordinatorError> {
            const parsed = parsePairingInput(input);
            if (parsed.kind === "invalid") {
              return yield* Effect.fail(
                new SyncCoordinatorError({ message: parsed.reason })
              );
            }
            if (parsed.kind === "link") {
              return yield* Effect.tryPromise({
                catch: toCoordinatorError,
                try: () => pairing.redeemFromLink(parsed.payload),
              });
            }
            if (parsed.kind === "code") {
              return yield* Effect.tryPromise({
                catch: toCoordinatorError,
                try: () => pairing.redeemFromCode(parsed.digits),
              });
            }
            // URL input: probe if it's a Linkrove peer first, otherwise add as custom Evolu relay.
            const urlObj = yield* Effect.try({
              catch: toCoordinatorError,
              try: () => new URL(parsed.url),
            });
            const probePort =
              urlObj.port === "" ? RELAY_PORT : Math.trunc(Number(urlObj.port));
            const isBookmarkPeer = yield* Effect.tryPromise({
              catch: () => false,
              try: async () => {
                const probe = await tlsJsonRequest({
                  host: urlObj.hostname,
                  method: "GET",
                  path: "/health",
                  port: probePort,
                });
                return (
                  probe.statusCode === HTTP_OK &&
                  Predicate.isObject(probe.body) &&
                  probe.body.service === "linkrove-sync"
                );
              },
            }).pipe(Effect.catch(() => Effect.succeed(false)));

            if (isBookmarkPeer) {
              const initiated = yield* pairing
                .initiateInteractivePairing({
                  host: urlObj.hostname,
                  port: probePort,
                })
                .pipe(Effect.mapError(toCoordinatorError));
              return {
                deviceName: initiated.deviceName,
                kind: "pendingApproval",
                peerId: initiated.peerId,
                requestId: initiated.requestId,
                sasCode: initiated.sasCode,
              };
            }
            const relay = yield* addCustomRelayRecord(parsed.url);
            return { kind: "customRelayAdded", relay };
          }
        ),
        pairWithNearbyPeer: Effect.fn("SyncCoordinator.pairWithNearbyPeer")(
          function* pairWithNearbyPeer(
            peerId: string
          ): Effect.fn.Return<
            InitiateNearbyPairingResult,
            SyncCoordinatorError
          > {
            const peer = mdns
              .getNearbyPeers()
              .find((item) => item.peerId === peerId);
            if (peer === undefined) {
              return yield* Effect.fail(
                new SyncCoordinatorError({
                  message: "Device is no longer visible on local Wi-Fi",
                })
              );
            }
            return yield* pairing
              .initiateInteractivePairing({
                host: peer.host,
                peerIdHint: peer.peerId,
                port: peer.port,
              })
              .pipe(Effect.mapError(toCoordinatorError));
          }
        ),
        refreshDiscovery: Effect.fn("SyncCoordinator.refreshDiscovery")(
          function* refreshDiscovery() {
            yield* tailscale.refresh();
            const snapshot = buildSnapshot();
            emitSnapshot();
            return snapshot;
          }
        ),
        removeCustomRelay: Effect.fn("SyncCoordinator.removeCustomRelay")(
          function* removeCustomRelay(id: string) {
            yield* Effect.sync(() => {
              persistState({
                ...state,
                customRelays: state.customRelays.filter((r) => r.id !== id),
              });
              emitSnapshot();
            });
          }
        ),
        removePairedPeer: Effect.fn("SyncCoordinator.removePairedPeer")(
          function* removePairedPeer(peerId: string) {
            yield* Effect.sync(() => {
              closePeerSockets(peerId);
              persistState({
                ...state,
                pairedPeers: state.pairedPeers.filter(
                  (p) => p.peerId !== peerId
                ),
              });
              emitSnapshot();
            });
          }
        ),
        setEventSink: (sink) => {
          eventSink = sink;
        },
        setMdnsEnabled: Effect.fn("SyncCoordinator.setMdnsEnabled")(
          function* setMdnsEnabled(enabled: boolean) {
            persistState({
              ...state,
              settings: { ...state.settings, mdnsEnabled: enabled },
            });
            if (!enabled) {
              for (const peer of state.pairedPeers) {
                closePeerSockets(peer.peerId, "lan");
              }
            }
            yield* mdns.setEnabled(enabled, {
              deviceName: config.deviceName,
              peerId: state.peerId,
              port: actualGatewayPort,
            });
            emitSnapshot();
          }
        ),
        setTailscaleEnabled: Effect.fn("SyncCoordinator.setTailscaleEnabled")(
          function* setTailscaleEnabled(enabled: boolean) {
            yield* Effect.sync(() => {
              persistState({
                ...state,
                settings: { ...state.settings, tailscaleEnabled: enabled },
              });
              if (!enabled) {
                for (const peer of state.pairedPeers) {
                  closePeerSockets(peer.peerId, "tailscale");
                }
              }
              emitSnapshot();
            });
          }
        ),
        startPairingSession: Effect.fn("SyncCoordinator.startPairingSession")(
          function* startPairingSession(
            ownerMnemonic: string,
            ownerId: string
          ) {
            return yield* Effect.sync(() =>
              pairing.startPairingSession(ownerMnemonic, ownerId)
            );
          }
        ),
      });
    })
  );

export const SyncCoordinatorLive: Layer.Layer<
  SyncCoordinator,
  never,
  Config | EvoluRelay | Logger | MdnsDiscovery | Tailscale
> = makeSyncCoordinatorLive();
