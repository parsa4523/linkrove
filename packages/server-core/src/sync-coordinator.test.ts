// End-to-end tests for SyncCoordinator: TLS gateway auth, pairing link &
// 8-digit code redemption, rate limiting, interactive ECDH+SAS nearby pairing,
// peer revocation, and mDNS transport toggle enforcement.
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Effect, Layer, ManagedRuntime } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { makeConfigLayer } from "./config.ts";
import { EvoluRelay, makeEvoluRelayLive } from "./evolu-relay.ts";
import { LoggerLive } from "./logger.ts";
import { MdnsDiscovery } from "./mdns.ts";
import type { DiscoveredLanPeer, MdnsListener } from "./mdns.ts";
import {
  SyncCoordinator,
  makeSyncCoordinatorLive,
} from "./sync-coordinator.ts";
import type { PairingCompletedEvent } from "./sync-coordinator.ts";
import { classifyInboundTransport } from "./sync/peer-gateway.ts";
import { tlsJsonRequest } from "./sync/peer-tls-client.ts";
import { EMPTY_TAILSCALE_INFO, Tailscale } from "./tailscale.ts";
import type { TailscaleInfo } from "./tailscale.ts";
import { generateSelfSignedCert } from "./x509.ts";

const OWNER_ID = "aaaaaaaaaaaaaaaaaaaaAg";
const OWNER_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";

