// Uses Electron's Chromium network stack (`net.fetch`) inside the Electron
// main process so macOS system proxies/VPNs are honored, while keeping plain
// `globalThis.fetch` under Node/Vitest (preserving `vi.stubGlobal("fetch")`).

let cachedFetch: typeof fetch | null = null;

export const electronFetch = async (
  input: string | URL,
  init?: RequestInit
): Promise<Response> => {
  if (cachedFetch !== null) {
    return cachedFetch(input, init);
  }
  if (
    typeof process !== "undefined" &&
    process.versions?.electron !== undefined
  ) {
    try {
      const electron = await import("electron");
      if (typeof electron.net?.fetch === "function") {
        cachedFetch = electron.net.fetch as typeof fetch;
        return cachedFetch(input, init);
      }
    } catch {
      // Fall back to global fetch if electron net is unavailable.
    }
  }
  return fetch(input, init);
};
