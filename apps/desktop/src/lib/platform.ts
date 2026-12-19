// Platform detection and keyboard shortcut label helpers for the renderer.

const readUserAgent = (): string =>
  typeof navigator === "undefined" ? "" : navigator.userAgent;

export const detectIsMac = (userAgent = readUserAgent()): boolean =>
  userAgent.includes("Mac OS X") || userAgent.includes("Macintosh");

export const detectIsMacElectron = (userAgent = readUserAgent()): boolean =>
  userAgent.includes("Electron") && detectIsMac(userAgent);

export const isMac = detectIsMac();

export const isMacElectron = detectIsMacElectron();

export interface ShortcutFormatOptions {
  readonly mac?: boolean;
  readonly shift?: boolean;
  readonly spaced?: boolean;
}

/**
 * Formats a command-key shortcut for display on the current OS:
 * e.g. macOS "⌘K" / "⇧ ⌘ N", Windows & Linux "Ctrl+K" / "Ctrl Shift N".
 */
export const formatShortcut = (
  key: string,
  options: ShortcutFormatOptions = {}
): string => {
  const mac = options.mac ?? isMac;
  const shift = options.shift ?? false;
  const spaced = options.spaced ?? false;

  if (mac) {
    if (spaced) {
      return shift ? `⇧ ⌘ ${key}` : `⌘ ${key}`;
    }
    return shift ? `⇧⌘${key}` : `⌘${key}`;
  }

  if (spaced) {
    return shift ? `Ctrl Shift ${key}` : `Ctrl ${key}`;
  }
  return shift ? `Ctrl+Shift+${key}` : `Ctrl+${key}`;
};