interface TestNode {
  readonly coordinator: SyncCoordinator["Service"];
  readonly relay: EvoluRelay["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<
    EvoluRelay | MdnsDiscovery | SyncCoordinator | Tailscale,
    never
  >;
  readonly setNearbyPeers: (peers: readonly DiscoveredLanPeer[]) => void;
  readonly tmpDir: string;
}

const createTestNode = async (args: {
  readonly deviceName: string;
  readonly tailscale?: TailscaleInfo;
}): Promise<TestNode> => {
  const tmpDir = mkdtempSync(path.join(tmpdir(), "linkrove-sync-coord-"));
  const configLayer = makeConfigLayer({
    deviceName: args.deviceName,
    userDataDir: tmpDir,
  });
  const loggerLayer = LoggerLive.pipe(Layer.provide(configLayer));
  const relayLayer = makeEvoluRelayLive({ port: 0 }).pipe(
    Layer.provide(Layer.merge(configLayer, loggerLayer))
  );

  let nearby: readonly DiscoveredLanPeer[] = [];
  const listeners = new Set<MdnsListener>();
  let mdnsActive = false;

  const mdnsLayer = Layer.succeed(
    MdnsDiscovery,
    MdnsDiscovery.of({
      getNearbyPeers: () => nearby,
      isActive: () => mdnsActive,
      lastError: () => null,
      setEnabled: (enabled) =>
        Effect.sync(() => {
          mdnsActive = enabled;
        }),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    })
  );

  const tsInfo = args.tailscale ?? EMPTY_TAILSCALE_INFO;
  const tailscaleLayer = Layer.succeed(
    Tailscale,
    Tailscale.of({
      getStatus: () => tsInfo,
      refresh: () => Effect.succeed(tsInfo),
    })
  );

  const depsLayer = Layer.mergeAll(
    configLayer,
    loggerLayer,
    relayLayer,
    mdnsLayer,
    tailscaleLayer
  );
  const fullLayer = Layer.mergeAll(
    depsLayer,
    makeSyncCoordinatorLive({
      advertiseHost: "127.0.0.1",
      gatewayPort: 0,
    }).pipe(Layer.provide(depsLayer))
  );

  const runtime = ManagedRuntime.make(fullLayer);
  const { coordinator, relay } = await runtime.runPromise(
    Effect.gen(function* resolveServices() {
      const c = yield* SyncCoordinator;
      const r = yield* EvoluRelay;
      // Wait for loopback relay to finish binding.
      for (let i = 0; i < 50 && !r.isRunning(); i += 1) {
        yield* Effect.sleep("50 millis");
      }
      return { coordinator: c, relay: r };
    })
  );

  return {
    coordinator,
    relay,
    runtime,
    setNearbyPeers: (peers) => {
      nearby = peers;
      for (const listener of listeners) {
        listener(peers);
      }
    },
    tmpDir,
  };
};

const tryWsOpen = async (
  url: string,
  options?: { readonly headers?: Record<string, string> }
): Promise<boolean> => {
  const controller = new AbortController();
  const ws = new WebSocket(url, {
    headers: options?.headers,
    rejectUnauthorized: false,
  });
  const timer = setTimeout(() => controller.abort(), 3000);
  ws.once("close", () => controller.abort());
  ws.once("error", () => controller.abort());
  ws.once("unexpected-response", () => {
    ws.terminate();
    controller.abort();
  });
  try {
    await once(ws, "open", { signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    controller.abort();
    ws.close();
  }
};

describe("SyncCoordinator", () => {
  const nodes: TestNode[] = [];

  afterEach(async () => {
    while (nodes.length > 0) {
      const node = nodes.pop();
      if (node !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- sequential test teardown
        await node.runtime.dispose();
        rmSync(node.tmpDir, { force: true, recursive: true });
      }
    }
  });

  it("rejects unauthorized peers, pairs via pairing link, bridges wss sync, and revokes on remove", async () => {
    const alice = await createTestNode({ deviceName: "Alice Mac" });
    const bob = await createTestNode({ deviceName: "Bob ThinkPad" });
    nodes.push(alice, bob);

    await alice.runtime.runPromise(alice.relay.registerOwner(OWNER_ID));
    await bob.runtime.runPromise(bob.relay.registerOwner(OWNER_ID));

    const aliceSnap = alice.coordinator.getSnapshot();
    // Unauthenticated stranger connecting to Alice's gateway is rejected.
    expect(
      await tryWsOpen(
        `wss://127.0.0.1:${String(aliceSnap.relayPort)}/?ownerId=${OWNER_ID}`
      )
    ).toBe(false);
    expect(
      await tryWsOpen(
        `wss://127.0.0.1:${String(aliceSnap.relayPort)}/?ownerId=${OWNER_ID}`,
        { headers: { authorization: "Bearer forged-token" } }
      )
    ).toBe(false);

    // Alice starts a pairing session; Bob joins via the pairing link.
    const session = await alice.runtime.runPromise(
      alice.coordinator.startPairingSession(OWNER_MNEMONIC, OWNER_ID)
    );
    const joined = await bob.runtime.runPromise(
      bob.coordinator.joinWithInput(session.pairingLink)
    );
    expect(joined.kind).toBe("paired");
    if (joined.kind === "paired") {
      expect(joined.ownerId).toBe(OWNER_ID);
      expect(joined.ownerMnemonic).toBe(OWNER_MNEMONIC);
    }

    const bobSnap = bob.coordinator.getSnapshot();
    expect(bobSnap.pairedPeers).toHaveLength(1);
    expect(alice.coordinator.getSnapshot().pairedPeers).toHaveLength(1);

    // Bob's loopback bridge opens an authenticated wss:// tunnel to Alice's relay.
    const peerUrl = bobSnap.desiredRelayUrls.find((u) =>
      u.includes(`/peer/${aliceSnap.peerId}/`)
    );
    expect(peerUrl).toBeDefined();
    const bridgeWs = new WebSocket(`${peerUrl ?? ""}?ownerId=${OWNER_ID}`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const [firstMsg] = (await once(bridgeWs, "message", {
      signal: controller.signal,
    })) as [unknown];
    clearTimeout(timer);
    // Evolu relay sends empty text heartbeat on connection open.
    expect(String(firstMsg)).toBe("");
    bridgeWs.close();
    await once(bridgeWs, "close");

    // Removing Alice on Bob drops the bridge route; removing Bob on Alice revokes Bob's token.
    await alice.runtime.runPromise(
      alice.coordinator.removePairedPeer(bobSnap.peerId)
    );
    expect(alice.coordinator.getSnapshot().pairedPeers).toHaveLength(0);
    expect(await tryWsOpen(`${peerUrl ?? ""}?ownerId=${OWNER_ID}`)).toBe(false);
  });

  it("supports interactive nearby ECDH + SAS pairing with explicit approval", async () => {
    const alice = await createTestNode({ deviceName: "Alice Mac" });
    const bob = await createTestNode({ deviceName: "Bob ThinkPad" });
    nodes.push(alice, bob);

    await alice.runtime.runPromise(alice.relay.registerOwner(OWNER_ID));
    await bob.runtime.runPromise(bob.relay.registerOwner(OWNER_ID));

    const completed: PairingCompletedEvent[] = [];
    bob.coordinator.setEventSink({
      onPairingCompleted: (event) => {
        completed.push(event);
      },
    });

    const aliceSnap = alice.coordinator.getSnapshot();
    bob.setNearbyPeers([
      {
        addresses: ["127.0.0.1"],
        deviceName: "Alice Mac",
        host: "127.0.0.1",
        lastSeenAt: new Date().toISOString(),
        peerId: aliceSnap.peerId,
        port: aliceSnap.relayPort,
      },
    ]);

    const initiated = await bob.runtime.runPromise(
      bob.coordinator.pairWithNearbyPeer(aliceSnap.peerId)
    );

    const aliceIncoming = alice.coordinator.getSnapshot().incomingRequests;
    expect(aliceIncoming).toHaveLength(1);
    const [req] = aliceIncoming;
    expect(req?.sasCode).toBe(initiated.sasCode);

    const approved = await alice.runtime.runPromise(
      alice.coordinator.approveIncomingRequest(
        req?.requestId ?? "",
        OWNER_MNEMONIC,
        OWNER_ID
      )
    );
    expect(approved).toBe(true);

    // Wait for Bob's background poll to receive encrypted payload and complete handshake.
    for (let i = 0; i < 30 && completed.length === 0; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- wait for async pairing poll
      await sleep(200);
    }
    expect(completed).toHaveLength(1);
    expect(completed[0]?.ownerMnemonic).toBe(OWNER_MNEMONIC);
    expect(bob.coordinator.getSnapshot().pairedPeers).toHaveLength(1);
    expect(alice.coordinator.getSnapshot().pairedPeers).toHaveLength(1);
  });

  it("pairs via 8-digit code and locks session after 5 failed attempts", async () => {
    const alice = await createTestNode({ deviceName: "Alice Mac" });
    const bob = await createTestNode({ deviceName: "Bob ThinkPad" });
    nodes.push(alice, bob);

    await alice.runtime.runPromise(alice.relay.registerOwner(OWNER_ID));
    const aliceSnap = alice.coordinator.getSnapshot();
    bob.setNearbyPeers([
      {
        addresses: ["127.0.0.1"],
        deviceName: "Alice Mac",
        host: "127.0.0.1",
        lastSeenAt: new Date().toISOString(),
        peerId: aliceSnap.peerId,
        port: aliceSnap.relayPort,
      },
    ]);

    const session = await alice.runtime.runPromise(
      alice.coordinator.startPairingSession(OWNER_MNEMONIC, OWNER_ID)
    );

    // 5 wrong code attempts invalidate the session.
    const wrongCode =
      session.code === "0000 · 0000" ? "1111 · 1111" : "0000 · 0000";
    for (let i = 0; i < 5; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- sequential rate-limit verification
      await expect(
        bob.runtime.runPromise(bob.coordinator.joinWithInput(wrongCode))
      ).rejects.toThrow();
    }
    expect(alice.coordinator.getSnapshot().activePairingSession).toBeNull();

    // Fresh session succeeds with exact 8-digit code.
    const session2 = await alice.runtime.runPromise(
      alice.coordinator.startPairingSession(OWNER_MNEMONIC, OWNER_ID)
    );
    const joined = await bob.runtime.runPromise(
      bob.coordinator.joinWithInput(session2.code)
    );
    expect(joined.kind).toBe("paired");
  });

  it("rejects TLS fingerprint mismatch at handshake time before sending HTTP headers", async () => {
    const cert = generateSelfSignedCert("wrong-peer");
    let serverSawRequest = false;
    const server = https.createServer(
      { cert: cert.certPem, key: cert.keyPem },
      (_req, res) => {
        serverSawRequest = true;
        res.writeHead(200);
        res.end("{}");
      }
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      const wrongFingerprint =
        cert.fingerprint === "a".repeat(64) ? "b".repeat(64) : "a".repeat(64);
      await expect(
        tlsJsonRequest({
          expectedFingerprint: wrongFingerprint,
          headers: { authorization: "Bearer secret-token-must-not-leak" },
          host: "127.0.0.1",
          method: "GET",
          path: "/peer/info",
          port,
        })
      ).rejects.toThrow("Peer TLS certificate fingerprint mismatch");

      // Give server event loop a tick to ensure no HTTP request arrived.
      await sleep(30);
      expect(serverSawRequest).toBe(false);
    } finally {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    }
  });

  it("closes active inbound sockets when mDNS transport is toggled off", async () => {
    expect(classifyInboundTransport("100.64.0.5")).toBe("tailscale");
    expect(classifyInboundTransport("192.168.1.42")).toBe("mdns");
    expect(classifyInboundTransport("127.0.0.1")).toBe("other");

    const alice = await createTestNode({ deviceName: "Alice Mac" });
    const bob = await createTestNode({ deviceName: "Bob ThinkPad" });
    nodes.push(alice, bob);

    await alice.runtime.runPromise(alice.relay.registerOwner(OWNER_ID));
    await bob.runtime.runPromise(bob.relay.registerOwner(OWNER_ID));

    const session = await alice.runtime.runPromise(
      alice.coordinator.startPairingSession(OWNER_MNEMONIC, OWNER_ID)
    );
    const joined = await bob.runtime.runPromise(
      bob.coordinator.joinWithInput(session.pairingLink)
    );
    expect(joined.kind).toBe("paired");

    const aliceSnap = alice.coordinator.getSnapshot();
    const bobSnap = bob.coordinator.getSnapshot();
    const peerUrl = bobSnap.desiredRelayUrls.find((u) =>
      u.includes(`/peer/${aliceSnap.peerId}/`)
    );
    expect(peerUrl).toBeDefined();

    const bridgeWs = new WebSocket(`${peerUrl ?? ""}?ownerId=${OWNER_ID}`);
    const openCtrl = new AbortController();
    const openTimer = setTimeout(() => openCtrl.abort(), 4000);
    await once(bridgeWs, "message", { signal: openCtrl.signal });
    clearTimeout(openTimer);

    const closePromise = once(bridgeWs, "close");
    // Disabling mDNS on Alice must immediately close Alice's inbound socket.
    await alice.runtime.runPromise(alice.coordinator.setMdnsEnabled(false));
    await closePromise;

    // New inbound connections on disabled mDNS transport are rejected.
    expect(await tryWsOpen(`${peerUrl ?? ""}?ownerId=${OWNER_ID}`)).toBe(false);
  });

  it("allows only one winner under concurrent /pair/redeem races", async () => {
    const alice = await createTestNode({ deviceName: "Alice Mac" });
    const bob = await createTestNode({ deviceName: "Bob ThinkPad" });
    const carol = await createTestNode({ deviceName: "Carol Mini" });
    nodes.push(alice, bob, carol);

    await alice.runtime.runPromise(alice.relay.registerOwner(OWNER_ID));
    const session = await alice.runtime.runPromise(
      alice.coordinator.startPairingSession(OWNER_MNEMONIC, OWNER_ID)
    );

    const [bobResult, carolResult] = await Promise.allSettled([
      bob.runtime.runPromise(
        bob.coordinator.joinWithInput(session.pairingLink)
      ),
      carol.runtime.runPromise(
        carol.coordinator.joinWithInput(session.pairingLink)
      ),
    ]);

    const fulfilled = [bobResult, carolResult].filter(
      (r) => r.status === "fulfilled"
    );
    const rejected = [bobResult, carolResult].filter(
      (r) => r.status === "rejected"
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(alice.coordinator.getSnapshot().pairedPeers).toHaveLength(1);
    expect(alice.coordinator.getSnapshot().activePairingSession).toBeNull();
  });

  it("fails addCustomRelay with a typed SyncCoordinatorError on invalid URLs", async () => {
    const alice = await createTestNode({ deviceName: "Alice Mac" });
    nodes.push(alice);

    await expect(
      alice.runtime.runPromise(
        alice.coordinator.addCustomRelay("https://not-a-ws-relay.example")
      )
    ).rejects.toThrow("Relay URL must start with ws:// or wss://");
  });
});
