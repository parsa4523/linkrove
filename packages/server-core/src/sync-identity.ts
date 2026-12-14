// Persistent peer sync identity, TLS cert, paired peer allowlist, custom
// relays, and transport settings stored under <userData>/sync-state.json.
// Never persists Evolu mnemonics or owner secrets.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";

import { Effect, Schema } from "effect";

import { certFingerprintFromPem, generateSelfSignedCert } from "./x509.ts";

export interface PairedPeerRecord {
  readonly certFingerprint: string;
  readonly deviceName: string;
  readonly inboundToken: string;
  readonly lanAddress: string | null;
  readonly lastSyncedAt: string | null;
  readonly outboundToken: string;
  readonly pairedAt: string;
  readonly peerId: string;
  readonly tailscaleAddress: string | null;
}

export interface CustomRelayRecord {
  readonly addedAt: string;
  readonly id: string;
  readonly url: string;
}

export interface SyncSettingsRecord {
  readonly mdnsEnabled: boolean;
  readonly tailscaleEnabled: boolean;
}

export interface PersistedSyncState {
  readonly certPem: string;
  readonly customRelays: readonly CustomRelayRecord[];
  readonly keyPem: string;
  readonly pairedPeers: readonly PairedPeerRecord[];
  readonly peerId: string;
  readonly settings: SyncSettingsRecord;
}

const PairedPeerSchema = Schema.Struct({
  certFingerprint: Schema.String,
  deviceName: Schema.String,
  inboundToken: Schema.String,
  lanAddress: Schema.NullOr(Schema.String),
  lastSyncedAt: Schema.NullOr(Schema.String),
  outboundToken: Schema.String,
  pairedAt: Schema.String,
  peerId: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const CustomRelaySchema = Schema.Struct({
  addedAt: Schema.String,
  id: Schema.String,
  url: Schema.String,
});

const SyncSettingsSchema = Schema.Struct({
  mdnsEnabled: Schema.Boolean,
  tailscaleEnabled: Schema.Boolean,
});

const PersistedSyncStateSchema = Schema.Struct({
  certPem: Schema.String,
  customRelays: Schema.Array(CustomRelaySchema),
  keyPem: Schema.String,
  pairedPeers: Schema.Array(PairedPeerSchema),
  peerId: Schema.String,
  settings: SyncSettingsSchema,
});

const decodeSyncState = Schema.decodeUnknownSync(PersistedSyncStateSchema);

export interface LoadedSyncIdentity {
  readonly fingerprint: string;
  readonly state: PersistedSyncState;
}

const createFreshSyncState = (): PersistedSyncState => {
  const peerId = randomUUID();
  const tls = generateSelfSignedCert(`bookmark-${peerId.slice(0, 8)}`);
  return {
    certPem: tls.certPem,
    customRelays: [],
    keyPem: tls.keyPem,
    pairedPeers: [],
    peerId,
    settings: {
      mdnsEnabled: true,
      tailscaleEnabled: true,
    },
  };
};

/** Atomically write sync-state.json with 0o600 permissions. */
export const writeSyncState = (
  filePath: string,
  state: PersistedSyncState
): void => {
  const tmpPath = `${filePath}.tmp-${randomUUID()}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: "utf-8",
      mode: 0o600,
    });
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure.
    }
    throw error;
  }
};

export type SyncIdentityWarningHandler = (
  message: string,
  details: Record<string, unknown>
) => void;

const defaultWarn: SyncIdentityWarningHandler = (message) => {
  try {
    Effect.runSync(Effect.logWarning(message));
  } catch {
    // Logging must never crash identity recovery.
  }
};

/** Load or initialize persistent sync state (peerId, TLS identity, peers, settings). */
export const loadOrCreateSyncIdentity = (
  filePath: string,
  onWarn: SyncIdentityWarningHandler = defaultWarn
): LoadedSyncIdentity => {
  if (existsSync(filePath)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, "utf-8"));
      const state = decodeSyncState(parsed);
      const fingerprint = certFingerprintFromPem(state.certPem);
      return { fingerprint, state };
    } catch (error) {
      const backupPath = `${filePath}.corrupt-${String(Date.now())}`;
      let backedUp = false;
      try {
        renameSync(filePath, backupPath);
        backedUp = true;
      } catch {
        // Keep moving so fresh identity can still be written.
      }
      onWarn("corrupt sync-state.json detected; regenerating sync identity", {
        backupPath: backedUp ? backupPath : null,
        error: error instanceof Error ? error.message : String(error),
        filePath,
      });
    }
  }
  const fresh = createFreshSyncState();
  writeSyncState(filePath, fresh);
  return {
    fingerprint: certFingerprintFromPem(fresh.certPem),
    state: fresh,
  };
};
