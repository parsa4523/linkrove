// Cryptographic helpers for Bookmark device pairing:
// - Ephemeral X25519 ECDH key exchange + HKDF-SHA256 key derivation
// - 8-digit Short Authentication String (SAS) bound to both cert fingerprints
// - AES-256-GCM authenticated payload encryption/decryption
// - Pairing link (`bookmark://pair/v1#...`) & user input parsing
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import type { KeyObject } from "node:crypto";

import { Schema } from "effect";

import { normalizeFingerprint } from "./x509.ts";

export { createPrivateKey } from "node:crypto";

export const PAIRING_LINK_PREFIX = "bookmark://pair/v1#";
export const PAIRING_TTL_MS = 5 * 60 * 1000;
export const PAIRING_MAX_CODE_ATTEMPTS = 5;

const AES_IV_BYTES = 12;
const AES_KEY_BYTES = 32;
const PAIRING_CODE_MODULO = 100_000_000;
const SAS_CODE_MODULO = 100_000_000;
const PAIRING_CODE_DIGITS = 8;
const CODE_GROUP_LENGTH = 4;

export interface EphemeralKeyPair {
  readonly privateKey: KeyObject;
  readonly publicKeyB64: string;
}

export interface PairingTranscript {
  readonly initiatorCertFingerprint: string;
  readonly initiatorPeerId: string;
  readonly initiatorPubB64: string;
  readonly responderCertFingerprint: string;
  readonly responderPeerId: string;
  readonly responderPubB64: string;
}

export interface DerivedPairingKeys {
  readonly sasCode: string;
  readonly sharedSecret: Buffer;
  readonly tunnelKey: Buffer;
}

export interface PairingLinkPayload {
  readonly certFingerprint: string;
  readonly deviceName: string;
  readonly endpoints: readonly string[];
  readonly peerId: string;
  readonly sessionId: string;
  readonly token: string;
  readonly v: 1;
}

const PairingLinkPayloadSchema = Schema.Struct({
  certFingerprint: Schema.String,
  deviceName: Schema.String,
  endpoints: Schema.Array(Schema.String),
  peerId: Schema.String,
  sessionId: Schema.String,
  token: Schema.String,
  v: Schema.Literal(1),
});

const decodePairingLinkPayload = Schema.decodeUnknownSync(
  PairingLinkPayloadSchema
);

const EncryptedEnvelopeSchema = Schema.Struct({
  ct: Schema.String,
  iv: Schema.String,
  tag: Schema.String,
});

const decodeEncryptedEnvelope = Schema.decodeUnknownSync(
  EncryptedEnvelopeSchema
);

const DIGIT_CODE_REGEX = /^(?<a>\d{4})\s*[·\-\s]?\s*(?<b>\d{4})$/u;

export type ParsedPairingInput =
  | { readonly kind: "link"; readonly payload: PairingLinkPayload }
  | { readonly digits: string; readonly kind: "code" }
  | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "invalid"; readonly reason: string };

/** Format 8 digits as `XXXX · XXXX`. */
export const formatPairingCode = (digits: string): string => {
  const clean = digits
    .replaceAll(/\D/gu, "")
    .padStart(PAIRING_CODE_DIGITS, "0");
  return `${clean.slice(0, CODE_GROUP_LENGTH)} · ${clean.slice(CODE_GROUP_LENGTH, PAIRING_CODE_DIGITS)}`;
};

/** Generate an 8-digit pairing code using CSPRNG. */
export const generatePairingDigits = (): string =>
  String(randomInt(0, PAIRING_CODE_MODULO)).padStart(PAIRING_CODE_DIGITS, "0");

/** Generate a 16-byte URL-safe random session token. */
export const generateSecretToken = (bytes = 24): string =>
  randomBytes(bytes).toString("base64url");

/** Generate an ephemeral X25519 keypair for ECDH pairing. */
export const generateEphemeralX25519 = (): EphemeralKeyPair => {
  const { privateKey, publicKey } = generateKeyPairSync("x25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  return {
    privateKey,
    publicKeyB64: Buffer.from(spki).toString("base64url"),
  };
};

const buildTranscriptBuffer = (transcript: PairingTranscript): Buffer => {
  const parts = [
    transcript.initiatorPeerId,
    normalizeFingerprint(transcript.initiatorCertFingerprint),
    transcript.initiatorPubB64,
    transcript.responderPeerId,
    normalizeFingerprint(transcript.responderCertFingerprint),
    transcript.responderPubB64,
  ];
  return Buffer.from(parts.join("|"), "utf-8");
};

/**
 * Compute X25519 shared secret, 8-digit SAS code (bound to both TLS cert
 * fingerprints and ephemeral public keys), and a 256-bit AES-GCM tunnel key.
 */
export const derivePairingKeys = (args: {
  readonly peerPublicKeyB64: string;
  readonly psk?: string;
  readonly privateKey: KeyObject;
  readonly transcript: PairingTranscript;
}): DerivedPairingKeys => {
  const peerPub = createPublicKey({
    format: "der",
    key: Buffer.from(args.peerPublicKeyB64, "base64url"),
    type: "spki",
  });
  const sharedSecret = diffieHellman({
    privateKey: args.privateKey,
    publicKey: peerPub,
  });
  const salt = buildTranscriptBuffer(args.transcript);

  const sasBytes = Buffer.from(
    hkdfSync("sha256", sharedSecret, salt, "bookmark-sas-v1", 4)
  );
  const sasValue = sasBytes.readUInt32BE(0) % SAS_CODE_MODULO;
  const sasCode = formatPairingCode(String(sasValue));

  const keyInfo =
    args.psk === undefined
      ? Buffer.from("bookmark-tunnel-v1", "utf-8")
      : Buffer.from(`bookmark-tunnel-v1:${args.psk}`, "utf-8");
  const tunnelKey = Buffer.from(
    hkdfSync("sha256", sharedSecret, salt, keyInfo, AES_KEY_BYTES)
  );

  return { sasCode, sharedSecret, tunnelKey };
};

