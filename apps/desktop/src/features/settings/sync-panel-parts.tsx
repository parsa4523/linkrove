// Focused sub-sections for SyncPanel so each component stays shallow and readable.
import { Mnemonic, mnemonicToOwnerSecret } from "@evolu/common";
import { ChevronDown, ChevronUp, RefreshCw, Share2, Wifi } from "lucide-react";
import { useState } from "react";

import { useEvolu, useEvoluApp } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import type {
  ActivePairingSessionView,
  IncomingPairingRequestView,
  NearbyPeerView,
  PairedPeerView,
  SyncSnapshot,
} from "../../lib/bridge";
import { Button } from "../../ui/button";
import { ConfirmDialog } from "../../ui/confirm-dialog";
import { statusRowVariants } from "../../ui/status-row";
import { QrCode } from "./qr-code";

const formatRelativeTime = (iso: string | null): string => {
  if (iso === null) {
    return "paired";
  }
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(iso)) / 1000)
  );
  if (diffSec < 15) {
    return "just now";
  }
  if (diffSec < 60) {
    return `${String(diffSec)}s ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${String(diffMin)}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${String(diffHours)}h ago`;
  }
  return new Date(iso).toLocaleDateString();
};

const transportBadgeOf = (
  peer: PairedPeerView
): { readonly className: string; readonly label: string } => {
  if (peer.connected && peer.activeTransport === "lan") {
    return {
      className: "bg-fresh/14 text-fresh",
      label: "Wi-Fi (mDNS)",
    };
  }
  if (peer.connected && peer.activeTransport === "tailscale") {
    return {
      className: "bg-accent-soft text-accent-deep",
      label: "Tailscale",
    };
  }
  return {
    className: "bg-surface border border-line text-ink-faint",
    label: "Offline",
  };
};

const peerMetaText = (peer: PairedPeerView): string => {
  if (
    peer.connected &&
    peer.activeTransport === "lan" &&
    peer.lanAddress !== null
  ) {
    return peer.lanAddress;
  }
  if (
    peer.connected &&
    peer.activeTransport === "tailscale" &&
    peer.tailscaleAddress !== null
  ) {
    return peer.tailscaleAddress;
  }
  return peer.tailscaleAddress ?? peer.lanAddress ?? "awaiting connection";
};

const nearbyMetaText = (peer: NearbyPeerView): string => {
  if (peer.pairingStatus === "waitingApproval" && peer.sasCode !== null) {
    return `Confirm code ${peer.sasCode} on ${peer.deviceName}…`;
  }
  if (peer.pairingStatus === "failed" && peer.error !== null) {
    return peer.error;
  }
  return `Ready to pair on local Wi-Fi (${peer.host})`;
};

const mdnsStateLabel = (snapshot: SyncSnapshot): string => {
  if (!snapshot.mdnsEnabled) {
    return "Off";
  }
  return snapshot.mdnsActive ? "Active" : "Starting";
};

const tailscaleDescription = (snapshot: SyncSnapshot): string => {
  if (snapshot.tailscale.running) {
    return "Detected Tailscale on this device. Syncs encrypted over your tailnet even when away from home.";
  }
  if (snapshot.tailscale.installed) {
    return "Tailscale is installed but not running. Start Tailscale for off-network sync.";
  }
  return "Optional. Install Tailscale or paste a self-hosted relay URL to sync across networks.";
};

export const IncomingRequestsList = ({
  onApprove,
  onDecline,
  requests,
}: {
  readonly onApprove: (requestId: string) => void;
  readonly onDecline: (requestId: string) => void;
  readonly requests: readonly IncomingPairingRequestView[];
}) => (
  <>
    {requests.map((req) => (
      <div
        className="border-accent/35 bg-accent-soft/60 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3"
        key={req.requestId}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-ink text-xs font-semibold">
            {req.deviceName} wants to sync with this library
          </p>
          <p className="text-ink-soft text-xs">
            Confirm this 8-digit code matches the other screen:{" "}
            <span className="text-ink font-mono font-semibold tracking-wider">
              {req.sasCode}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={() => {
              onApprove(req.requestId);
            }}
            shape="pill"
            size="sm"
            variant="accent"
          >
            Approve
          </Button>
          <Button
            onClick={() => {
              onDecline(req.requestId);
            }}
            shape="pill"
            size="sm"
            variant="soft"
          >
            Decline
          </Button>
        </div>
      </div>
    ))}
  </>
);

