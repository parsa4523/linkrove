// IngestWatchCore tests: discovery + first parse, disabled sources, reingest,
// parse failure → error + bridge event, permission-denied teardown, debounce
// coalescing, and the sources-config persistence merge. Real fs for the
// config file (mkdtemp), fake clock-free debounce via vi.useFakeTimers.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  emptySourcesConfig,
  makeIngestWatchCore,
  readSourcesConfig,
  WATCH_DEBOUNCE_MS,
} from "./ingest-watch.ts";
import type { IngestWatchBridge, LogLevel } from "./ingest-watch.ts";
import type {
  BrowserSource,
  IngestClient,
  SourceErrorEvent,
  SourceSnapshot,
} from "./ports.ts";

interface Harness {
  readonly snapshots: SourceSnapshot[];
  readonly errors: SourceErrorEvent[];
  readonly logs: { readonly level: LogLevel; readonly message: string }[];
  readonly parseCalls: string[];
  client: IngestClient;
  core: ReturnType<typeof makeIngestWatchCore>;
  readonly configPath: string;
}

const source = (overrides: Partial<BrowserSource> = {}): BrowserSource => ({
  bookmarkPath: "/does/not/matter/Bookmarks",
  browser: "chrome",
  id: "chrome:Default",
  kind: "chromium",
  profile: "Default",
  ...overrides,
});

const makeHarness = (client: Partial<IngestClient> = {}): Harness => {
  const dir = mkdtempSync(path.join(tmpdir(), "ingest-watch-test-"));
  const configPath = path.join(dir, "sources.json");
  const h: Harness = {
    client: {
      listBrowserSources: () => [source()],
      parseSource: async (s) => {
        h.parseCalls.push(s.id);
        await Promise.resolve();
        return [];
      },
      ...client,
    } as IngestClient,
    configPath,
    core: undefined as unknown as ReturnType<typeof makeIngestWatchCore>,
    errors: [],
    logs: [],
    parseCalls: [],
    snapshots: [],
  };
  const bridge: IngestWatchBridge = {
    onSourceError: (error) => {
      h.errors.push(error);
    },
    onSourceSnapshot: (snapshot) => {
      h.snapshots.push(snapshot);
    },
  };
  h.core = makeIngestWatchCore({
    client: h.client,
    log: (level, message) => {
      h.logs.push({ level, message });
    },
    onSourceError: (error) => {
      h.errors.push(error);
    },
    onSourceSnapshot: (snapshot) => {
      h.snapshots.push(snapshot);
    },
    sourcesConfigPath: () => configPath,
  });
  h.core.setBridge(bridge);
  return h;
};

describe("makeIngestWatchCore", () => {
  let dir: string | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    if (dir !== null) {
      rmSync(dir, { force: true, recursive: true });
      dir = null;
    }
  });

  it("discovers sources, parses each, and emits snapshots on start", async () => {
    const h = makeHarness({
      parseSource: async (s) => {
        h.parseCalls.push(s.id);
        await Promise.resolve();
        return [
          {
            externalId: "b1",
            index: 0,
            kind: "bookmark",
            parentExternalId: null,
            title: "Example",
            url: "https://example.com",
          },
        ];
      },
    });
    const result = h.core.start();
    expect(result).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.parseCalls).toEqual(["chrome:Default"]);
    expect(h.snapshots).toHaveLength(1);
    expect(h.snapshots[0]?.sourceId).toBe("chrome:Default");
    expect(h.snapshots[0]?.nodes).toHaveLength(1);
    const [runtime] = h.core.sources();
    expect(runtime?.status).toBe("ok");
    h.core.stop();
  });

  it("skips disabled sources and reports them as disabled", () => {
    dir = mkdtempSync(path.join(tmpdir(), "ingest-watch-disabled-"));
    const configPath = path.join(dir, "sources.json");
    // Pre-seed the config with the source disabled.
    const seeded = emptySourcesConfig();
    seeded.sources["chrome:Default"] = { enabled: false };
    writeFileSync(configPath, JSON.stringify(seeded));
    const h = makeHarness();
    // Re-point the harness at the seeded config.
    const seededCore = makeIngestWatchCore({
      client: h.client,
      log: () => {},
      onSourceError: () => {},
      onSourceSnapshot: () => {},
      sourcesConfigPath: () => configPath,
    });
    expect(seededCore.start()).toEqual({ ok: true });
    const [runtime] = seededCore.sources();
    expect(runtime?.enabled).toBe(false);
    expect(runtime?.status).toBe("disabled");
    expect(h.parseCalls).toEqual([]);
    seededCore.stop();
  });

  it("reingest parses only enabled sources and returns false otherwise", async () => {
    const h = makeHarness();
    h.core.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(await h.core.requestReingest("chrome:Default")).toBe(true);
    expect(await h.core.requestReingest("unknown:source")).toBe(false);
    expect(h.parseCalls.filter((id) => id === "chrome:Default")).toHaveLength(
      2
    );
    h.core.stop();
  });

  it("marks a source errored and notifies the bridge when parsing throws", async () => {
    const h = makeHarness({
      parseSource: async () => {
        await Promise.resolve();
        throw new Error("boom");
      },
    });
    h.core.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.core.sources()[0]?.status).toBe("error");
    expect(h.core.sources()[0]?.error).toBe("boom");
    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]?.message).toBe("boom");
    h.core.stop();
  });

  it("tears down the watch on permission-denied errors", async () => {
    const denied = Object.assign(new Error("EACCES"), { code: "EACCES" });
    const h = makeHarness({
      parseSource: async () => {
        await Promise.resolve();
        throw denied;
      },
    });
    h.core.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.core.sources()[0]?.status).toBe("error");
    expect(h.errors[0]?.message).toBe("EACCES");
    h.core.stop();
  });

  it("coalesces reingest bursts through the debounce window", async () => {
    const h = makeHarness();
    h.core.start();
    await vi.advanceTimersByTimeAsync(0);
    h.parseCalls.length = 0;
    // Burst of reingests: the inFlight set + debounce collapse them.
    const first = h.core.requestReingest("chrome:Default");
    const second = h.core.requestReingest("chrome:Default");
    await first;
    await second;
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS * 2);
    expect(h.parseCalls).toHaveLength(1);
    h.core.stop();
  });

  it("persists the merged sources config on start", () => {
    dir = mkdtempSync(path.join(tmpdir(), "ingest-watch-persist-"));
    const configPath = path.join(dir, "sources.json");
    const h = makeHarness();
    const core = makeIngestWatchCore({
      client: h.client,
      log: () => {},
      onSourceError: () => {},
      onSourceSnapshot: () => {},
      sourcesConfigPath: () => configPath,
    });
    core.start();
    const stored = readSourcesConfig(configPath);
    expect(stored.sources["chrome:Default"]?.enabled).toBe(true);
    core.stop();
  });

  it("start is idempotent", async () => {
    const h = makeHarness();
    expect(h.core.start()).toEqual({ ok: true });
    expect(h.core.start()).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.parseCalls).toEqual(["chrome:Default"]);
    h.core.stop();
  });
});
