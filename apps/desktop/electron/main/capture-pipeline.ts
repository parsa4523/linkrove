// Capture pipeline construction: manager + screenshotter + cover/favicon
// resolvers, built once for the app and handed to both captures-ipc and the
// core IPC handlers. Ownership of the hidden shot window lives here — it is
// closed cleanly during shutdown before runtime disposal.
import type { PageMetadata } from "@linkrove/extension-protocol";
import type { CaptureStore } from "@linkrove/server-core/capture-store";
import type { AppServices } from "@linkrove/server-core/layers";
import type { SqlClient } from "@linkrove/server-core/sql";
import { Effect, Semaphore } from "effect";
import type { ManagedRuntime } from "effect";

import { fetchImageBytes } from "./capture-fetch";
import { makeCaptureManager } from "./capture-manager";
import type { CaptureManager } from "./capture-manager";
import { makeCoverResolver } from "./cover-resolver";
import type { CoverResolver } from "./cover-resolver";
import { makeFaviconResolver } from "./favicon-resolver";
import type { FaviconResolver } from "./favicon-resolver";
import { metadataForUrl } from "./page-metadata";
import { makeScreenshotter } from "./screenshot";
import type { Screenshotter } from "./screenshot";

export interface CapturePipeline {
  readonly close: () => void;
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

const ignoreRejection = async (promise: Promise<unknown>): Promise<void> => {
  try {
    await promise;
  } catch {
    // Best-effort fire-and-forget log during shutdown.
  }
};

export const makeCapturePipeline = (
  deps: CapturePipelineDeps
): CapturePipeline => {
  const { captureStore, runtime, sql } = deps;
  const metadata = metadataForUrl(runtime, sql);
  const log = (message: string): void => {
    void ignoreRejection(runtime.runPromise(Effect.logWarning(message)));
  };
  const manager = makeCaptureManager({
    fetchBytes: fetchImageBytes,
    getFailureKind: (remoteUrl) =>
      sql
        .imageCaptureGet(remoteUrl)
        .pipe(Effect.map((row) => row?.kind ?? null)),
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
  return {
    close: () => {
      screenshotter.close();
    },
    faviconResolver,
    manager,
    metadata,
    resolver,
    screenshotter,
  };
};
