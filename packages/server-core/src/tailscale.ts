// Tailscale auto-detection and IP classification (no CLI errors propagate;
// degrades gracefully when Tailscale is absent or stopped).
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { Context, Effect, Layer } from "effect";

const execFileAsync = promisify(execFile);

const TAILSCALE_TIMEOUT_MS = 2000;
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

const stripMappedPrefix = (address: string): string => {
  const lower = address.trim().toLowerCase();
  if (lower.startsWith("::ffff:")) {
    return lower.slice(7);
  }
  return lower;
};

/** Returns true if `address` is loopback (127.0.0.0/8 or ::1). */
export const isLoopbackAddress = (address: string | undefined): boolean => {
  if (address === undefined || address === "") {
    return false;
  }
  const clean = stripMappedPrefix(address);
  return clean === "::1" || clean.startsWith("127.");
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
  if (clean.startsWith("fd7a:115c:a1e0:")) {
    return true;
  }
  const parts = clean.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((part) => Math.trunc(Number(part)));
  if (
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false;
  }
  const first = octets[0] ?? -1;
  const second = octets[1] ?? -1;
  return first === 100 && second >= 64 && second <= 127;
};

const trimTrailingDot = (value: unknown): string | null => {
  if (typeof value !== "string") {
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
    if (typeof item === "string" && item.includes(".")) {
      return item;
    }
  }
  return typeof ips[0] === "string" ? ips[0] : null;
};

/** Parse output from `tailscale status --json`. */
export const parseTailscaleStatusJson = (raw: string): TailscaleInfo => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return EMPTY_TAILSCALE_INFO;
    }
    const record = parsed as Record<string, unknown>;
    const backendState =
      typeof record.BackendState === "string" ? record.BackendState : "";
    const running = backendState === "Running";

    const selfObj =
      typeof record.Self === "object" && record.Self !== null
        ? (record.Self as Record<string, unknown>)
        : null;
    const dnsName = trimTrailingDot(selfObj?.DNSName);
    const tailscaleIp = firstIpv4(selfObj?.TailscaleIPs);

    const peers: TailscalePeerInfo[] = [];
    if (typeof record.Peer === "object" && record.Peer !== null) {
      for (const value of Object.values(
        record.Peer as Record<string, unknown>
      )) {
        if (typeof value !== "object" || value === null) {
          continue;
        }
        const peerObj = value as Record<string, unknown>;
        const peerDns = trimTrailingDot(peerObj.DNSName);
        if (peerDns === null) {
          continue;
        }
        const hostName =
          typeof peerObj.HostName === "string" && peerObj.HostName !== ""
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
  } catch {
    return EMPTY_TAILSCALE_INFO;
  }
};

const runTailscaleBinary = async (binary: string): Promise<string> => {
  const { stdout } = await execFileAsync(binary, ["status", "--json"], {
    timeout: TAILSCALE_TIMEOUT_MS,
  });
  return stdout;
};

export const detectTailscaleStatus = async (): Promise<TailscaleInfo> => {
  const candidates = TAILSCALE_CANDIDATES_BY_PLATFORM[process.platform] ?? [
    "tailscale",
  ];
  for (const binary of candidates) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- probe candidate binaries sequentially
      const stdout = await runTailscaleBinary(binary);
      return parseTailscaleStatusJson(stdout);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null
          ? (error as { code?: unknown }).code
          : undefined;
      if (code === "ENOENT") {
        continue;
      }
      // Binary exists (e.g. daemon stopped / exited non-zero) — check stderr/stdout if present.
      const stdout =
        typeof error === "object" && error !== null
          ? (error as { stdout?: unknown }).stdout
          : undefined;
      if (typeof stdout === "string" && stdout.trim().startsWith("{")) {
        return parseTailscaleStatusJson(stdout);
      }
      return {
        dnsName: null,
        installed: true,
        peers: [],
        running: false,
        tailscaleIp: null,
      };
    }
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
