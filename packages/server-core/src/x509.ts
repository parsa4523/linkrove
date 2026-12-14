// Zero-dependency self-signed X.509 v3 (ECDSA P-256) certificate generator
// and SHA-256 fingerprint utilities for pinned-cert peer-to-peer TLS.
import {
  X509Certificate,
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
} from "node:crypto";

export interface GeneratedTlsIdentity {
  readonly certPem: string;
  readonly fingerprint: string;
  readonly keyPem: string;
}

// OIDs in DER content bytes
const OID_ECDSA_WITH_SHA256 = Buffer.from([
  0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02,
]);
const OID_COMMON_NAME = Buffer.from([0x55, 0x04, 0x03]);
const OID_BASIC_CONSTRAINTS = Buffer.from([0x55, 0x1d, 0x13]);
const OID_EXT_KEY_USAGE = Buffer.from([0x55, 0x1d, 0x25]);
const OID_SERVER_AUTH = Buffer.from([
  0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01,
]);
const OID_CLIENT_AUTH = Buffer.from([
  0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x02,
]);

const CERT_VALIDITY_YEARS = 10;
const HEX_PAIR_LENGTH = 2;
const UTC_TIME_MIN_YEAR = 1950;
const UTC_TIME_MAX_YEAR = 2049;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/iu;

const derLength = (length: number): Buffer => {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining % 256);
    remaining = Math.floor(remaining / 256);
  }
  return Buffer.from([0x80 + bytes.length, ...bytes]);
};

const derNode = (tag: number, content: Buffer): Buffer =>
  Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);

const derSequence = (...items: readonly Buffer[]): Buffer =>
  derNode(0x30, Buffer.concat(items));

const derSet = (...items: readonly Buffer[]): Buffer =>
  derNode(0x31, Buffer.concat(items));

const derOid = (oidBytes: Buffer): Buffer => derNode(0x06, oidBytes);

const derInteger = (raw: Buffer): Buffer => {
  // Trim leading zeroes while keeping at least one byte and ensuring positive sign.
  let offset = 0;
  while (offset < raw.length - 1 && raw[offset] === 0) {
    offset += 1;
  }
  const sliced = raw.subarray(offset);
  const first = sliced[0] ?? 0;
  const content =
    first < 0x80 ? sliced : Buffer.concat([Buffer.from([0x00]), sliced]);
  return derNode(0x02, content);
};

const derBitString = (bytes: Buffer): Buffer =>
  derNode(0x03, Buffer.concat([Buffer.from([0x00]), bytes]));

const derOctetString = (bytes: Buffer): Buffer => derNode(0x04, bytes);

const derUtf8String = (text: string): Buffer =>
  derNode(0x0c, Buffer.from(text, "utf-8"));

const derBooleanTrue = (): Buffer => derNode(0x01, Buffer.from([0xff]));

const pad2 = (value: number): string => String(value).padStart(2, "0");

const pad4 = (value: number): string => String(value).padStart(4, "0");

const derUtcTime = (date: Date): Buffer => {
  const fullYear = date.getUTCFullYear();
  const suffix = [
    pad2(date.getUTCMonth() + 1),
    pad2(date.getUTCDate()),
    pad2(date.getUTCHours()),
    pad2(date.getUTCMinutes()),
    pad2(date.getUTCSeconds()),
    "Z",
  ].join("");
  if (fullYear >= UTC_TIME_MIN_YEAR && fullYear <= UTC_TIME_MAX_YEAR) {
    const formatted = `${pad2(fullYear % 100)}${suffix}`;
    return derNode(0x17, Buffer.from(formatted, "ascii"));
  }
  const formatted = `${pad4(fullYear)}${suffix}`;
  return derNode(0x18, Buffer.from(formatted, "ascii"));
};

const derName = (commonName: string): Buffer =>
  derSequence(
    derSet(derSequence(derOid(OID_COMMON_NAME), derUtf8String(commonName)))
  );

const pemEncode = (label: string, der: Buffer): string => {
  const b64 = der.toString("base64");
  const lines = b64.match(/.{1,64}/gu) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
};

