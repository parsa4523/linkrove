// Sync panel: unified mDNS + Tailscale + custom relay sync UI, QR/code
// pairing drawer, incoming pairing approvals, paired device allowlist, and
// collapsible recovery phrase backup/restore.
import { Mnemonic, mnemonicToOwnerSecret } from "@evolu/common";
import type { OwnerSyncStatus } from "@evolu/common/local-first";
import { QrCode as QrIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  useEvolu,
  useEvoluApp,
  useOwnerSyncStatus,
  useSyncSnapshot,
} from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import type { SyncSnapshot } from "../../lib/bridge";
import { Button } from "../../ui/button";
import {
  IncomingRequestsList,
  NearbyDevicesList,
  PairDrawer,
  PairedDevicesList,
  RecoverySection,
  TransportCards,
} from "./sync-panel-parts";

interface StatusSummary {
  readonly label: string;
  readonly tone: "ok" | "warn" | "bad" | "idle";
}

const dotClassOf = (tone: StatusSummary["tone"]): string => {
  if (tone === "ok") {
    return "bg-fresh";
  }
  if (tone === "bad") {
    return "bg-danger";
  }
  if (tone === "idle") {
    return "bg-dot";
  }
  return "bg-warn";
};

const summarizeSyncStatus = (
  status: OwnerSyncStatus,
  snapshot: SyncSnapshot
): StatusSummary => {
  const connectedPeers = snapshot.pairedPeers.filter((peer) => peer.connected);
  if (status.type === "Error") {
    return { label: `Sync error: ${status.error.type}`, tone: "bad" };
  }
  if (connectedPeers.length > 0) {
    const viaParts: string[] = [];
    if (connectedPeers.some((peer) => peer.activeTransport === "lan")) {
      viaParts.push("Wi-Fi");
    }
    if (connectedPeers.some((peer) => peer.activeTransport === "tailscale")) {
      viaParts.push("Tailscale");
    }
    const via = viaParts.length > 0 ? ` (${viaParts.join(" + ")})` : "";
    const countLabel =
      connectedPeers.length === 1
        ? "1 device reachable"
        : `${String(connectedPeers.length)} devices reachable`;
    const prefix = status.type === "Syncing" ? "Syncing" : "Synced";
    return {
      label: `${prefix} · ${countLabel}${via}`,
      tone: status.type === "Syncing" ? "warn" : "ok",
    };
  }
  if (snapshot.activePairingSession !== null) {
    return {
      label: "Ready to pair · broadcasting on Wi-Fi & Tailscale",
      tone: "ok",
    };
  }
  if (snapshot.pairedPeers.length > 0 || snapshot.customRelays.length > 0) {
    return status.type === "Synced"
      ? { label: "Synced · local relay ready", tone: "ok" }
      : { label: "Reconnecting to paired devices…", tone: "warn" };
  }
  return {
    label: "This device only · pair a device or connect over Tailscale",
    tone: "idle",
  };
};

