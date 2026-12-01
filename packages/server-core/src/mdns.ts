// Local Wi-Fi mDNS / DNS-SD discovery (`_bookmark._tcp.local`) using
// bonjour-service (pure TypeScript over Node dgram, cross-platform).
// Privacy invariant: only broadcasts peerId, deviceName, and protocol version —
// never ownerId, mnemonics, or auth tokens.
import { isIPv4 } from "node:net";

import Bonjour from "bonjour-service";
import type { Browser, Service } from "bonjour-service";
import { Context, Effect, Layer } from "effect";

import { Logger } from "./logger.ts";
import { isLoopbackAddress } from "./tailscale.ts";

export const MDNS_SERVICE_TYPE = "bookmark";

export interface DiscoveredLanPeer {
  readonly addresses: readonly string[];
  readonly deviceName: string;
  readonly host: string;
  readonly lastSeenAt: string;
  readonly peerId: string;
  readonly port: number;
}

export interface MdnsStartArgs {
  readonly deviceName: string;
  readonly peerId: string;
  readonly port: number;
}

export type MdnsListener = (peers: readonly DiscoveredLanPeer[]) => void;

export interface MdnsDiscoveryService {
  readonly getNearbyPeers: () => readonly DiscoveredLanPeer[];
  readonly isActive: () => boolean;
  readonly lastError: () => string | null;
  readonly setEnabled: (
    enabled: boolean,
    args: MdnsStartArgs
  ) => Effect.Effect<void>;
  readonly subscribe: (listener: MdnsListener) => () => void;
}

export class MdnsDiscovery extends Context.Service<
  MdnsDiscovery,
  MdnsDiscoveryService
>()("bookmark/server-core/MdnsDiscovery") {}

const extractTxtString = (txt: unknown, key: string): string | null => {
  if (typeof txt !== "object" || txt === null) {
    return null;
  }
  const value = (txt as Record<string, unknown>)[key];
  if (typeof value === "string" && value !== "") {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    const decoded = value.toString("utf-8");
    return decoded === "" ? null : decoded;
  }
  return null;
};

const pickBestHost = (service: Service): string | null => {
  const addresses = service.addresses ?? [];
  // Prefer non-loopback, non-link-local IPv4 LAN address.
  const ipv4 = addresses.find(
    (addr) =>
      isIPv4(addr) && !isLoopbackAddress(addr) && !addr.startsWith("169.254.")
  );
  if (ipv4 !== undefined) {
    return ipv4;
  }
  const nonLoopback = addresses.find((addr) => !isLoopbackAddress(addr));
  if (nonLoopback !== undefined) {
    return nonLoopback;
  }
  if (
    service.referer?.address !== undefined &&
    !isLoopbackAddress(service.referer.address)
  ) {
    return service.referer.address;
  }
  return service.host || null;
};

const parseDiscoveredService = (
  service: Service,
  ownPeerId: string
): DiscoveredLanPeer | null => {
  const peerId = extractTxtString(service.txt, "peerId");
  if (peerId === null || peerId === ownPeerId) {
    return null;
  }
  const host = pickBestHost(service);
  if (host === null || service.port <= 0) {
    return null;
  }
  const deviceName =
    extractTxtString(service.txt, "name") ?? service.name ?? "Bookmark";
  return {
    addresses: [...(service.addresses ?? [])],
    deviceName,
    host,
    lastSeenAt: new Date().toISOString(),
    peerId,
    port: service.port,
  };
};

export const MdnsDiscoveryLive: Layer.Layer<MdnsDiscovery, never, Logger> =
  Layer.effect(
    MdnsDiscovery,
    Effect.gen(function* MdnsDiscoveryEffect() {
      const logger = yield* Logger;
      const peers = new Map<string, DiscoveredLanPeer>();
      const listeners = new Set<MdnsListener>();
      let bonjour: Bonjour | null = null;
      let browser: Browser | null = null;
      let published: Service | null = null;
      let active = false;
      let currentError: string | null = null;

      const emit = (): void => {
        const list = [...peers.values()];
        for (const listener of listeners) {
          listener(list);
        }
      };

      const stopMdns = (): void => {
        active = false;
        if (browser !== null) {
          try {
            browser.stop();
          } catch {
            // Ignore cleanup errors.
          }
          browser = null;
        }
        if (published !== null) {
          try {
            published.stop();
          } catch {
            // Ignore cleanup errors.
          }
          published = null;
        }
        if (bonjour !== null) {
          try {
            bonjour.destroy();
          } catch {
            // Ignore cleanup errors.
          }
          bonjour = null;
        }
        if (peers.size > 0) {
          peers.clear();
          emit();
        }
      };

      const startMdns = (args: MdnsStartArgs): void => {
        stopMdns();
        currentError = null;
        try {
          const instance = new Bonjour({}, (error: unknown) => {
            const message =
              error instanceof Error ? error.message : String(error);
            currentError = message;
            logger.warn("mdns socket warning", { message });
          });
          bonjour = instance;

          // Only publish peerId + deviceName + version — never ownerId or secrets.
          published = instance.publish({
            name: `${args.deviceName} (${args.peerId.slice(0, 6)})`,
            port: args.port,
            txt: {
              name: args.deviceName,
              peerId: args.peerId,
              v: "1",
            },
            type: MDNS_SERVICE_TYPE,
          });

          const nextBrowser = instance.find({ type: MDNS_SERVICE_TYPE });
          browser = nextBrowser;
          nextBrowser.on("up", (service: Service) => {
            const parsed = parseDiscoveredService(service, args.peerId);
            if (parsed === null) {
              return;
            }
            peers.set(parsed.peerId, parsed);
            emit();
          });
          nextBrowser.on("down", (service: Service) => {
            const peerId = extractTxtString(service.txt, "peerId");
            if (peerId !== null && peers.delete(peerId)) {
              emit();
            }
          });

          active = true;
          logger.info(
            `mdns advertising _${MDNS_SERVICE_TYPE}._tcp.local on port ${String(args.port)}`
          );
        } catch (error) {
          currentError = error instanceof Error ? error.message : String(error);
          active = false;
          logger.warn("mdns failed to start", { message: currentError });
        }
      };

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          stopMdns();
        })
      );

      return MdnsDiscovery.of({
        getNearbyPeers: () => [...peers.values()],
        isActive: () => active,
        lastError: () => currentError,
        setEnabled: (enabled, args) =>
          Effect.sync(() => {
            if (enabled) {
              startMdns(args);
            } else {
              stopMdns();
            }
          }),
        subscribe: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      });
    })
  );
