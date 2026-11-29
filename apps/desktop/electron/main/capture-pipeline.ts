import type { PageMetadata } from "@bookmark/extension-protocol";
import type { CaptureStore } from "@bookmark/server-core/capture-store";
import type { AppServices } from "@bookmark/server-core/layers";
import type { SqlClient } from "@bookmark/server-core/sql";
// Capture pipeline construction: manager + screenshotter + cover/favicon
// resolvers, built once for the app and handed to both captures-ipc and the
// core IPC handlers. Ownership of the hidden shot window lives here — it is
// dropped with the app via the will-quit finalizer.
import { Effect, Semaphore } from "effect";
import type { ManagedRuntime } from "effect";
import { app } from "electron";

import { fetchImageBytes } from "./capture-fetch";
import { makeCaptureManager } from "./capture-manager";
import type { CaptureManager } from "./capture-manager";
import { makeCoverResolver, metadataForUrl } from "./cover-resolver";
import type { CoverResolver } from "./cover-resolver";
import { makeFaviconResolver } from "./favicon-resolver";
import type { FaviconResolver } from "./favicon-resolver";
import { makeScreenshotter } from "./screenshot";
import type { Screenshotter } from "./screenshot";

export interface CapturePipeline {
  readonly faviconResolver: FaviconResolver;
  readonly manager: CaptureManager;
  readonly metadata: (pageUrl: string) => Promise<PageMetadata | null>;
  readonly resolver: CoverResolver;
  readonly screenshotter: Screenshotter;
}

interface CapturePipelineDeps {
  readonly captureStore: CaptureStore["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly sql: SqlClient["Service"];
}

export const makeCapturePipeline = (
  deps: CapturePipelineDeps
): CapturePipeline => {
  const { captureStore, runtime, sql } = deps;
  const metadata = metadataForUrl(runtime, sql);
  const log = (message: string): void => {
    void runtime.runPromise(Effect.logWarning(message));
  };
  const manager = makeCaptureManager({
    fetchBytes: fetchImageBytes,
    log,
    now: Date.now,
    run: runtime.runPromise,
    semaphore: Semaphore.makeUnsafe(4),
    store: captureStore,
  });
  const screenshotter = makeScreenshotter({
    loadTimeoutMs: 20_000,
    settleDelayMs: 1500,
  });
  // The hidden shot window outlives this closure; drop it with the app.
  app.on("will-quit", () => {
    screenshotter.close();
  });
  const resolver = makeCoverResolver({
    log,
    manager,
    metadata,
    now: Date.now,
    run: runtime.runPromise,
    screenshot: screenshotter.screenshot,
    store: captureStore,
  });
  const faviconResolver = makeFaviconResolver({
    log,
    manager,
    metadata,
    now: Date.now,
    run: runtime.runPromise,
    store: captureStore,
  });
  return { faviconResolver, manager, metadata, resolver, screenshotter };
};
