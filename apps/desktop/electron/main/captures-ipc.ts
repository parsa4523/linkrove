// Capture IPC surface: the capture:// protocol handler (a pure function of
// the request URL) plus the two renderer-facing channels.
import { blobResponse } from "@bookmark/server-core/capture-store";
import { ipcMain, protocol } from "electron";

import type { CaptureManager, CaptureRequest } from "./capture-manager";
import { ICON_BYTE_CAP } from "./capture-manager";
import type { CoverResolver } from "./cover-resolver";
import { IPC_CHANNELS } from "./ipc-channels";
import { isWebUrl } from "./page-metadata";

export const CAPTURE_CHANNELS = {
  captureImage: IPC_CHANNELS.captureImage,
  captureProtocol: "capture",
  resolveCover: IPC_CHANNELS.resolveCover,
} as const;

interface CapturesIpcDeps {
  readonly capturesDir: string;
  readonly manager: CaptureManager;
  readonly resolver: CoverResolver;
}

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
      // The icon pipeline keeps its bare-ref shape; dims are cover-only.
      const capture = async (): Promise<string | null> => {
        const captured = await manager.capture(request);
        return captured?.ref ?? null;
      };
      return capture();
    }
  );
};
