// Cover/favicon ref loaders over the capture IPC bridge. Refs and nulls
// both cache for the session; the main process semaphore owns throttling.
import { bookmarkBridge } from "../../../lib/bridge";
import type { ResolvedCover } from "../../../lib/bridge";
import { createCachedResource } from "../../../lib/use-bridge-resource";

const covers = createCachedResource<ResolvedCover>((pageUrl) =>
  bookmarkBridge().resolveCover(pageUrl)
);

const images = createCachedResource<string>((remoteUrl) =>
  bookmarkBridge().captureImage(remoteUrl)
);

export const useCover = covers.use;

export const useCapturedImage = images.use;