export const PairDrawer = ({
  copied,
  onCopyLink,
  session,
}: {
  readonly copied: boolean;
  readonly onCopyLink: (link: string) => void;
  readonly session: ActivePairingSessionView;
}) => (
  <div className="bg-surface-muted flex flex-col gap-4 rounded-xl p-4 sm:flex-row sm:items-center">
    <div className="flex size-30 shrink-0 items-center justify-center rounded-xl bg-white p-2 shadow-xs">
      <QrCode size={104} value={session.pairingLink} />
    </div>
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <p className="text-ink text-xs font-semibold">
        Scan on another device or enter this code on another computer
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="border-line bg-surface text-ink tracking-label rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold">
          {session.code}
        </span>
        <button
          className="border-line bg-surface text-ink hover:border-accent hover:text-accent rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
          onClick={() => {
            onCopyLink(session.pairingLink);
          }}
          type="button"
        >
          {copied ? "Copied!" : "Copy pairing link"}
        </button>
      </div>
      <p className="text-ink-faint text-xs">
        Includes your Wi-Fi &amp; Tailscale endpoints automatically. Expires in
        5 minutes — your 24-word recovery key never appears in mDNS broadcasts.
      </p>
    </div>
  </div>
);

export const PairedDevicesList = ({
  onRemove,
  peers,
}: {
  readonly onRemove: (peerId: string) => void;
  readonly peers: readonly PairedPeerView[];
}) => {
  if (peers.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="text-ink-soft flex items-center justify-between text-xs font-semibold">
        <span>Your synced devices</span>
        <span className="text-ink-faint font-normal">
          Encrypted peer-to-peer via Evolu
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {peers.map((peer) => {
          const badge = transportBadgeOf(peer);
          const rowStyles = statusRowVariants({
            dot: peer.connected ? "ok" : "idle",
          });
          return (
            <li
              className={rowStyles.root({ className: "flex-wrap" })}
              data-dot={peer.connected ? "ok" : "idle"}
              key={peer.peerId}
            >
              <span aria-hidden className={rowStyles.dot()} />
              <span className={rowStyles.name()}>{peer.deviceName}</span>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}
              >
                {badge.label}
              </span>
              <span className={rowStyles.path()}>{peerMetaText(peer)}</span>
              <span className={rowStyles.when()}>
                {formatRelativeTime(peer.lastSyncedAt)}
              </span>
              <button
                className={rowStyles.pill()}
                onClick={() => {
                  onRemove(peer.peerId);
                }}
                type="button"
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export const NearbyDevicesList = ({
  mdnsEnabled,
  onPair,
  peers,
}: {
  readonly mdnsEnabled: boolean;
  readonly onPair: (peerId: string) => void;
  readonly peers: readonly NearbyPeerView[];
}) => {
  if (!mdnsEnabled || peers.length === 0) {
    return null;
  }
  const rowStyles = statusRowVariants({ dot: "idle" });
  return (
    <div className="flex flex-col gap-2">
      <div className="text-ink-soft flex items-center justify-between text-xs font-semibold">
        <span>Nearby on Wi-Fi</span>
        <span className="text-ink-faint font-normal">Auto-discovered</span>
      </div>
      <ul className="flex flex-col gap-2">
        {peers.map((peer) => (
          <li
            className={rowStyles.root({ className: "flex-wrap" })}
            data-dot="idle"
            key={peer.peerId}
          >
            <span
              aria-hidden
              className="bg-warn size-1.75 shrink-0 rounded-full"
            />
            <span className={rowStyles.name()}>{peer.deviceName}</span>
            <span className={rowStyles.path()}>{nearbyMetaText(peer)}</span>
            <div className="ml-auto flex items-center gap-2">
              <button
                className={rowStyles.pill({
                  className: "bg-accent text-on-accent hover:brightness-108",
                })}
                disabled={peer.pairingStatus === "waitingApproval"}
                onClick={() => {
                  onPair(peer.peerId);
                }}
                type="button"
              >
                {peer.pairingStatus === "waitingApproval"
                  ? "Waiting…"
                  : "Pair…"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const TransportCards = ({
  copiedKey,
  onAddPeerOrRelay,
  onCopyTsAddress,
  onRefresh,
  refreshing,
  snapshot,
}: {
  readonly copiedKey: string | null;
  readonly onAddPeerOrRelay: (
    url: string
  ) => Promise<{ readonly error: string | null }>;
  readonly onCopyTsAddress: (address: string) => void;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly snapshot: SyncSnapshot;
}) => {
  const [customRelayInput, setCustomRelayInput] = useState("");
  const [customRelayError, setCustomRelayError] = useState<string | null>(null);
  const bridge = bookmarkBridge();

  const tsHost = snapshot.tailscale.dnsName ?? snapshot.tailscale.tailscaleIp;
  const tsAddress =
    snapshot.tailscale.running && tsHost !== null
      ? `wss://${tsHost}:${String(snapshot.relayPort)}`
      : null;

  const submitAdd = async (): Promise<void> => {
    const trimmed = customRelayInput.trim();
    if (trimmed === "") {
      return;
    }
    setCustomRelayError(null);
    const result = await onAddPeerOrRelay(trimmed);
    if (result.error === null) {
      setCustomRelayInput("");
    } else {
      setCustomRelayError(result.error);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="text-ink-soft flex items-center justify-between text-xs font-semibold">
        <span>How devices find each other</span>
        <button
          className="text-ink-faint hover:text-ink inline-flex items-center gap-1 text-xs font-medium"
          onClick={onRefresh}
          type="button"
        >
          <RefreshCw className={`size-3 ${refreshing ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="border-line bg-surface-muted flex flex-col gap-2.5 rounded-xl border p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-ink flex items-center gap-2 text-xs font-semibold">
              <Wifi className="size-3.5" />
              <span>Local Wi-Fi (mDNS)</span>
            </div>
            <button
              aria-checked={snapshot.mdnsEnabled}
              aria-label="Toggle Local Wi-Fi mDNS discovery"
              className={`relative h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors ${
                snapshot.mdnsEnabled ? "bg-accent" : "bg-line"
              }`}
              onClick={() => {
                void bridge.syncSetMdnsEnabled(!snapshot.mdnsEnabled);
              }}
              role="switch"
              type="button"
            >
              <span
                className={`block size-4 rounded-full bg-white shadow-xs transition-transform ${
                  snapshot.mdnsEnabled ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>
          <p className="text-ink-faint text-xs">
            Zero setup. Automatically syncs with paired devices on the same home
            or office Wi-Fi across macOS, Windows, and Linux.
          </p>
          <div className="border-line bg-surface text-ink flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-xs">
            <span className="truncate">
              _bookmark._tcp.local · :{String(snapshot.relayPort)}
            </span>
            <span
              className={`shrink-0 font-sans font-semibold ${
                snapshot.mdnsEnabled && snapshot.mdnsActive
                  ? "text-fresh"
                  : "text-ink-faint"
              }`}
            >
              {mdnsStateLabel(snapshot)}
            </span>
          </div>
          {snapshot.mdnsError === null ? null : (
            <p className="text-warn text-xs">{snapshot.mdnsError}</p>
          )}
        </div>

        <div className="border-line bg-surface-muted flex flex-col gap-2.5 rounded-xl border p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-ink flex items-center gap-2 text-xs font-semibold">
              <Share2 className="size-3.5" />
              <span>Tailscale (Anywhere)</span>
            </div>
            <button
              aria-checked={snapshot.tailscaleEnabled}
              aria-label="Toggle Tailscale sync"
              className={`relative h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors ${
                snapshot.tailscaleEnabled ? "bg-accent" : "bg-line"
              }`}
              onClick={() => {
                void bridge.syncSetTailscaleEnabled(!snapshot.tailscaleEnabled);
              }}
              role="switch"
              type="button"
            >
              <span
                className={`block size-4 rounded-full bg-white shadow-xs transition-transform ${
                  snapshot.tailscaleEnabled ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>
          <p className="text-ink-faint text-xs">
            {tailscaleDescription(snapshot)}
          </p>
          {tsAddress === null ? null : (
            <div className="border-line bg-surface text-ink flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-xs">
              <span className="truncate">{tsAddress}</span>
              <button
                className="border-line bg-surface-muted text-ink hover:text-accent text-2xs shrink-0 rounded px-2 py-0.5 font-sans font-medium"
                onClick={() => {
                  onCopyTsAddress(tsAddress);
                }}
                type="button"
              >
                {copiedKey === "ts-addr" ? "Copied" : "Copy"}
              </button>
            </div>
          )}
          <div className="flex gap-2">
            <input
              aria-label="Peer or relay URL"
              className="border-line bg-surface text-ink placeholder-ink-faint focus:border-accent min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none"
              onChange={(event) => {
                setCustomRelayInput(event.target.value);
                setCustomRelayError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  void submitAdd();
                }
              }}
              placeholder="Add peer or relay URL (wss://peer.ts.net:49872)"
              type="text"
              value={customRelayInput}
            />
            <button
              className="border-line bg-surface text-ink hover:border-accent hover:text-accent shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium"
              disabled={customRelayInput.trim() === ""}
              onClick={() => {
                void submitAdd();
              }}
              type="button"
            >
              Add
            </button>
          </div>
          {customRelayError === null ? null : (
            <p className="text-danger text-xs">{customRelayError}</p>
          )}
          {snapshot.customRelays.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {snapshot.customRelays.map((relay) => (
                <li
                  className="border-line bg-surface flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 font-mono text-xs"
                  key={relay.id}
                >
                  <span className="text-ink truncate">{relay.url}</span>
                  <button
                    className="text-ink-faint hover:text-danger text-2xs shrink-0 font-sans"
                    onClick={() => {
                      void bridge.syncRemoveCustomRelay(relay.id);
                    }}
                    type="button"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export const RecoverySection = ({
  copiedMnemonic,
  onCopyMnemonic,
}: {
  readonly copiedMnemonic: boolean;
  readonly onCopyMnemonic: (mnemonic: string) => void;
}) => {
  const evolu = useEvolu();
  const app = useEvoluApp();
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [phraseRevealed, setPhraseRevealed] = useState(false);
  const [restoreDraft, setRestoreDraft] = useState("");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreState, setRestoreState] = useState<
    "idle" | "restoring" | "done"
  >("idle");
  const [pendingMnemonic, setPendingMnemonic] = useState<Mnemonic | null>(null);

  const requestRestore = (): void => {
    setRestoreError(null);
    const parsed = Mnemonic.fromUnknown(restoreDraft.trim());
    if (!parsed.ok) {
      setRestoreError("That is not a valid recovery phrase.");
      return;
    }
    setPendingMnemonic(parsed.value);
  };

  const confirmRestore = async (): Promise<void> => {
    const mnemonic = pendingMnemonic;
    setPendingMnemonic(null);
    if (mnemonic === null) {
      return;
    }
    setRestoreError(null);
    setRestoreState("restoring");
    try {
      const secret = mnemonicToOwnerSecret(mnemonic);
      const added = await app.add(secret);
      if (added.ok) {
        setRestoreState("done");
        setRestoreDraft("");
      } else {
        setRestoreState("idle");
        setRestoreError("Restore failed. Check the phrase and try again.");
      }
    } catch {
      setRestoreState("idle");
      setRestoreError("Restore failed. Check the phrase and try again.");
    }
  };

  return (
    <div className="border-line flex flex-col gap-3 border-t pt-3">
      <button
        aria-expanded={recoveryOpen}
        className="text-ink-soft hover:text-ink flex w-full items-center justify-between text-left text-xs font-medium"
        onClick={() => {
          setRecoveryOpen((open) => !open);
        }}
        type="button"
      >
        <span>Recovery phrase &amp; manual backup (advanced)</span>
        <span className="inline-flex items-center gap-1 text-xs">
          <span>{recoveryOpen ? "Hide" : "Show"}</span>
          {recoveryOpen ? (
            <ChevronUp className="size-3.5" />
          ) : (
            <ChevronDown className="size-3.5" />
          )}
        </span>
      </button>

      {recoveryOpen ? (
        <div className="flex flex-col gap-3">
          <div className="border-line bg-surface-muted flex items-start justify-between gap-2 rounded-xl border px-3 py-2">
            <span
              className={`text-ink min-w-0 flex-1 font-mono text-xs leading-relaxed ${
                phraseRevealed
                  ? "break-words whitespace-normal select-all"
                  : "truncate"
              }`}
            >
              {phraseRevealed
                ? evolu.appOwner.mnemonic
                : "•••• •••• •••• •••• •••• •••• •••• ••••"}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                className="border-line bg-surface text-ink hover:text-accent rounded-lg border px-2.5 py-1 text-xs font-medium"
                onClick={() => {
                  setPhraseRevealed((prev) => !prev);
                }}
                type="button"
              >
                {phraseRevealed ? "Hide" : "Reveal"}
              </button>
              {phraseRevealed ? (
                <button
                  className="border-line bg-surface text-ink hover:text-accent rounded-lg border px-2.5 py-1 text-xs font-medium"
                  onClick={() => {
                    onCopyMnemonic(evolu.appOwner.mnemonic);
                  }}
                  type="button"
                >
                  {copiedMnemonic ? "Copied" : "Copy"}
                </button>
              ) : null}
            </div>
          </div>
          <p className="text-ink-faint text-xs">
            This phrase is the full backup of your library. With it, a new
            device restores everything, including what a backup file leaves out.
            Save it in a password manager.
          </p>
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <input
                aria-label="Recovery phrase"
                className="border-line bg-surface text-ink placeholder-ink-faint focus:border-accent min-w-0 flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                onChange={(event) => {
                  setRestoreDraft(event.target.value);
                  setRestoreError(null);
                }}
                placeholder="Restore from 12/15/18/21/24-word recovery phrase"
                type="text"
                value={restoreDraft}
              />
              <Button
                disabled={
                  restoreDraft.trim() === "" || restoreState === "restoring"
                }
                onClick={requestRestore}
                shape="pill"
                size="sm"
                variant="soft"
              >
                {restoreState === "restoring" ? "Restoring…" : "Restore"}
              </Button>
            </div>
            <ConfirmDialog
              confirmLabel="Switch library"
              description="Restoring a recovery phrase switches this device to that library. Make sure you have saved your current recovery phrase first if you want to return to it."
              onConfirm={() => {
                void confirmRestore();
              }}
              onOpenChange={(open) => {
                if (!open) {
                  setPendingMnemonic(null);
                }
              }}
              open={pendingMnemonic !== null}
              title="Switch to restored library?"
              variant="danger"
            />
            {restoreError === null ? null : (
              <p className="text-danger text-xs" role="alert">
                {restoreError}
              </p>
            )}
            {restoreState === "done" ? (
              <span className="text-fresh text-xs">Restored.</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};
