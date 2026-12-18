// Local Wi-Fi mDNS / DNS-SD discovery (`_linkrove._tcp.local`) using
// bonjour-service (pure TypeScript over Node dgram, cross-platform).
// Privacy invariant: only broadcasts peerId, deviceName, and protocol version —
// never ownerId, mnemonics, or auth tokens.
import { isIPv4 } from "node:net";

import Bonjour from "bonjour-service";
import type { Browser, Service } from "bonjour-service";
import { Context, Effect, Layer, Predicate } from "effect";

import { Logger } from "./logger.ts";
import { isLoopbackAddress } from "./tailscale.ts";

export const MDNS_SERVICE_TYPE = "bookmark";
export const MAX_DISCOVERED_PEERS = 128;

const MIN_PORT = 1;
const MAX_PORT = 65_535;
const IPV6_LINK_LOCAL_REGEX = /^fe[89ab][0-9a-f]:/iu;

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

export interface MdnsBonjourFactory {
  readonly create: (onError: (error: unknown) => void) => {
    readonly destroy: () => void;
    readonly find: (opts: { readonly type: string }) => Browser;
    readonly publish: (opts: {
      readonly name: string;
      readonly port: number;
      readonly txt: Record<string, string>;
      readonly type: string;
    }) => Service;
  };
}

const isLinkLocalAddress = (addr: string): boolean => {
  const lower = addr.trim().toLowerCase();
  return lower.startsWith("169.254.") || IPV6_LINK_LOCAL_REGEX.test(lower);
};

const isValidPort = (port: number): boolean =>
  Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT;

const extractTxtString = (txt: unknown, key: string): string | null => {
  if (!Predicate.isObject(txt)) {
    return null;
  }
  const value = txt[key];
  if (Predicate.isString(value) && value !== "") {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    const decoded = value.toString("utf-8");
    return decoded === "" ? null : decoded;
  }
  return null;
};

export const pickBestHost = (service: Service): string | null => {
  const addresses = service.addresses ?? [];
  // Prefer non-loopback, non-link-local IPv4 LAN address.
  const ipv4 = addresses.find(
    (addr) =>
      isIPv4(addr) && !isLoopbackAddress(addr) && !isLinkLocalAddress(addr)
  );
  if (ipv4 !== undefined) {
    return ipv4;
  }
  const nonLinkLocal = addresses.find(
    (addr) => !isLoopbackAddress(addr) && !isLinkLocalAddress(addr)
  );
  if (nonLinkLocal !== undefined) {
    return nonLinkLocal;
  }
  const referer = service.referer?.address;
  if (
    referer !== undefined &&
    !isLoopbackAddress(referer) &&
    !isLinkLocalAddress(referer)
  ) {
    return referer;
  }
  return service.host || null;
};

export const parseDiscoveredService = (
  service: Service,
  ownPeerId: string
): DiscoveredLanPeer | null => {
  const peerId = extractTxtString(service.txt, "peerId");
  if (peerId === null || peerId === ownPeerId) {
    return null;
  }
  const host = pickBestHost(service);
  if (host === null || !isValidPort(service.port)) {
    return null;
  }
  const deviceName =
    extractTxtString(service.txt, "name") ?? service.name ?? "Linkrove";
  return {
    addresses: [...(service.addresses ?? [])],
    deviceName,
    host,
    lastSeenAt: new Date().toISOString(),
    peerId,
    port: service.port,
  };
};

const defaultBonjourFactory: MdnsBonjourFactory = {
  create: (onError) => new Bonjour({}, onError),
};

export const makeMdnsDiscoveryLive = (
  factory: MdnsBonjourFactory = defaultBonjourFactory
): Layer.Layer<MdnsDiscovery, never, Logger> =>
  Layer.effect(
    MdnsDiscovery,
    Effect.gen(function* MdnsDiscoveryEffect() {
      const logger = yield* Logger;
      const peers = new Map<string, DiscoveredLanPeer>();
      const serviceKeyToPeerId = new Map<string, string>();
      const listeners = new Set<MdnsListener>();
      let bonjour: ReturnType<MdnsBonjourFactory["create"]> | null = null;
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

      const recordServiceKeys = (service: Service, peerId: string): void => {
        if (service.fqdn !== "") {
          serviceKeyToPeerId.set(service.fqdn, peerId);
        }
        if (service.name !== "") {
          serviceKeyToPeerId.set(service.name, peerId);
        }
      };

      const removePeerKeys = (peerId: string): void => {
        for (const [key, mappedPeerId] of serviceKeyToPeerId.entries()) {
          if (mappedPeerId === peerId) {
            serviceKeyToPeerId.delete(key);
          }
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
        serviceKeyToPeerId.clear();
        if (peers.size > 0) {
          peers.clear();
          emit();
        }
      };

      const startMdns = (args: MdnsStartArgs): void => {
        stopMdns();
        currentError = null;
        if (!isValidPort(args.port)) {
          currentError = `invalid mDNS port: ${String(args.port)}`;
          logger.warn("mdns failed to start", { message: currentError });
          return;
        }
        try {
          const instance = factory.create((socketWarning: unknown) => {
            const message =
              socketWarning instanceof Error
                ? socketWarning.message
                : String(socketWarning);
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
            if (
              !peers.has(parsed.peerId) &&
              peers.size >= MAX_DISCOVERED_PEERS
            ) {
              logger.warn("mdns peer cap reached; ignoring additional peer", {
                peerId: parsed.peerId,
              });
              return;
            }
            peers.set(parsed.peerId, parsed);
            recordServiceKeys(service, parsed.peerId);
            emit();
          });
          nextBrowser.on("down", (service: Service) => {
            const peerId =
              extractTxtString(service.txt, "peerId") ??
              serviceKeyToPeerId.get(service.fqdn) ??
              serviceKeyToPeerId.get(service.name) ??
              null;
            if (peerId !== null && peers.delete(peerId)) {
              removePeerKeys(peerId);
              emit();
            }
          });

          active = true;
          logger.info(
            `mdns advertising _${MDNS_SERVICE_TYPE}._tcp.local on port ${String(args.port)}`
          );
        } catch (error) {
          stopMdns();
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

export const MdnsDiscoveryLive: Layer.Layer<MdnsDiscovery, never, Logger> =
  makeMdnsDiscoveryLive();