export const SyncPanel = () => {
  const evolu = useEvolu();
  const app = useEvoluApp();
  const status = useOwnerSyncStatus();
  const snapshot = useSyncSnapshot();
  const summary = summarizeSyncStatus(status, snapshot);

  const [drawer, setDrawer] = useState<"none" | "pair" | "join">("none");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [joinInput, setJoinInput] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [joinFeedback, setJoinFeedback] = useState<{
    readonly text: string;
    readonly tone: "ok" | "error";
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const bridge = bookmarkBridge();
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const pairActiveRef = useRef(false);

  useEffect(() => {
    pairActiveRef.current =
      drawer === "pair" || snapshot.activePairingSession !== null;
  }, [drawer, snapshot.activePairingSession]);

  useEffect(
    () => () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (pairActiveRef.current) {
        void (async () => {
          try {
            await bridge.syncCancelPairingSession();
          } catch {
            // Unmount cleanup is best-effort.
          }
        })();
      }
    },
    [bridge]
  );

  const flashCopy = (key: string, value: string): void => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(value);
        if (!mountedRef.current) {
          return;
        }
        setCopiedKey(key);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) {
            setCopiedKey((current) => (current === key ? null : current));
          }
        }, 1400);
      } catch {
        if (mountedRef.current) {
          setPanelError("Could not copy to clipboard.");
        }
      }
    })();
  };

  const switchToLibrary = async (
    ownerId: string,
    ownerMnemonic: string
  ): Promise<void> => {
    if (ownerId === evolu.appOwner.id) {
      return;
    }
    const parsed = Mnemonic.fromUnknown(ownerMnemonic);
    if (parsed.ok) {
      await app.add(mnemonicToOwnerSecret(parsed.value));
    }
  };

  const togglePairDrawer = async (): Promise<void> => {
    setPanelError(null);
    if (drawer === "pair") {
      setDrawer("none");
      try {
        await bridge.syncCancelPairingSession();
      } catch {
        if (mountedRef.current) {
          setPanelError("Could not cancel pairing session.");
        }
      }
      return;
    }
    setDrawer("pair");
    try {
      await bridge.syncStartPairingSession({
        ownerId: evolu.appOwner.id,
        ownerMnemonic: evolu.appOwner.mnemonic,
      });
    } catch {
      if (mountedRef.current) {
        setDrawer("none");
        setPanelError("Could not start pairing session. Try again.");
      }
    }
  };

  const handleJoinSubmit = async (): Promise<void> => {
    const trimmed = joinInput.trim();
    if (trimmed === "") {
      return;
    }
    setJoinBusy(true);
    setJoinFeedback(null);
    try {
      const res = await bridge.syncJoinLibrary(trimmed);
      if (!res.ok) {
        setJoinFeedback({ text: res.error, tone: "error" });
        return;
      }
      setJoinInput("");
      const outcome = res.value;
      if (outcome.kind === "paired") {
        await switchToLibrary(outcome.ownerId, outcome.ownerMnemonic);
        setJoinFeedback({
          text: `Paired with ${outcome.deviceName}. Syncing library…`,
          tone: "ok",
        });
      } else if (outcome.kind === "pendingApproval") {
        setJoinFeedback({
          text: `Confirm code ${outcome.sasCode} on ${outcome.deviceName} to complete pairing.`,
          tone: "ok",
        });
      } else {
        setJoinFeedback({
          text: `Added relay ${outcome.relay.url}`,
          tone: "ok",
        });
      }
    } catch {
      setJoinFeedback({
        text: "Could not connect to that library. Check the link and try again.",
        tone: "error",
      });
    } finally {
      if (mountedRef.current) {
        setJoinBusy(false);
      }
    }
  };

  const handleAddTailscaleOrRelay = async (
    url: string
  ): Promise<{ readonly error: string | null }> => {
    try {
      const res = await bridge.syncJoinLibrary(url);
      if (!res.ok) {
        return { error: res.error };
      }
      const outcome = res.value;
      if (outcome.kind === "pendingApproval") {
        setJoinFeedback({
          text: `Confirm code ${outcome.sasCode} on ${outcome.deviceName} to complete pairing.`,
          tone: "ok",
        });
      } else if (outcome.kind === "paired") {
        await switchToLibrary(outcome.ownerId, outcome.ownerMnemonic);
      }
      return { error: null };
    } catch {
      return { error: "Could not add peer or relay. Try again." };
    }
  };

  const handlePairNearby = async (peerId: string): Promise<void> => {
    setPanelError(null);
    try {
      const res = await bridge.syncPairNearby(peerId);
      if (!res.ok) {
        setPanelError(res.error);
      }
    } catch {
      if (mountedRef.current) {
        setPanelError("Could not start pairing with that device.");
      }
    }
  };

  const handleApproveRequest = async (requestId: string): Promise<void> => {
    setPanelError(null);
    try {
      const ok = await bridge.syncApprovePairingRequest({
        ownerId: evolu.appOwner.id,
        ownerMnemonic: evolu.appOwner.mnemonic,
        requestId,
      });
      if (!ok && mountedRef.current) {
        setPanelError("Pairing request expired or failed. Try pairing again.");
      }
    } catch {
      if (mountedRef.current) {
        setPanelError("Could not approve pairing request.");
      }
    }
  };

  const handleDeclineRequest = async (requestId: string): Promise<void> => {
    setPanelError(null);
    try {
      await bridge.syncDeclinePairingRequest(requestId);
    } catch {
      if (mountedRef.current) {
        setPanelError("Could not decline pairing request.");
      }
    }
  };

  const handleRemovePeer = async (peerId: string): Promise<void> => {
    setPanelError(null);
    try {
      await bridge.syncRemovePairedPeer(peerId);
    } catch {
      if (mountedRef.current) {
        setPanelError("Could not remove synced device.");
      }
    }
  };

  const handleRefresh = async (): Promise<void> => {
    setRefreshing(true);
    setPanelError(null);
    try {
      await bridge.syncRefresh();
    } catch {
      if (mountedRef.current) {
        setPanelError("Could not refresh sync state.");
      }
    } finally {
      if (mountedRef.current) {
        setRefreshing(false);
      }
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-ink text-md font-semibold">Sync</h2>
          <p className="text-ink-soft flex items-center gap-2 text-xs">
            <span
              className={`inline-block size-2 shrink-0 rounded-full ${dotClassOf(summary.tone)}`}
            />
            <span>{summary.label}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            icon={<QrIcon className="size-3.5" />}
            onClick={() => {
              void togglePairDrawer();
            }}
            shape="pill"
            size="sm"
            variant="accent"
          >
            {drawer === "pair" ? "Close pairing" : "Pair another device"}
          </Button>
          <Button
            onClick={() => {
              setJoinFeedback(null);
              setDrawer((prev) => (prev === "join" ? "none" : "join"));
            }}
            shape="pill"
            size="sm"
            variant="soft"
          >
            Join existing library
          </Button>
        </div>
      </header>

      {panelError === null ? null : (
        <p className="text-danger text-xs" role="alert">
          {panelError}
        </p>
      )}

      <IncomingRequestsList
        onApprove={(requestId) => {
          void handleApproveRequest(requestId);
        }}
        onDecline={(requestId) => {
          void handleDeclineRequest(requestId);
        }}
        requests={snapshot.incomingRequests}
      />

      {drawer === "pair" && snapshot.activePairingSession !== null ? (
        <PairDrawer
          copied={copiedKey === "pairing-link"}
          onCopyLink={(link) => {
            flashCopy("pairing-link", link);
          }}
          session={snapshot.activePairingSession}
        />
      ) : null}

      {drawer === "join" ? (
        <div className="bg-surface-muted flex flex-col gap-2 rounded-xl p-4">
          <p className="text-ink text-xs font-semibold">
            Connect to an existing library
          </p>
          <div className="flex gap-2">
            <input
              aria-label="Pairing link, 8-digit code, or Tailscale relay URL"
              className="border-line bg-surface text-ink placeholder-ink-faint focus:border-accent min-w-0 flex-1 rounded-lg border px-3 py-1.5 font-mono text-xs outline-none"
              onChange={(event) => {
                setJoinInput(event.target.value);
                setJoinFeedback(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  void handleJoinSubmit();
                }
              }}
              placeholder="Paste pairing link, 8-digit code, or Tailscale wss://… URL"
              type="text"
              value={joinInput}
            />
            <Button
              disabled={joinInput.trim() === "" || joinBusy}
              onClick={() => {
                void handleJoinSubmit();
              }}
              shape="pill"
              size="sm"
              variant="accent"
            >
              {joinBusy ? "Connecting…" : "Connect"}
            </Button>
          </div>
          {joinFeedback === null ? null : (
            <p
              className={
                joinFeedback.tone === "error"
                  ? "text-danger text-xs"
                  : "text-fresh text-xs"
              }
              role="status"
            >
              {joinFeedback.text}
            </p>
          )}
          <p className="text-ink-faint text-xs">
            If the other computer is on your Wi-Fi, it will also appear
            automatically under <strong>Nearby on Wi-Fi</strong> below.
          </p>
        </div>
      ) : null}

      <PairedDevicesList
        onRemove={(peerId) => {
          void handleRemovePeer(peerId);
        }}
        peers={snapshot.pairedPeers}
      />

      <NearbyDevicesList
        mdnsEnabled={snapshot.mdnsEnabled}
        onPair={(peerId) => {
          void handlePairNearby(peerId);
        }}
        peers={snapshot.nearbyPeers}
      />

      <TransportCards
        copiedKey={copiedKey}
        onAddPeerOrRelay={handleAddTailscaleOrRelay}
        onCopyTsAddress={(address) => {
          flashCopy("ts-addr", address);
        }}
        onRefresh={() => {
          void handleRefresh();
        }}
        refreshing={refreshing}
        snapshot={snapshot}
      />

      <RecoverySection
        copiedMnemonic={copiedKey === "mnemonic"}
        onCopyMnemonic={(mnemonic) => {
          flashCopy("mnemonic", mnemonic);
        }}
      />
    </section>
  );
};
