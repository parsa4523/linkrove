import { describe, expect, it } from "vitest";

import {
  detectIsMac,
  detectIsMacElectron,
  formatShortcut,
} from "./platform.ts";

describe("platform helpers", () => {
  it("detects macOS and Electron-on-macOS user agents", () => {
    const macElectron =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/148.0 Electron/42.1.0 Safari/537.36";
    const winElectron =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/148.0 Electron/42.1.0 Safari/537.36";
    const linuxElectron =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/148.0 Electron/42.1.0 Safari/537.36";
    const macBrowser =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/148.0 Safari/537.36";

    expect(detectIsMac(macElectron)).toBe(true);
    expect(detectIsMac(macBrowser)).toBe(true);
    expect(detectIsMac(winElectron)).toBe(false);
    expect(detectIsMac(linuxElectron)).toBe(false);

    expect(detectIsMacElectron(macElectron)).toBe(true);
    expect(detectIsMacElectron(macBrowser)).toBe(false);
    expect(detectIsMacElectron(winElectron)).toBe(false);
    expect(detectIsMacElectron(linuxElectron)).toBe(false);
  });

  it("formats command shortcuts for macOS vs Windows/Linux", () => {
    expect(formatShortcut("K", { mac: true })).toBe("⌘K");
    expect(formatShortcut("K", { mac: false })).toBe("Ctrl+K");
    expect(formatShortcut("N", { mac: true, spaced: true })).toBe("⌘ N");
    expect(formatShortcut("N", { mac: false, spaced: true })).toBe("Ctrl N");
    expect(formatShortcut("N", { mac: true, shift: true, spaced: true })).toBe(
      "⇧ ⌘ N"
    );
    expect(formatShortcut("N", { mac: false, shift: true, spaced: true })).toBe(
      "Ctrl Shift N"
    );
    expect(formatShortcut("↵", { mac: true })).toBe("⌘↵");
    expect(formatShortcut("↵", { mac: false })).toBe("Ctrl+↵");
  });
});
