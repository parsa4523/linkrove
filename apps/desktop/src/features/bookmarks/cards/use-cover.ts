// Cover/favicon ref loaders over the capture IPC bridge. Refs and nulls
// both cache for the session; the main process semaphore owns throttling.
import { bookmarkBridge } from "../../../lib/bridge";
import type { ResolvedCover, ResolveFaviconRequest } from "../../../lib/bridge";
import { createCachedResource } from "../../../lib/use-bridge-resource";
import type { ResourceState } from "../../../lib/use-bridge-resource";

const covers = createCachedResource<ResolvedCover>((pageUrl) =>
  bookmarkBridge().resolveCover(pageUrl)
);

const images = createCachedResource<string>((remoteUrl) =>
  bookmarkBridge().captureImage(remoteUrl)
);

const faviconContexts = new Map<string, ResolveFaviconRequest>();

const favicons = createCachedResource<string>((host) => {
  const input = faviconContexts.get(host) ?? { host };
  return bookmarkBridge().resolveFavicon(input);
});

export const useCover = covers.use;

export const useCapturedImage = images.use;

export const useFaviconState = (
  input: ResolveFaviconRequest | null
): ResourceState<string> => {
  const key = input === null || input.host === "" ? null : input.host;
  if (key !== null && input !== null) {
    faviconContexts.set(key, input);
  }
  return favicons.useState(key);
};
