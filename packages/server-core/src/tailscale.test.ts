import { describe, expect, it } from "vitest";

import {
  isLoopbackAddress,
  isTailscaleAddress,
  parseTailscaleStatusJson,
} from "./tailscale.ts";

describe("tailscale detection and address classification", () => {
  it("classifies Tailscale CGNAT and ULA addresses accurately", () => {
    expect(isTailscaleAddress("100.64.0.1")).toBe(true);
    expect(isTailscaleAddress("100.127.255.254")).toBe(true);
    expect(isTailscaleAddress("::ffff:100.100.12.34")).toBe(true);
    expect(isTailscaleAddress("fd7a:115c:a1e0::1")).toBe(true);

    expect(isTailscaleAddress("192.168.1.42")).toBe(false);
    expect(isTailscaleAddress("100.63.255.255")).toBe(false);
    expect(isTailscaleAddress("100.128.0.1")).toBe(false);
    expect(isTailscaleAddress("127.0.0.1")).toBe(false);

    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("127.255.255.254")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("localhost")).toBe(true);
    expect(isLoopbackAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("192.168.1.42")).toBe(false);
    expect(isLoopbackAddress("127.evil.com")).toBe(false);
    expect(isLoopbackAddress("::ffff:127.evil.com")).toBe(false);
    expect(isLoopbackAddress("127.0.0.999")).toBe(false);

    expect(isTailscaleAddress("100.64.0.999")).toBe(false);
    expect(isTailscaleAddress("100.64.evil.com")).toBe(false);
    expect(isTailscaleAddress("100.64.0x1.1")).toBe(false);
    expect(isTailscaleAddress("fd7a:115c:a1e0:not-ipv6")).toBe(false);
    expect(isTailscaleAddress("fd7a:115c:a1e0:1::2")).toBe(true);
  });

  it("handles malformed tailscale status JSON safely", () => {
    expect(parseTailscaleStatusJson("{not json")).toEqual({
      dnsName: null,
      installed: false,
      peers: [],
      running: false,
      tailscaleIp: null,
    });
  });

  it("parses tailscale status --json output", () => {
    const sample = JSON.stringify({
      BackendState: "Running",
      Peer: {
        "nodekey:1": {
          DNSName: "linux-box.tailnet-example.ts.net.",
          HostName: "linux-box",
          Online: true,
          TailscaleIPs: ["100.88.12.5", "fd7a:115c:a1e0::5"],
        },
        "nodekey:2": {
          DNSName: "offline-pc.tailnet-example.ts.net.",
          HostName: "offline-pc",
          Online: false,
          TailscaleIPs: ["100.88.12.6"],
        },
      },
      Self: {
        DNSName: "my-mac.tailnet-example.ts.net.",
        TailscaleIPs: ["100.88.12.1", "fd7a:115c:a1e0::1"],
      },
    });

    const parsed = parseTailscaleStatusJson(sample);
    expect(parsed.installed).toBe(true);
    expect(parsed.running).toBe(true);
    expect(parsed.dnsName).toBe("my-mac.tailnet-example.ts.net");
    expect(parsed.tailscaleIp).toBe("100.88.12.1");
    expect(parsed.peers).toEqual([
      {
        dnsName: "linux-box.tailnet-example.ts.net",
        hostName: "linux-box",
        online: true,
        tailscaleIp: "100.88.12.5",
      },
      {
        dnsName: "offline-pc.tailnet-example.ts.net",
        hostName: "offline-pc",
        online: false,
        tailscaleIp: "100.88.12.6",
      },
    ]);
  });
});
