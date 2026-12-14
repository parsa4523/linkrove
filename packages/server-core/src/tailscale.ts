// Tailscale auto-detection and IP classification (no CLI errors propagate;
// degrades gracefully when Tailscale is absent or stopped).
import { execFile } from "node:child_process";
import { isIPv4, isIPv6 } from "node:net";
import { promisify } from "node:util";

import { Context, Effect, Layer, Option, Predicate, Schema } from "effect";

const execFileAsync = promisify(execFile);

const TAILSCALE_TIMEOUT_MS = 2000;
const TAILSCALE_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const TAILSCALE_CANDIDATES_BY_PLATFORM: Record<string, readonly string[]> = {
  darwin: [
    "tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/opt/homebrew/bin/tailscale",
    "/usr/local/bin/tailscale",
  ],
  linux: ["tailscale", "/usr/bin/tailscale", "/usr/local/bin/tailscale"],
  win32: ["tailscale", String.raw`C:\Program Files\Tailscale\tailscale.exe`],
};

export interface TailscalePeerInfo {
  readonly dnsName: string;
  readonly hostName: string;
  readonly online: boolean;
  readonly tailscaleIp: string | null;
}

export interface TailscaleInfo {
  readonly dnsName: string | null;
  readonly installed: boolean;
  readonly peers: readonly TailscalePeerInfo[];
  readonly running: boolean;
  readonly tailscaleIp: string | null;
}

export const EMPTY_TAILSCALE_INFO: TailscaleInfo = {
  dnsName: null,
  installed: false,
  peers: [],
  running: false,
  tailscaleIp: null,
};

const IPV4_DECIMAL_REGEX =
  /^(?<a0>\d{1,3})\.(?<a1>\d{1,3})\.(?<a2>\d{1,3})\.(?<a3>\d{1,3})$/u;

const stripMappedPrefix = (address: string): string => {
  const lower = address.trim().toLowerCase();
  if (lower.startsWith("::ffff:")) {
    return lower.slice(7);
  }
  return lower;
};

const parseStrictIpv4Octets = (
  candidate: string
): readonly [number, number, number, number] | null => {
  if (!isIPv4(candidate)) {
    return null;
  }
  const match = IPV4_DECIMAL_REGEX.exec(candidate);
  if (match?.groups === undefined) {
    return null;
  }
  const o0 = Number(match.groups.a0);
  const o1 = Number(match.groups.a1);
  const o2 = Number(match.groups.a2);
  const o3 = Number(match.groups.a3);
  if (o0 > 255 || o1 > 255 || o2 > 255 || o3 > 255) {
    return null;
  }
  return [o0, o1, o2, o3];
};

/** Returns true if `address` is loopback (127.0.0.0/8, ::1, or localhost). */
export const isLoopbackAddress = (address: string | undefined): boolean => {
  if (address === undefined || address === "") {
    return false;
  }
  const clean = stripMappedPrefix(address);
  if (clean === "::1" || clean === "localhost") {
    return true;
  }
  const octets = parseStrictIpv4Octets(clean);
  return octets !== null && octets[0] === 127;
};

/**
 * Returns true if `address` belongs to Tailscale CGNAT (100.64.0.0/10) or
 * Tailscale ULA IPv6 (fd7a:115c:a1e0::/48).
 */
export const isTailscaleAddress = (address: string | undefined): boolean => {
  if (address === undefined || address === "") {
    return false;
  }
  const clean = stripMappedPrefix(address);
  if (clean.startsWith("fd7a:115c:a1e0:") && isIPv6(clean)) {
    return true;
  }
  const octets = parseStrictIpv4Octets(clean);
  if (octets === null) {
    return false;
  }
  const [first, second] = octets;
  return first === 100 && second >= 64 && second <= 127;
};

const TailscaleSelfSchema = Schema.Struct({
  DNSName: Schema.optionalKey(Schema.Unknown),
  TailscaleIPs: Schema.optionalKey(Schema.Unknown),
});

const TailscalePeerSchema = Schema.Struct({
  DNSName: Schema.optionalKey(Schema.Unknown),
  HostName: Schema.optionalKey(Schema.Unknown),
  Online: Schema.optionalKey(Schema.Unknown),
  TailscaleIPs: Schema.optionalKey(Schema.Unknown),
});

const TailscaleStatusJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    BackendState: Schema.optionalKey(Schema.Unknown),
    Peer: Schema.optionalKey(Schema.Unknown),
    Self: Schema.optionalKey(Schema.Unknown),
  })
);