/** Compute an HMAC proof of a pairing secret (token or 8-digit code) bound to ECDH sharedSecret + transcript. */
export const computePairingProof = (args: {
  readonly secret: string;
  readonly sharedSecret: Buffer;
  readonly transcript: PairingTranscript;
}): string => {
  const hmacKey = Buffer.from(
    hkdfSync(
      "sha256",
      args.sharedSecret,
      buildTranscriptBuffer(args.transcript),
      "bookmark-proof-v1",
      32
    )
  );
  return createHmac("sha256", hmacKey)
    .update(args.secret, "utf-8")
    .digest("base64url");
};

/** Constant-time verification of a pairing proof. */
export const verifyPairingProof = (args: {
  readonly expectedSecret: string;
  readonly presentedProof: string;
  readonly sharedSecret: Buffer;
  readonly transcript: PairingTranscript;
}): boolean => {
  const expected = Buffer.from(
    computePairingProof({
      secret: args.expectedSecret,
      sharedSecret: args.sharedSecret,
      transcript: args.transcript,
    }),
    "utf-8"
  );
  const actual = Buffer.from(args.presentedProof, "utf-8");
  if (expected.length !== actual.length) {
    return false;
  }
  return timingSafeEqual(expected, actual);
};

/** Constant-time string token comparison (hashed to 32 bytes first). */
export const tokensEqual = (a: string, b: string): boolean => {
  const left = createHmac("sha256", "bookmark-token-cmp")
    .update(a, "utf-8")
    .digest();
  const right = createHmac("sha256", "bookmark-token-cmp")
    .update(b, "utf-8")
    .digest();
  return timingSafeEqual(left, right);
};

/** Encrypt a JSON-serializable payload with AES-256-GCM. */
export const encryptPairingPayload = (
  tunnelKey: Buffer,
  payload: unknown
): string => {
  const iv = randomBytes(AES_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", tunnelKey, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf-8");
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    ct: ct.toString("base64url"),
    iv: iv.toString("base64url"),
    tag: tag.toString("base64url"),
  });
};

/** Decrypt and schema-validate an AES-256-GCM pairing envelope. */
export const decryptPairingPayload = <T>(
  tunnelKey: Buffer,
  encoded: string,
  decode: (value: unknown) => T
): T => {
  const envelope = decodeEncryptedEnvelope(JSON.parse(encoded));
  const decipher = createDecipheriv(
    "aes-256-gcm",
    tunnelKey,
    Buffer.from(envelope.iv, "base64url")
  );
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ct, "base64url")),
    decipher.final(),
  ]);
  return decode(JSON.parse(plaintext.toString("utf-8")));
};

/** Encode a pairing link (`bookmark://pair/v1#...`) for QR / clipboard sharing. */
export const encodePairingLink = (payload: PairingLinkPayload): string => {
  const json = JSON.stringify(payload);
  return `${PAIRING_LINK_PREFIX}${Buffer.from(json, "utf-8").toString("base64url")}`;
};

/** Parse user input in the "Join existing library" box. */
export const parsePairingInput = (rawInput: string): ParsedPairingInput => {
  const trimmed = rawInput.trim();
  if (trimmed === "") {
    return { kind: "invalid", reason: "Enter a pairing link, code, or URL." };
  }

  if (trimmed.startsWith(PAIRING_LINK_PREFIX)) {
    const encoded = trimmed.slice(PAIRING_LINK_PREFIX.length);
    try {
      const json = Buffer.from(encoded, "base64url").toString("utf-8");
      const decoded = decodePairingLinkPayload(JSON.parse(json));
      if (decoded.endpoints.length === 0) {
        return {
          kind: "invalid",
          reason: "Pairing link contains no reachable endpoints.",
        };
      }
      return {
        kind: "link",
        payload: {
          ...decoded,
          certFingerprint: normalizeFingerprint(decoded.certFingerprint),
        },
      };
    } catch {
      return { kind: "invalid", reason: "Malformed pairing link." };
    }
  }

  const codeMatch = DIGIT_CODE_REGEX.exec(trimmed);
  if (codeMatch?.groups !== undefined) {
    const digits = `${codeMatch.groups.a ?? ""}${codeMatch.groups.b ?? ""}`;
    if (digits.length === PAIRING_CODE_DIGITS) {
      return { digits, kind: "code" };
    }
  }

  try {
    const url = new URL(trimmed);
    if (
      url.protocol === "ws:" ||
      url.protocol === "wss:" ||
      url.protocol === "http:" ||
      url.protocol === "https:"
    ) {
      return { kind: "url", url: trimmed };
    }
  } catch {
    // Fall through to invalid.
  }

  return {
    kind: "invalid",
    reason:
      "Expected a bookmark://pair/v1 link, an 8-digit code, or a ws:// / wss:// URL.",
  };
};
