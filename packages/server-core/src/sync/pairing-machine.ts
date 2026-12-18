// Pairing state machine: active QR/link/code session, capped & deduped
// incoming interactive pairing requests, atomic /pair/redeem, sequential
// multi-endpoint link redemption, and Effect-fiber-tracked interactive polling.
import type http from "node:http";

import { RELAY_PORT } from "@linkrove/extension-protocol";
import { Duration, Effect, Fiber, Schema } from "effect";
import type { Scope } from "effect";

import type { DiscoveredLanPeer } from "../mdns.ts";
import {
  PAIRING_MAX_CODE_ATTEMPTS,
  PAIRING_TTL_MS,
  computePairingProof,
  decryptPairingPayload,
  derivePairingKeys,
  encodePairingLink,
  encryptPairingPayload,
  formatPairingCode,
  generateEphemeralX25519,
  generatePairingDigits,
  generateSecretToken,
  tokensEqual,
  verifyPairingProof,
} from "../pairing.ts";
import type { EphemeralKeyPair, PairingLinkPayload } from "../pairing.ts";
import type { PairedPeerRecord } from "../sync-identity.ts";
import type { TailscaleInfo } from "../tailscale.ts";
import { isValidFingerprint, normalizeFingerprint } from "../x509.ts";
import {
  formatHostPort,
  parseHostPort,
  tlsJsonRequest,
} from "./peer-tls-client.ts";

export const HTTP_OK = 200;
export const HTTP_BAD_REQUEST = 400;
export const HTTP_UNAUTHORIZED = 401;
export const HTTP_FORBIDDEN = 403;
export const HTTP_NOT_FOUND = 404;
export const HTTP_TOO_MANY_REQUESTS = 429;
export const MAX_JSON_BODY_BYTES = 64 * 1024;
export const INCOMING_REQUEST_TTL_MS = 2 * 60 * 1000;
export const MAX_INCOMING_REQUESTS = 32;
const INTERACTIVE_POLL_INTERVAL_MS = 900;

export interface ActivePairingSessionView {
  readonly code: string;
  readonly expiresAt: string;
  readonly pairingLink: string;
}

export interface IncomingPairingRequestView {
  readonly deviceName: string;
  readonly expiresAt: string;
  readonly peerId: string;
  readonly remoteAddress: string;
  readonly requestId: string;
  readonly sasCode: string;
}

export interface PairingCompletedEvent {
  readonly deviceName: string;
  readonly ownerId: string;
  readonly ownerMnemonic: string;
  readonly peerId: string;
}

export interface OutboundPairingState {
  deviceName: string;
  error: string | null;
  pairingStatus: "waitingApproval" | "failed";
  readonly peerId: string;
  sasCode: string | null;
}

export interface PairedResult {
  readonly deviceName: string;
  readonly kind: "paired";
  readonly ownerId: string;
  readonly ownerMnemonic: string;
  readonly peerId: string;
}

export interface InitiateNearbyPairingResult {
  readonly deviceName: string;
  readonly peerId: string;
  readonly requestId: string;
  readonly sasCode: string;
}

interface ActivePairingSession {
  readonly code: string;
  readonly digits: string;
  readonly expiresAtMs: number;
  failedAttempts: number;
  readonly ownerId: string;
  readonly ownerMnemonic: string;
  readonly pairingLink: string;
  readonly responderKeys: EphemeralKeyPair;
  readonly sessionId: string;
  readonly sessionToken: string;
}

interface IncomingPairingRequest {
  readonly deviceName: string;
  encryptedPayload: string | null;
  readonly expiresAtMs: number;
  readonly initiatorCertFingerprint: string;
  readonly initiatorLanAddress: string | null;
  readonly initiatorTailscaleAddress: string | null;
  readonly peerId: string;
  readonly pollSecret: string;
  readonly remoteAddress: string;
  readonly requestId: string;
  readonly sasCode: string;
  status: "pending" | "approved" | "declined";
  readonly tunnelKey: Buffer;
}

// --- Schemas for HTTP JSON payloads ---

const PairProbeResponseSchema = Schema.Struct({
  deviceName: Schema.String,
  hasActiveSession: Schema.Boolean,
  peerId: Schema.String,
  responderPubB64: Schema.NullOr(Schema.String),
  sessionId: Schema.NullOr(Schema.String),
});