const decodeStatusJson = Schema.decodeUnknownOption(TailscaleStatusJsonSchema);
const decodeSelf = Schema.decodeUnknownOption(TailscaleSelfSchema);
const decodePeer = Schema.decodeUnknownOption(TailscalePeerSchema);

const trimTrailingDot = (value: unknown): string | null => {
  if (!Predicate.isString(value)) {
    return null;
  }
  const trimmed = value.trim().replace(/\.$/u, "");
  return trimmed === "" ? null : trimmed;
};

const firstIpv4 = (ips: unknown): string | null => {
  if (!Array.isArray(ips)) {
    return null;
  }
  for (const item of ips) {
    if (Predicate.isString(item) && isIPv4(item)) {
      return item;
    }
  }
  const first: unknown = ips[0];
  return Predicate.isString(first) ? first : null;
};

/** Parse output from `tailscale status --json`. */
export const parseTailscaleStatusJson = (raw: string): TailscaleInfo => {
  const decoded = decodeStatusJson(raw);
  if (Option.isNone(decoded)) {
    return EMPTY_TAILSCALE_INFO;
  }
  const record = decoded.value;
  const backendState = Predicate.isString(record.BackendState)
    ? record.BackendState
    : "";
  const running = backendState === "Running";

  const selfOpt = decodeSelf(record.Self);
  const dnsName = Option.isSome(selfOpt)
    ? trimTrailingDot(selfOpt.value.DNSName)
    : null;
  const tailscaleIp = Option.isSome(selfOpt)
    ? firstIpv4(selfOpt.value.TailscaleIPs)
    : null;

  const peers: TailscalePeerInfo[] = [];
  if (Predicate.isObject(record.Peer)) {
    for (const value of Object.values(record.Peer)) {
      const peerOpt = decodePeer(value);
      if (Option.isNone(peerOpt)) {
        continue;
      }
      const peerObj = peerOpt.value;
      const peerDns = trimTrailingDot(peerObj.DNSName);
      if (peerDns === null) {
        continue;
      }
      const hostName =
        Predicate.isString(peerObj.HostName) && peerObj.HostName !== ""
          ? peerObj.HostName
          : peerDns;
      peers.push({
        dnsName: peerDns,
        hostName,
        online: peerObj.Online === true,
        tailscaleIp: firstIpv4(peerObj.TailscaleIPs),
      });
    }
  }

  return {
    dnsName,
    installed: true,
    peers,
    running,
    tailscaleIp,
  };
};

const runTailscaleBinary = async (binary: string): Promise<string> => {
  const { stdout } = await execFileAsync(binary, ["status", "--json"], {
    maxBuffer: TAILSCALE_MAX_BUFFER_BYTES,
    timeout: TAILSCALE_TIMEOUT_MS,
  });
  return stdout;
};

export const detectTailscaleStatus = async (): Promise<TailscaleInfo> => {
  const candidates = TAILSCALE_CANDIDATES_BY_PLATFORM[process.platform] ?? [
    "tailscale",
  ];
  let sawInstalled = false;
  for (const binary of candidates) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- probe candidate binaries sequentially
      const stdout = await runTailscaleBinary(binary);
      return parseTailscaleStatusJson(stdout);
    } catch (error) {
      if (Predicate.isObject(error)) {
        const { stdout } = error;
        if (Predicate.isString(stdout) && stdout.trim().startsWith("{")) {
          return parseTailscaleStatusJson(stdout);
        }
        if (error.code !== "ENOENT") {
          sawInstalled = true;
        }
      }
      // Continue probing remaining candidate binaries on any exec error.
    }
  }
  if (sawInstalled) {
    return {
      dnsName: null,
      installed: true,
      peers: [],
      running: false,
      tailscaleIp: null,
    };
  }
  return EMPTY_TAILSCALE_INFO;
};

export interface TailscaleServiceShape {
  readonly getStatus: () => TailscaleInfo;
  readonly refresh: () => Effect.Effect<TailscaleInfo>;
}

export class Tailscale extends Context.Service<
  Tailscale,
  TailscaleServiceShape
>()("bookmark/server-core/Tailscale") {}

export const makeTailscaleLive = (
  detect: () => Promise<TailscaleInfo> = detectTailscaleStatus
): Layer.Layer<Tailscale> =>
  Layer.sync(Tailscale, () => {
    let cached: TailscaleInfo = EMPTY_TAILSCALE_INFO;

    return Tailscale.of({
      getStatus: () => cached,
      refresh: () =>
        Effect.promise(async () => {
          cached = await detect();
          return cached;
        }),
    });
  });

export const TailscaleLive: Layer.Layer<Tailscale> = makeTailscaleLive();
