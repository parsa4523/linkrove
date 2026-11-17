// Capture IPC surface: the capture:// protocol handler plus the two
// renderer-facing channels. The protocol handler is a pure function of the
// request URL (blobResponse: parse, join path, read bytes — no database
// read, no network); the channel handlers validate payloads and return null
// on invalid input, matching the fetchPageMetadata precedent.
import { blobResponse } from "@bookmark/server-core/capture-store";
import { ipcMain, protocol } from "electron";

import type { CaptureManager, CaptureRequest } from "./capture-manager";
import { ICON_BYTE_CAP } from "./capture-manager";
import type { CoverResolver } from "./cover-resolver";
import { isWebUrl } from "./page-metadata";

/** Channels owned by this module (mirrored in preload/index.ts). */
export const CAPTURE_CHANNELS = {
  captureImage: "bookmark:captureImage",
  captureProtocol: "capture",
  resolveCover: "bookmark:resolveCover",
} as const;

interface CapturesIpcDeps {
  readonly capturesDir: string;
  readonly manager: CaptureManager;
  readonly resolver: CoverResolver;
}

/** string|non-web payload → null (never reject). */
const webUrlPayload = (payload: unknown): string | null =>
  typeof payload === "string" && isWebUrl(payload) ? payload : null;

export const registerCapturesIpc = (deps: CapturesIpcDeps): void => {
  const { capturesDir, manager, resolver } = deps;

  protocol.handle(
    CAPTURE_CHANNELS.captureProtocol,
    (request: GlobalRequest): Response => blobResponse(request.url, capturesDir)
  );

  ipcMain.handle(
    CAPTURE_CHANNELS.resolveCover,
    (_event, payload: unknown): Promise<unknown> =>
      Promise.resolve(
        (() => {
          const pageUrl = webUrlPayload(payload);
          return pageUrl === null ? null : resolver.resolveCover(pageUrl);
        })()
      )
  );

  ipcMain.handle(
    CAPTURE_CHANNELS.captureImage,
    (_event, payload: unknown): Promise<string | null> => {
      const remoteUrl = webUrlPayload(payload);
      if (remoteUrl === null) {
        return Promise.resolve(null);
      }
      const request: CaptureRequest = {
        byteCap: ICON_BYTE_CAP,
        kind: "icon",
        remoteUrl,
      };
      return manager.capture(request);
    }
  );
};