const PairInitRequestSchema = Schema.Struct({
  certFingerprint: Schema.String,
  deviceName: Schema.String,
  initiatorPubB64: Schema.String,
  lanAddress: Schema.NullOr(Schema.String),
  peerId: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const PairInitResponseSchema = Schema.Struct({
  pollSecret: Schema.String,
  requestId: Schema.String,
  responderCertFingerprint: Schema.String,
  responderDeviceName: Schema.String,
  responderPeerId: Schema.String,
  responderPubB64: Schema.String,
  sasCode: Schema.String,
});

const PairStatusResponseSchema = Schema.Struct({
  encryptedPayload: Schema.NullOr(Schema.String),
  status: Schema.Literals(["pending", "approved", "declined", "expired"]),
});

const PairCompleteRequestSchema = Schema.Struct({
  encryptedAck: Schema.String,
});

const PairRedeemRequestSchema = Schema.Struct({
  initiatorCertFingerprint: Schema.String,
  initiatorDeviceName: Schema.String,
  initiatorLanAddress: Schema.NullOr(Schema.String),
  initiatorPeerId: Schema.String,
  initiatorPubB64: Schema.String,
  initiatorTailscaleAddress: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["token", "code"]),
  outboundTokenForResponder: Schema.String,
  proof: Schema.String,
  sessionId: Schema.String,
});

const PairRedeemResponseSchema = Schema.Struct({
  encryptedPayload: Schema.String,
  responderCertFingerprint: Schema.String,
  responderDeviceName: Schema.String,
  responderPeerId: Schema.String,
});

const DecryptedSharePayloadSchema = Schema.Struct({
  deviceName: Schema.String,
  inboundTokenForInitiator: Schema.String,
  lanAddress: Schema.NullOr(Schema.String),
  ownerId: Schema.String,
  ownerMnemonic: Schema.String,
  peerId: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const DecryptedAckPayloadSchema = Schema.Struct({
  lanAddress: Schema.NullOr(Schema.String),
  outboundTokenForResponder: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const decodePairProbe = Schema.decodeUnknownSync(PairProbeResponseSchema);
const decodePairInitReq = Schema.decodeUnknownSync(PairInitRequestSchema);
const decodePairInitRes = Schema.decodeUnknownSync(PairInitResponseSchema);
const decodePairStatusRes = Schema.decodeUnknownSync(PairStatusResponseSchema);
const decodePairCompleteReq = Schema.decodeUnknownSync(
  PairCompleteRequestSchema
);
const decodePairRedeemReq = Schema.decodeUnknownSync(PairRedeemRequestSchema);
const decodePairRedeemRes = Schema.decodeUnknownSync(PairRedeemResponseSchema);
const decodeDecryptedShare = Schema.decodeUnknownSync(
  DecryptedSharePayloadSchema
);
const decodeDecryptedAck = Schema.decodeUnknownSync(DecryptedAckPayloadSchema);

// --- Shared HTTP JSON utilities ---

export const sendJson = (
  res: http.ServerResponse,
  statusCode: number,
  body: unknown
): void => {
  if (res.headersSent || res.writableEnded) {
    return;
  }
  res.writeHead(statusCode, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

export const readJsonBody = async (
  req: http.IncomingMessage
): Promise<unknown> => {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as ArrayBuffer);
    total += buf.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      req.destroy();
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf-8");
  return text === "" ? {} : JSON.parse(text);
};

export const extractHeaderString = (
  req: http.IncomingMessage,
  name: string
): string | null => {
  const value = req.headers[name.toLowerCase()];
  return typeof value === "string" && value !== "" ? value : null;
};

export interface PairingMachineDeps {
  readonly deviceName: string;
  readonly emitSnapshot: () => void;
  readonly getActualGatewayPort: () => number;
  readonly getNearbyPeers: () => readonly DiscoveredLanPeer[];
  readonly getOwnLanEndpoint: () => string | null;
  readonly getOwnPeerId: () => string;
  readonly getOwnTailscaleEndpoint: () => string | null;
  readonly getPairedPeers: () => readonly PairedPeerRecord[];
  readonly getTailscaleInfo: () => TailscaleInfo;
  readonly isTailscaleEnabled: () => boolean;
  readonly onPairingCompleted: (event: PairingCompletedEvent) => void;
  readonly ownFingerprint: string;
  readonly scope: Scope.Scope;
  readonly upsertPairedPeer: (record: PairedPeerRecord) => void;
}

export interface PairingMachine {
  readonly approveIncomingRequest: (
    requestId: string,
    ownerMnemonic: string,
    ownerId: string
  ) => boolean;
  readonly cancelPairingSession: () => void;
  readonly declineIncomingRequest: (requestId: string) => void;
  readonly getActiveSessionView: () => ActivePairingSessionView | null;
  readonly getIncomingRequestViews: () => readonly IncomingPairingRequestView[];
  readonly getOutboundState: (
    peerId: string
  ) => OutboundPairingState | undefined;
  readonly handlePairComplete: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    requestId: string
  ) => Promise<void>;
  readonly handlePairInit: (
    req: http.IncomingMessage,
    res: http.ServerResponse
  ) => Promise<void>;
  readonly handlePairProbe: (res: http.ServerResponse) => void;
  readonly handlePairRedeem: (
    req: http.IncomingMessage,
    res: http.ServerResponse
  ) => Promise<void>;
  readonly handlePairStatus: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    requestId: string
  ) => void;
  readonly initiateInteractivePairing: (args: {
    readonly host: string;
    readonly peerIdHint?: string;
    readonly port: number;
  }) => Effect.Effect<InitiateNearbyPairingResult, Error>;
  readonly pruneExpired: () => void;
  readonly redeemFromCode: (digits: string) => Promise<PairedResult>;
  readonly redeemFromLink: (
    payload: PairingLinkPayload
  ) => Promise<PairedResult>;
  readonly startPairingSession: (
    ownerMnemonic: string,
    ownerId: string
  ) => ActivePairingSessionView;
  readonly stopPolling: () => Effect.Effect<void>;
}

export const createPairingMachine = (
  deps: PairingMachineDeps
): PairingMachine => {
  let activeSession: ActivePairingSession | null = null;
  const incomingRequests = new Map<string, IncomingPairingRequest>();
  const outboundPairing = new Map<string, OutboundPairingState>();
  const pollFibers = new Map<string, Fiber.Fiber<void, never>>();

  const pruneExpired = (): void => {
    const now = Date.now();
    if (activeSession !== null && now >= activeSession.expiresAtMs) {
      activeSession = null;
    }
    for (const [id, req] of incomingRequests.entries()) {
      if (now >= req.expiresAtMs) {
        incomingRequests.delete(id);
      }
    }
  };

  const handlePairProbe = (res: http.ServerResponse): void => {
    pruneExpired();
    sendJson(res, HTTP_OK, {
      deviceName: deps.deviceName,
      hasActiveSession: activeSession !== null,
      peerId: deps.getOwnPeerId(),
      responderPubB64:
        activeSession === null
          ? null
          : activeSession.responderKeys.publicKeyB64,
      sessionId: activeSession === null ? null : activeSession.sessionId,
    });
  };

  const handlePairInit = async (
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> => {
    try {
      const body = decodePairInitReq(await readJsonBody(req));
      pruneExpired();
      if (body.peerId === deps.getOwnPeerId()) {
        sendJson(res, HTTP_BAD_REQUEST, { error: "Cannot pair with self" });
        return;
      }
      const initiatorFp = normalizeFingerprint(body.certFingerprint);
      if (!isValidFingerprint(initiatorFp)) {
        sendJson(res, HTTP_BAD_REQUEST, {
          error: "Invalid initiator certificate fingerprint",
        });
        return;
      }

      // Dedupe per peerId: replace any previous pending request from the same peer.
      for (const [existingId, existingReq] of incomingRequests.entries()) {
        if (existingReq.peerId === body.peerId) {
          incomingRequests.delete(existingId);
        }
      }
      if (incomingRequests.size >= MAX_INCOMING_REQUESTS) {
        sendJson(res, HTTP_TOO_MANY_REQUESTS, {
          error: "Too many pending pairing requests",
        });
        return;
      }

      const responderKeys = generateEphemeralX25519();
      const transcript = {
        initiatorCertFingerprint: initiatorFp,
        initiatorPeerId: body.peerId,
        initiatorPubB64: body.initiatorPubB64,
        responderCertFingerprint: deps.ownFingerprint,
        responderPeerId: deps.getOwnPeerId(),
        responderPubB64: responderKeys.publicKeyB64,
      };
      const derived = derivePairingKeys({
        peerPublicKeyB64: body.initiatorPubB64,
        privateKey: responderKeys.privateKey,
        transcript,
      });
      const requestId = generateSecretToken(16);
      const pollSecret = generateSecretToken(24);
      const remoteAddress = req.socket.remoteAddress ?? "unknown";

      incomingRequests.set(requestId, {
        deviceName: body.deviceName,
        encryptedPayload: null,
        expiresAtMs: Date.now() + INCOMING_REQUEST_TTL_MS,
        initiatorCertFingerprint: initiatorFp,
        initiatorLanAddress: body.lanAddress,
        initiatorTailscaleAddress: body.tailscaleAddress,
        peerId: body.peerId,
        pollSecret,
        remoteAddress,
        requestId,
        sasCode: derived.sasCode,
        status: "pending",
        tunnelKey: derived.tunnelKey,
      });
      deps.emitSnapshot();

      sendJson(res, HTTP_OK, {
        pollSecret,
        requestId,
        responderCertFingerprint: deps.ownFingerprint,
        responderDeviceName: deps.deviceName,
        responderPeerId: deps.getOwnPeerId(),
        responderPubB64: responderKeys.publicKeyB64,
        sasCode: derived.sasCode,
      });
    } catch {
      sendJson(res, HTTP_BAD_REQUEST, { error: "Malformed pair init" });
    }
  };

  const handlePairStatus = (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    requestId: string
  ): void => {
    pruneExpired();
    const pending = incomingRequests.get(requestId);
    if (pending === undefined) {
      sendJson(res, HTTP_OK, {
        encryptedPayload: null,
        status: "expired",
      });
      return;
    }
    const pollSecret = extractHeaderString(req, "x-pair-poll-secret");
    if (pollSecret === null || !tokensEqual(pending.pollSecret, pollSecret)) {
      sendJson(res, HTTP_UNAUTHORIZED, { error: "Unauthorized" });
      return;
    }
    sendJson(res, HTTP_OK, {
      encryptedPayload: pending.encryptedPayload,
      status: pending.status,
    });
  };

  const handlePairComplete = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    requestId: string
  ): Promise<void> => {
    try {
      const rawBody = await readJsonBody(req);
      pruneExpired();
      const pending = incomingRequests.get(requestId);
      if (pending === undefined || pending.status !== "approved") {
        sendJson(res, HTTP_NOT_FOUND, {
          error: "Pairing session not approved",
        });
        return;
      }
      const pollSecret = extractHeaderString(req, "x-pair-poll-secret");
      if (pollSecret === null || !tokensEqual(pending.pollSecret, pollSecret)) {
        sendJson(res, HTTP_UNAUTHORIZED, { error: "Unauthorized" });
        return;
      }
      const body = decodePairCompleteReq(rawBody);
      const ack = decryptPairingPayload(
        pending.tunnelKey,
        body.encryptedAck,
        decodeDecryptedAck
      );
      const existing = deps
        .getPairedPeers()
        .find((p) => p.peerId === pending.peerId);
      if (existing === undefined) {
        sendJson(res, HTTP_NOT_FOUND, {
          error: "Missing peer reservation",
        });
        return;
      }
      incomingRequests.delete(requestId);
      deps.upsertPairedPeer({
        ...existing,
        lanAddress: ack.lanAddress ?? existing.lanAddress,
        outboundToken: ack.outboundTokenForResponder,
        tailscaleAddress: ack.tailscaleAddress ?? existing.tailscaleAddress,
      });
      sendJson(res, HTTP_OK, { ok: true });
    } catch {
      sendJson(res, HTTP_BAD_REQUEST, {
        error: "Invalid pairing completion",
      });
    }
  };

  const handlePairRedeem = async (
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> => {
    // Read and decode body BEFORE inspecting/mutating `activeSession` so the
    // check-and-consume section below runs atomically in a single turn with no
    // `await`s — preventing concurrent brute-force or double-redeem races.
    let body: typeof PairRedeemRequestSchema.Type;
    try {
      body = decodePairRedeemReq(await readJsonBody(req));
    } catch {
      sendJson(res, HTTP_BAD_REQUEST, {
        error: "Malformed redeem request",
      });
      return;
    }

    pruneExpired();
    const currentSession = activeSession;
    if (currentSession === null) {
      sendJson(res, HTTP_NOT_FOUND, { error: "No active pairing session" });
      return;
    }
    if (currentSession.failedAttempts >= PAIRING_MAX_CODE_ATTEMPTS) {
      activeSession = null;
      deps.emitSnapshot();
      sendJson(res, HTTP_TOO_MANY_REQUESTS, {
        error: "Too many failed pairing attempts",
      });
      return;
    }
    if (body.sessionId !== currentSession.sessionId) {
      sendJson(res, HTTP_NOT_FOUND, { error: "Session ID mismatch" });
      return;
    }

    const initiatorFp = normalizeFingerprint(body.initiatorCertFingerprint);
    if (!isValidFingerprint(initiatorFp)) {
      sendJson(res, HTTP_BAD_REQUEST, {
        error: "Invalid initiator certificate fingerprint",
      });
      return;
    }

    try {
      const transcript = {
        initiatorCertFingerprint: initiatorFp,
        initiatorPeerId: body.initiatorPeerId,
        initiatorPubB64: body.initiatorPubB64,
        responderCertFingerprint: deps.ownFingerprint,
        responderPeerId: deps.getOwnPeerId(),
        responderPubB64: currentSession.responderKeys.publicKeyB64,
      };
      const expectedSecret =
        body.kind === "token"
          ? currentSession.sessionToken
          : currentSession.digits;
      const derived = derivePairingKeys({
        peerPublicKeyB64: body.initiatorPubB64,
        privateKey: currentSession.responderKeys.privateKey,
        psk: expectedSecret,
        transcript,
      });
      const valid = verifyPairingProof({
        expectedSecret,
        presentedProof: body.proof,
        sharedSecret: derived.sharedSecret,
        transcript,
      });
      if (!valid) {
        currentSession.failedAttempts += 1;
        if (currentSession.failedAttempts >= PAIRING_MAX_CODE_ATTEMPTS) {
          activeSession = null;
          deps.emitSnapshot();
        }
        sendJson(res, HTTP_UNAUTHORIZED, {
          error: "Invalid pairing code or token",
        });
        return;
      }

      // Consume the one-time session immediately before persisting/responding.
      activeSession = null;

      const inboundTokenForInitiator = generateSecretToken(32);
      deps.upsertPairedPeer({
        certFingerprint: initiatorFp,
        deviceName: body.initiatorDeviceName,
        inboundToken: inboundTokenForInitiator,
        lanAddress: body.initiatorLanAddress,
        lastSyncedAt: null,
        outboundToken: body.outboundTokenForResponder,
        pairedAt: new Date().toISOString(),
        peerId: body.initiatorPeerId,
        tailscaleAddress: body.initiatorTailscaleAddress,
      });

      const encryptedPayload = encryptPairingPayload(derived.tunnelKey, {
        deviceName: deps.deviceName,
        inboundTokenForInitiator,
        lanAddress: deps.getOwnLanEndpoint(),
        ownerId: currentSession.ownerId,
        ownerMnemonic: currentSession.ownerMnemonic,
        peerId: deps.getOwnPeerId(),
        tailscaleAddress: deps.getOwnTailscaleEndpoint(),
      });

      sendJson(res, HTTP_OK, {
        encryptedPayload,
        responderCertFingerprint: deps.ownFingerprint,
        responderDeviceName: deps.deviceName,
        responderPeerId: deps.getOwnPeerId(),
      });
    } catch {
      sendJson(res, HTTP_BAD_REQUEST, {
        error: "Malformed redeem request",
      });
    }
  };

  const redeemAgainstEndpoint = async (redeemArgs: {
    readonly expectedFingerprint?: string;
    readonly host: string;
    readonly kind: "token" | "code";
    readonly port: number;
    readonly responderPeerId?: string;
    readonly responderPubB64?: string;
    readonly secret: string;
    readonly sessionId: string;
  }): Promise<PairedResult> => {
    let targetSessionId = redeemArgs.sessionId;
    let { responderPeerId, responderPubB64 } = redeemArgs;
    let peerCertFingerprint = redeemArgs.expectedFingerprint;

    if (
      responderPubB64 === undefined ||
      responderPeerId === undefined ||
      targetSessionId === "" ||
      peerCertFingerprint === undefined
    ) {
      const probe = await tlsJsonRequest({
        expectedFingerprint: redeemArgs.expectedFingerprint,
        host: redeemArgs.host,
        method: "GET",
        path: "/pair/probe",
        port: redeemArgs.port,
      });
      ({ peerCertFingerprint } = probe);
      const parsedProbe = decodePairProbe(probe.body);
      if (
        !parsedProbe.hasActiveSession ||
        parsedProbe.sessionId === null ||
        parsedProbe.responderPubB64 === null
      ) {
        throw new Error("Peer has no active pairing session");
      }
      if (targetSessionId !== "" && parsedProbe.sessionId !== targetSessionId) {
        throw new Error("Pairing session expired");
      }
      targetSessionId = parsedProbe.sessionId;
      ({ responderPubB64 } = parsedProbe);
      responderPeerId = parsedProbe.peerId;
    }

    if (
      responderPubB64 === undefined ||
      responderPeerId === undefined ||
      peerCertFingerprint === undefined ||
      !isValidFingerprint(peerCertFingerprint)
    ) {
      throw new Error(
        "Missing peer TLS certificate fingerprint or handshake key"
      );
    }

    const initiatorKeys = generateEphemeralX25519();
    const transcript = {
      initiatorCertFingerprint: deps.ownFingerprint,
      initiatorPeerId: deps.getOwnPeerId(),
      initiatorPubB64: initiatorKeys.publicKeyB64,
      responderCertFingerprint: peerCertFingerprint,
      responderPeerId,
      responderPubB64,
    };
    const derived = derivePairingKeys({
      peerPublicKeyB64: responderPubB64,
      privateKey: initiatorKeys.privateKey,
      psk: redeemArgs.secret,
      transcript,
    });
    const proof = computePairingProof({
      secret: redeemArgs.secret,
      sharedSecret: derived.sharedSecret,
      transcript,
    });
    const outboundTokenForResponder = generateSecretToken(32);

    const redeemRes = await tlsJsonRequest({
      body: {
        initiatorCertFingerprint: deps.ownFingerprint,
        initiatorDeviceName: deps.deviceName,
        initiatorLanAddress: deps.getOwnLanEndpoint(),
        initiatorPeerId: deps.getOwnPeerId(),
        initiatorPubB64: initiatorKeys.publicKeyB64,
        initiatorTailscaleAddress: deps.getOwnTailscaleEndpoint(),
        kind: redeemArgs.kind,
        outboundTokenForResponder,
        proof,
        sessionId: targetSessionId,
      },
      expectedFingerprint: peerCertFingerprint,
      host: redeemArgs.host,
      method: "POST",
      path: "/pair/redeem",
      port: redeemArgs.port,
    });

    if (redeemRes.statusCode !== HTTP_OK) {
      throw new Error(
        redeemRes.statusCode === HTTP_UNAUTHORIZED
          ? "Invalid pairing code"
          : `Pairing failed (${String(redeemRes.statusCode)})`
      );
    }

    const redeemed = decodePairRedeemRes(redeemRes.body);
    const share = decryptPairingPayload(
      derived.tunnelKey,
      redeemed.encryptedPayload,
      decodeDecryptedShare
    );

    deps.upsertPairedPeer({
      certFingerprint: normalizeFingerprint(redeemed.responderCertFingerprint),
      deviceName: share.deviceName,
      inboundToken: outboundTokenForResponder,
      lanAddress:
        share.lanAddress ?? formatHostPort(redeemArgs.host, redeemArgs.port),
      lastSyncedAt: null,
      outboundToken: share.inboundTokenForInitiator,
      pairedAt: new Date().toISOString(),
      peerId: share.peerId,
      tailscaleAddress: share.tailscaleAddress,
    });

    return {
      deviceName: share.deviceName,
      kind: "paired",
      ownerId: share.ownerId,
      ownerMnemonic: share.ownerMnemonic,
      peerId: share.peerId,
    };
  };

  // Try endpoints sequentially so two reachable endpoints never race to
  // double-redeem a one-time session and corrupt tokens.
  const redeemFromLink = async (
    payload: PairingLinkPayload
  ): Promise<PairedResult> => {
    let lastError: Error = new Error("Peer unreachable");
    for (const ep of payload.endpoints) {
      try {
        const { host, port } = parseHostPort(ep);
        // oxlint-disable-next-line no-await-in-loop -- sequential failover prevents double-redemption
        return await redeemAgainstEndpoint({
          expectedFingerprint: payload.certFingerprint,
          host,
          kind: "token",
          port,
          secret: payload.token,
          sessionId: payload.sessionId,
        });
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }
    throw lastError;
  };

  const redeemFromCode = async (digits: string): Promise<PairedResult> => {
    const candidates: { readonly host: string; readonly port: number }[] = [];
    for (const lanPeer of deps.getNearbyPeers()) {
      candidates.push({ host: lanPeer.host, port: lanPeer.port });
    }
    if (deps.isTailscaleEnabled()) {
      for (const tsPeer of deps.getTailscaleInfo().peers) {
        if (tsPeer.online) {
          candidates.push({
            host: tsPeer.tailscaleIp ?? tsPeer.dnsName,
            port: RELAY_PORT,
          });
        }
      }
    }
    if (candidates.length === 0) {
      throw new Error(
        "No nearby devices found on Wi-Fi or Tailscale. Try pasting the full pairing link instead."
      );
    }
    let sawActiveSession = false;
    for (const candidate of candidates) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- probe candidates sequentially
        const probe = await tlsJsonRequest({
          host: candidate.host,
          method: "GET",
          path: "/pair/probe",
          port: candidate.port,
        });
        const parsed = decodePairProbe(probe.body);
        if (
          !parsed.hasActiveSession ||
          parsed.sessionId === null ||
          parsed.responderPubB64 === null
        ) {
          continue;
        }
        sawActiveSession = true;
        // oxlint-disable-next-line no-await-in-loop -- redeem against active session
        return await redeemAgainstEndpoint({
          expectedFingerprint: probe.peerCertFingerprint,
          host: candidate.host,
          kind: "code",
          port: candidate.port,
          responderPeerId: parsed.peerId,
          responderPubB64: parsed.responderPubB64,
          secret: digits,
          sessionId: parsed.sessionId,
        });
      } catch {
        // Try next candidate.
      }
    }
    throw new Error(
      sawActiveSession
        ? "Pairing code did not match any nearby device."
        : "No nearby device has an open pairing code right now."
    );
  };

  const initiateInteractivePairing = Effect.fn(
    "PairingMachine.initiateInteractivePairing"
  )(function* initiateInteractivePairing(pairArgs: {
    readonly host: string;
    readonly peerIdHint?: string;
    readonly port: number;
  }) {
    const initiatorKeys = generateEphemeralX25519();
    const initRes = yield* Effect.tryPromise({
      catch: (error) =>
        error instanceof Error ? error : new Error(String(error)),
      try: () =>
        tlsJsonRequest({
          body: {
            certFingerprint: deps.ownFingerprint,
            deviceName: deps.deviceName,
            initiatorPubB64: initiatorKeys.publicKeyB64,
            lanAddress: deps.getOwnLanEndpoint(),
            peerId: deps.getOwnPeerId(),
            tailscaleAddress: deps.getOwnTailscaleEndpoint(),
          },
          host: pairArgs.host,
          method: "POST",
          path: "/pair/init",
          port: pairArgs.port,
        }),
    });
    if (initRes.statusCode !== HTTP_OK) {
      return yield* Effect.fail(
        new Error(
          `Peer refused pairing request (${String(initRes.statusCode)})`
        )
      );
    }
    const parsed = yield* Effect.try({
      catch: (error) =>
        error instanceof Error ? error : new Error(String(error)),
      try: () => decodePairInitRes(initRes.body),
    });
    const transcript = {
      initiatorCertFingerprint: deps.ownFingerprint,
      initiatorPeerId: deps.getOwnPeerId(),
      initiatorPubB64: initiatorKeys.publicKeyB64,
      responderCertFingerprint: initRes.peerCertFingerprint,
      responderPeerId: parsed.responderPeerId,
      responderPubB64: parsed.responderPubB64,
    };
    const derived = yield* Effect.try({
      catch: (error) =>
        error instanceof Error ? error : new Error(String(error)),
      try: () =>
        derivePairingKeys({
          peerPublicKeyB64: parsed.responderPubB64,
          privateKey: initiatorKeys.privateKey,
          transcript,
        }),
    });
    if (derived.sasCode !== parsed.sasCode) {
      return yield* Effect.fail(new Error("SAS verification mismatch"));
    }

    const trackedPeerId = pairArgs.peerIdHint ?? parsed.responderPeerId;
    const existingFiber = pollFibers.get(trackedPeerId);
    if (existingFiber !== undefined) {
      pollFibers.delete(trackedPeerId);
      yield* Fiber.interrupt(existingFiber);
    }

    outboundPairing.set(trackedPeerId, {
      deviceName: parsed.responderDeviceName,
      error: null,
      pairingStatus: "waitingApproval",
      peerId: trackedPeerId,
      sasCode: derived.sasCode,
    });
    deps.emitSnapshot();

    const pollProgram = Effect.gen(function* pollInteractivePairing() {
      const deadline = Date.now() + INCOMING_REQUEST_TTL_MS;
      while (Date.now() < deadline) {
        yield* Effect.sleep(Duration.millis(INTERACTIVE_POLL_INTERVAL_MS));
        const outcome = yield* Effect.tryPromise({
          catch: (error) =>
            error instanceof Error ? error : new Error(String(error)),
          try: async () => {
            const statusRes = await tlsJsonRequest({
              expectedFingerprint: initRes.peerCertFingerprint,
              headers: { "x-pair-poll-secret": parsed.pollSecret },
              host: pairArgs.host,
              method: "GET",
              path: `/pair/status/${parsed.requestId}`,
              port: pairArgs.port,
            });
            const statusBody = decodePairStatusRes(statusRes.body);
            if (statusBody.status === "pending") {
              return { kind: "continue" as const };
            }
            if (
              statusBody.status === "approved" &&
              statusBody.encryptedPayload !== null
            ) {
              const share = decryptPairingPayload(
                derived.tunnelKey,
                statusBody.encryptedPayload,
                decodeDecryptedShare
              );
              const outboundTokenForResponder = generateSecretToken(32);
              const encryptedAck = encryptPairingPayload(derived.tunnelKey, {
                lanAddress: deps.getOwnLanEndpoint(),
                outboundTokenForResponder,
                tailscaleAddress: deps.getOwnTailscaleEndpoint(),
              });
              const completeRes = await tlsJsonRequest({
                body: { encryptedAck },
                expectedFingerprint: initRes.peerCertFingerprint,
                headers: { "x-pair-poll-secret": parsed.pollSecret },
                host: pairArgs.host,
                method: "POST",
                path: `/pair/complete/${parsed.requestId}`,
                port: pairArgs.port,
              });
              if (
                completeRes.statusCode < 200 ||
                completeRes.statusCode >= 300
              ) {
                return {
                  error: `Pairing completion failed (${String(completeRes.statusCode)})`,
                  kind: "failed" as const,
                };
              }
              return {
                kind: "approved" as const,
                outboundTokenForResponder,
                share,
              };
            }
            return {
              error:
                statusBody.status === "declined"
                  ? "Pairing declined on remote device."
                  : "Pairing request expired.",
              kind: "failed" as const,
            };
          },
        }).pipe(
          Effect.catch(() => Effect.succeed({ kind: "continue" as const }))
        );

        if (outcome.kind === "continue") {
          continue;
        }
        if (outcome.kind === "approved") {
          outboundPairing.delete(trackedPeerId);
          deps.upsertPairedPeer({
            certFingerprint: initRes.peerCertFingerprint,
            deviceName: outcome.share.deviceName,
            inboundToken: outcome.outboundTokenForResponder,
            lanAddress:
              outcome.share.lanAddress ??
              formatHostPort(pairArgs.host, pairArgs.port),
            lastSyncedAt: null,
            outboundToken: outcome.share.inboundTokenForInitiator,
            pairedAt: new Date().toISOString(),
            peerId: outcome.share.peerId,
            tailscaleAddress: outcome.share.tailscaleAddress,
          });
          deps.onPairingCompleted({
            deviceName: outcome.share.deviceName,
            ownerId: outcome.share.ownerId,
            ownerMnemonic: outcome.share.ownerMnemonic,
            peerId: outcome.share.peerId,
          });
          return;
        }
        outboundPairing.set(trackedPeerId, {
          deviceName: parsed.responderDeviceName,
          error: outcome.error,
          pairingStatus: "failed",
          peerId: trackedPeerId,
          sasCode: null,
        });
        deps.emitSnapshot();
        return;
      }
      outboundPairing.delete(trackedPeerId);
      deps.emitSnapshot();
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          pollFibers.delete(trackedPeerId);
        })
      )
    );

    const fiber = yield* Effect.forkIn(pollProgram, deps.scope);
    pollFibers.set(trackedPeerId, fiber);

    return {
      deviceName: parsed.responderDeviceName,
      peerId: parsed.responderPeerId,
      requestId: parsed.requestId,
      sasCode: derived.sasCode,
    };
  });

  return {
    approveIncomingRequest: (requestId, ownerMnemonic, ownerId) => {
      pruneExpired();
      const pending = incomingRequests.get(requestId);
      if (pending === undefined || pending.status !== "pending") {
        return false;
      }
      const inboundTokenForInitiator = generateSecretToken(32);
      const encryptedPayload = encryptPairingPayload(pending.tunnelKey, {
        deviceName: deps.deviceName,
        inboundTokenForInitiator,
        lanAddress: deps.getOwnLanEndpoint(),
        ownerId,
        ownerMnemonic,
        peerId: deps.getOwnPeerId(),
        tailscaleAddress: deps.getOwnTailscaleEndpoint(),
      });
      pending.encryptedPayload = encryptedPayload;
      pending.status = "approved";

      // Reserve peer record immediately; outboundToken updates on /pair/complete.
      deps.upsertPairedPeer({
        certFingerprint: pending.initiatorCertFingerprint,
        deviceName: pending.deviceName,
        inboundToken: inboundTokenForInitiator,
        lanAddress: pending.initiatorLanAddress,
        lastSyncedAt: null,
        outboundToken: generateSecretToken(32),
        pairedAt: new Date().toISOString(),
        peerId: pending.peerId,
        tailscaleAddress: pending.initiatorTailscaleAddress,
      });
      return true;
    },
    cancelPairingSession: () => {
      activeSession = null;
      deps.emitSnapshot();
    },
    declineIncomingRequest: (requestId) => {
      const pending = incomingRequests.get(requestId);
      if (pending !== undefined) {
        pending.status = "declined";
        deps.emitSnapshot();
      }
    },
    getActiveSessionView: () => {
      pruneExpired();
      return activeSession === null
        ? null
        : {
            code: activeSession.code,
            expiresAt: new Date(activeSession.expiresAtMs).toISOString(),
            pairingLink: activeSession.pairingLink,
          };
    },
    getIncomingRequestViews: () => {
      pruneExpired();
      return [...incomingRequests.values()]
        .filter((req) => req.status === "pending")
        .map((req) => ({
          deviceName: req.deviceName,
          expiresAt: new Date(req.expiresAtMs).toISOString(),
          peerId: req.peerId,
          remoteAddress: req.remoteAddress,
          requestId: req.requestId,
          sasCode: req.sasCode,
        }));
    },
    getOutboundState: (peerId) => outboundPairing.get(peerId),
    handlePairComplete,
    handlePairInit,
    handlePairProbe,
    handlePairRedeem,
    handlePairStatus,
    initiateInteractivePairing,
    pruneExpired,
    redeemFromCode,
    redeemFromLink,
    startPairingSession: (ownerMnemonic, ownerId) => {
      const digits = generatePairingDigits();
      const code = formatPairingCode(digits);
      const sessionId = generateSecretToken(12);
      const sessionToken = generateSecretToken(24);
      const responderKeys = generateEphemeralX25519();

      const endpoints: string[] = [];
      const lan = deps.getOwnLanEndpoint();
      if (lan !== null) {
        endpoints.push(`wss://${lan}`);
      }
      const ts = deps.getOwnTailscaleEndpoint();
      if (ts !== null) {
        endpoints.push(`wss://${ts}`);
      }
      if (endpoints.length === 0) {
        endpoints.push(
          `wss://127.0.0.1:${String(deps.getActualGatewayPort())}`
        );
      }

      const pairingLink = encodePairingLink({
        certFingerprint: deps.ownFingerprint,
        deviceName: deps.deviceName,
        endpoints,
        peerId: deps.getOwnPeerId(),
        sessionId,
        token: sessionToken,
        v: 1,
      });
      const expiresAtMs = Date.now() + PAIRING_TTL_MS;
      activeSession = {
        code,
        digits,
        expiresAtMs,
        failedAttempts: 0,
        ownerId,
        ownerMnemonic,
        pairingLink,
        responderKeys,
        sessionId,
        sessionToken,
      };
      deps.emitSnapshot();
      return {
        code,
        expiresAt: new Date(expiresAtMs).toISOString(),
        pairingLink,
      };
    },
    stopPolling: () =>
      Effect.gen(function* interruptAllPolls() {
        const fibers = [...pollFibers.values()];
        pollFibers.clear();
        for (const fiber of fibers) {
          yield* Fiber.interrupt(fiber);
        }
      }),
  };
};
