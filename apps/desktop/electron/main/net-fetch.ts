// Uses an isolated non-persistent Electron session (`bookmark-net-fetch`) inside
// Electron main so macOS system proxies/VPNs are honored without leaking cookies
// or invoking custom protocol handlers, while keeping plain `globalThis.fetch`
// under Node/Vitest (preserving `vi.stubGlobal("fetch")`).

interface ElectronSessionFetch {
  readonly fetch: (
    input: string,
    init?: RequestInit & { readonly bypassCustomProtocolHandlers?: boolean }
  ) => Promise<Response>;
}

let cachedElectronSession: ElectronSessionFetch | null = null;
let electronSessionLookupFailed = false;

const getElectronSession = async (): Promise<ElectronSessionFetch | null> => {
  if (cachedElectronSession !== null) {
    return cachedElectronSession;
  }
  if (
    electronSessionLookupFailed ||
    typeof process === "undefined" ||
    process.versions?.electron === undefined
  ) {
    return null;
  }
  try {
    const electron = await import("electron");
    if (typeof electron.session?.fromPartition === "function") {
      const isolated = electron.session.fromPartition("bookmark-net-fetch");
      if (typeof isolated.fetch === "function") {
        cachedElectronSession = isolated as unknown as ElectronSessionFetch;
        return cachedElectronSession;
      }
    }
  } catch {
    electronSessionLookupFailed = true;
  }
  return null;
};

export const electronFetch = async (
  input: string | URL,
  init?: RequestInit
): Promise<Response> => {
  const isolatedSession = await getElectronSession();
  if (isolatedSession !== null) {
    return isolatedSession.fetch(String(input), {
      ...init,
      bypassCustomProtocolHandlers: true,
      credentials: "omit",
    });
  }
  return globalThis.fetch(input, init);
};