/** Normalize a SHA-256 fingerprint (colon-separated or plain hex) to 64 lowercase hex chars. */
export const normalizeFingerprint = (raw: string): string =>
  raw.replaceAll(":", "").trim().toLowerCase();

/** Extract normalized lowercase hex SHA-256 fingerprint from a PEM certificate. */
export const certFingerprintFromPem = (certPem: string): string =>
  normalizeFingerprint(new X509Certificate(certPem).fingerprint256);

/** Compute normalized lowercase hex SHA-256 fingerprint from DER cert bytes. */
export const certFingerprintFromDer = (der: Uint8Array): string =>
  createHash("sha256").update(der).digest("hex").toLowerCase();

/** True if `raw` (colon-separated or plain) normalizes to 64 hex chars. */
export const isValidFingerprint = (raw: string): boolean =>
  SHA256_HEX_REGEX.test(normalizeFingerprint(raw));

/** Constant-time comparison of two SHA-256 certificate fingerprints. */
export const fingerprintsMatch = (a: string, b: string): boolean => {
  const left = normalizeFingerprint(a);
  const right = normalizeFingerprint(b);
  if (!SHA256_HEX_REGEX.test(left) || !SHA256_HEX_REGEX.test(right)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
};

/** Format a 64-char hex fingerprint with colons for display (`ab:cd:...`). */
export const formatFingerprint = (fingerprint: string): string => {
  const normalized = normalizeFingerprint(fingerprint);
  const pairs: string[] = [];
  for (let i = 0; i < normalized.length; i += HEX_PAIR_LENGTH) {
    pairs.push(normalized.slice(i, i + HEX_PAIR_LENGTH));
  }
  return pairs.join(":");
};

export interface GenerateCertOptions {
  readonly notAfter?: Date;
  readonly notBefore?: Date;
}

/** Generate a fresh ECDSA P-256 self-signed X.509 v3 certificate and private key. */
export const generateSelfSignedCert = (
  commonName = "bookmark-peer",
  options?: GenerateCertOptions
): GeneratedTlsIdentity => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const spkiDer = publicKey.export({ format: "der", type: "spki" });
  const keyPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();

  const now = new Date();
  const notBefore = options?.notBefore ?? new Date(now.getTime() - 60_000);
  const defaultNotAfter = new Date(now);
  defaultNotAfter.setUTCFullYear(
    defaultNotAfter.getUTCFullYear() + CERT_VALIDITY_YEARS
  );
  const notAfter = options?.notAfter ?? defaultNotAfter;

  const serialBytes = randomBytes(16);
  // Ensure positive MSB without changing length unnecessarily.
  serialBytes[0] = (serialBytes[0] ?? 1) % 0x80;
  if (serialBytes[0] === 0) {
    serialBytes[0] = 1;
  }

  const sigAlg = derSequence(derOid(OID_ECDSA_WITH_SHA256));
  const version = derNode(0xa0, derInteger(Buffer.from([0x02])));
  const issuer = derName(commonName);
  const validity = derSequence(derUtcTime(notBefore), derUtcTime(notAfter));
  const subject = derName(commonName);

  const basicConstraintsExt = derSequence(
    derOid(OID_BASIC_CONSTRAINTS),
    derBooleanTrue(),
    derOctetString(derSequence())
  );
  const extKeyUsageExt = derSequence(
    derOid(OID_EXT_KEY_USAGE),
    derOctetString(
      derSequence(derOid(OID_SERVER_AUTH), derOid(OID_CLIENT_AUTH))
    )
  );
  const extensions = derNode(
    0xa3,
    derSequence(basicConstraintsExt, extKeyUsageExt)
  );

  const tbsCertificate = derSequence(
    version,
    derInteger(serialBytes),
    sigAlg,
    issuer,
    validity,
    subject,
    spkiDer,
    extensions
  );

  const signature = sign("sha256", tbsCertificate, privateKey);
  const certDer = derSequence(tbsCertificate, sigAlg, derBitString(signature));
  const certPem = pemEncode("CERTIFICATE", certDer);
  const fingerprint = certFingerprintFromPem(certPem);

  return { certPem, fingerprint, keyPem };
};
