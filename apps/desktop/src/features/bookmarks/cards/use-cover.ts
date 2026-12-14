// Cover/favicon ref loaders over the capture IPC bridge. Refs and nulls
// both cache for the session; the main process semaphore owns throttling.
import { useEffect } from "react";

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
  faviconContexts.delete(host);
  return bookmarkBridge().resolveFavicon(input);
});

export const useCover = covers.use;

export const useCapturedImage = images.use;

export const useCapturedImageState = images.useState;

export const useFaviconState = (
  input: ResolveFaviconRequest | null
): ResourceState<string> => {
  const host = input === null || input.host === "" ? null : input.host;
  const logoUrl = input?.logoUrl ?? null;
  const pageUrl = input?.pageUrl ?? null;

  // Populate lookup metadata in an effect before favicons.useState's effect fires.
  useEffect(() => {
    if (host !== null) {
      faviconContexts.set(host, { host, logoUrl, pageUrl });
    }
  }, [host, logoUrl, pageUrl]);

  return favicons.useState(host);
};
