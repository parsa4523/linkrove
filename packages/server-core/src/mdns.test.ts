import type { Browser, Service } from "bonjour-service";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";

import { Logger, makeLogger } from "./logger.ts";
import {
  MAX_DISCOVERED_PEERS,
  MDNS_SERVICE_TYPE,
  MdnsDiscovery,
  makeMdnsDiscoveryLive,
  parseDiscoveredService,
  pickBestHost,
} from "./mdns.ts";
import type { MdnsBonjourFactory } from "./mdns.ts";

const makeService = (overrides: Partial<Service> = {}): Service =>
  ({
    addresses: ["192.168.1.20"],
    fqdn: "Peer._linkrove._tcp.local",
    host: "peer.local",
    name: "Peer (abc123)",
    port: 49_872,
    txt: { name: "Peer Mac", peerId: "peer-remote" },
    ...overrides,
  }) as unknown as Service;

describe("mdns helpers", () => {
  it("skips link-local IPv6 fe80:: and IPv4 169.254. addresses in pickBestHost", () => {
    const svc = makeService({
      addresses: ["127.0.0.1", "169.254.1.2", "fe80::1", "2001:db8::5"],
      host: "fallback.local",
    });
    expect(pickBestHost(svc)).toBe("2001:db8::5");

    const onlyLinkLocal = makeService({
      addresses: ["fe80::1234", "169.254.10.20"],
      host: "fallback.local",
      referer: { address: "fe80::9999", family: "IPv6", port: 5353, size: 10 },
    });
    expect(pickBestHost(onlyLinkLocal)).toBe("fallback.local");
  });

  it("validates port bounds and ignores self peerId", () => {
    expect(parseDiscoveredService(makeService({ port: 0 }), "self")).toBeNull();
    expect(
      parseDiscoveredService(makeService({ port: 65_536 }), "self")
    ).toBeNull();
    expect(
      parseDiscoveredService(makeService({ port: 49_872.5 }), "self")
    ).toBeNull();
    expect(parseDiscoveredService(makeService(), "peer-remote")).toBeNull();
    const ok = parseDiscoveredService(makeService(), "self");
    expect(ok?.peerId).toBe("peer-remote");
    expect(ok?.port).toBe(49_872);
  });
});

describe("MdnsDiscoveryLive", () => {
  it("cleans up Bonjour on partial start failure", async () => {
    let destroyed = false;
    let publishedStopped = false;
    const factory: MdnsBonjourFactory = {
      create: () => ({
        destroy: () => {
          destroyed = true;
        },
        find: () => {
          throw new Error("find failed");
        },
        publish: () =>
          ({
            stop: () => {
              publishedStopped = true;
            },
          }) as unknown as Service,
      }),
    };

    const layer = makeMdnsDiscoveryLive(factory).pipe(
      Layer.provide(Layer.succeed(Logger, Logger.of(makeLogger(null))))
    );

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* verifyCleanup() {
          const mdns = yield* MdnsDiscovery;
          yield* mdns.setEnabled(true, {
            deviceName: "Test Mac",
            peerId: "self-peer",
            port: 49_872,
          });
          expect(mdns.isActive()).toBe(false);
          expect(mdns.lastError()).toContain("find failed");
          expect(publishedStopped).toBe(true);
          expect(destroyed).toBe(true);
        }),
        layer
      )
    );
  });

  it("removes peers on down even when txt.peerId is missing and caps peers map", async () => {
    const handlers = new Map<string, ((service: Service) => void)[]>();
    const emitEvent = (event: string, service: Service): void => {
      for (const fn of handlers.get(event) ?? []) {
        fn(service);
      }
    };
    const fakeBrowser = {
      on: (event: string, fn: (service: Service) => void) => {
        const list = handlers.get(event) ?? [];
        list.push(fn);
        handlers.set(event, list);
        return fakeBrowser;
      },
      // oxlint-disable-next-line no-empty-function -- fake browser stop
      stop: () => {},
    } as unknown as Browser;

    const seenTypes: { find?: string; publish?: string } = {};
    const factory: MdnsBonjourFactory = {
      create: () => ({
        // oxlint-disable-next-line no-empty-function -- fake bonjour destroy
        destroy: () => {},
        find: (opts) => {
          seenTypes.find = opts.type;
          return fakeBrowser;
        },
        publish: (opts) => {
          seenTypes.publish = opts.type;
          return {
            // oxlint-disable-next-line no-empty-function -- fake service stop
            stop: () => {},
          } as unknown as Service;
        },
      }),
    };

    const layer = makeMdnsDiscoveryLive(factory).pipe(
      Layer.provide(Layer.succeed(Logger, Logger.of(makeLogger(null))))
    );

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* verifyDownAndCap() {
          const mdns = yield* MdnsDiscovery;
          yield* mdns.setEnabled(true, {
            deviceName: "Test Mac",
            peerId: "self-peer",
            port: 49_872,
          });

          expect(MDNS_SERVICE_TYPE).toBe("linkrove");
          expect(seenTypes).toEqual({
            find: "linkrove",
            publish: "linkrove",
          });

          const peerSvc = makeService({
            fqdn: "Alpha._linkrove._tcp.local",
            name: "Alpha (111111)",
            txt: { name: "Alpha", peerId: "peer-alpha" },
          });
          emitEvent("up", peerSvc);
          expect(mdns.getNearbyPeers()).toHaveLength(1);

          // Down event without txt.peerId still removes peer via fqdn/name map.
          emitEvent(
            "down",
            makeService({
              fqdn: "Alpha._linkrove._tcp.local",
              name: "Alpha (111111)",
              txt: {},
            })
          );
          expect(mdns.getNearbyPeers()).toHaveLength(0);

          // Cap peers map size at MAX_DISCOVERED_PEERS.
          for (let i = 0; i < MAX_DISCOVERED_PEERS + 10; i += 1) {
            emitEvent(
              "up",
              makeService({
                fqdn: `P${String(i)}._linkrove._tcp.local`,
                name: `P${String(i)}`,
                txt: { name: `P${String(i)}`, peerId: `peer-${String(i)}` },
              })
            );
          }
          expect(mdns.getNearbyPeers()).toHaveLength(MAX_DISCOVERED_PEERS);
        }),
        layer
      )
    );
  });
});
