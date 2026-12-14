// Capture IPC surface: the capture:// protocol handler (async blob read)
// plus the renderer-facing cover, favicon, and image capture channels.
import { blobResponseAsync } from "@bookmark/server-core/capture-store";
import { Option, Schema } from "effect";
import { protocol } from "electron";

import type { CaptureManager, CaptureRequest } from "./capture-manager";
import { ICON_BYTE_CAP } from "./capture-manager";
import type { CoverResolver, ResolvedCover } from "./cover-resolver";
import type { FaviconResolver, ResolveFaviconInput } from "./favicon-resolver";
import { handleAuthorized } from "./ipc-auth";
import type { GetMainWindow } from "./ipc-auth";
import { IPC_CHANNELS } from "./ipc-channels";
import { isWebUrl } from "./safe-fetch";

const CAPTURE_PROTOCOL = "capture";

interface CapturesIpcDeps {
  readonly capturesDir: string;
  readonly faviconResolver: FaviconResolver;
  readonly getMainWindow: GetMainWindow;
  readonly manager: CaptureManager;
  readonly resolver: CoverResolver;
}

const FaviconPayloadSchema = Schema.Struct({
  host: Schema.String,
  logoUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  pageUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const decodeString = Schema.decodeUnknownOption(Schema.String);
const decodeFaviconPayload = Schema.decodeUnknownOption(FaviconPayloadSchema);

const webUrlPayload = (payload: unknown): string | null => {
  const decoded = Option.getOrNull(decodeString(payload));
  return decoded !== null && isWebUrl(decoded) ? decoded : null;
};

const faviconPayload = (payload: unknown): ResolveFaviconInput | null => {
  const decoded = Option.getOrNull(decodeFaviconPayload(payload));
  if (decoded === null || decoded.host.trim() === "") {
    return null;
  }
  return {
    host: decoded.host,
    logoUrl: decoded.logoUrl ?? null,
    pageUrl: decoded.pageUrl ?? null,
  };
};

export const registerCapturesIpc = (deps: CapturesIpcDeps): void => {
  const { capturesDir, faviconResolver, getMainWindow, manager, resolver } =
    deps;

  protocol.handle(
    CAPTURE_PROTOCOL,
    (request: GlobalRequest): Promise<Response> =>
      blobResponseAsync(request.url, capturesDir)
  );

  handleAuthorized(
    IPC_CHANNELS.resolveCover,
    getMainWindow,
    (_event, payload): Promise<ResolvedCover | null> => {
      const pageUrl = webUrlPayload(payload);
      return pageUrl === null
        ? Promise.resolve(null)
        : resolver.resolveCover(pageUrl);
    }
  );

  handleAuthorized(
    IPC_CHANNELS.resolveFavicon,
    getMainWindow,
    (_event, payload): Promise<string | null> => {
      const input = faviconPayload(payload);
      return input === null
        ? Promise.resolve(null)
        : faviconResolver.resolveFavicon(input);
    }
  );

  handleAuthorized(
    IPC_CHANNELS.captureImage,
    getMainWindow,
    async (_event, payload): Promise<string | null> => {
      const remoteUrl = webUrlPayload(payload);
      if (remoteUrl === null) {
        return null;
      }
      const request: CaptureRequest = {
        byteCap: ICON_BYTE_CAP,
        kind: "icon",
        remoteUrl,
      };
      // The icon pipeline keeps its bare-ref shape; dims are cover-only.
      const captured = await manager.capture(request);
      return captured?.ref ?? null;
    }
  );
};
