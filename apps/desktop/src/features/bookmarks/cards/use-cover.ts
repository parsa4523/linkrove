// Cover/favicon ref loaders over the capture IPC bridge. Refs and nulls
// both cache for the session; the main process semaphore owns throttling.
import { useEffect, useState } from "react";

import { bookmarkBridge } from "../../../lib/bridge";
import type { ResolvedCover } from "../../../lib/bridge";

const coverCache = new Map<string, ResolvedCover | null>();
const coverInFlight = new Map<string, Promise<ResolvedCover | null>>();
const imageCache = new Map<string, string | null>();
const imageInFlight = new Map<string, Promise<string | null>>();

const loadRef = <T>(
  cache: Map<string, T | null>,
  inFlight: Map<string, Promise<T | null>>,
  key: string,
  load: (key: string) => Promise<T | null>
): Promise<T | null> => {
  const cached = cache.get(key);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }
  const pending = inFlight.get(key);
  if (pending !== undefined) {
    return pending;
  }
  const promise = (async () => {
    try {
      const resolved = await load(key);
      cache.set(key, resolved);
      return resolved;
    } catch {
      cache.set(key, null);
      return null;
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, promise);
  return promise;
};

const resolveCoverRef = (pageUrl: string): Promise<ResolvedCover | null> =>
  loadRef(coverCache, coverInFlight, pageUrl, (url) =>
    bookmarkBridge().resolveCover(url)
  );

const captureImageRef = (remoteUrl: string): Promise<string | null> =>
  loadRef(imageCache, imageInFlight, remoteUrl, (url) =>
    bookmarkBridge().captureImage(url)
  );

export const useCover = (pageUrl: string | null): ResolvedCover | null => {
  const [resolved, setResolved] = useState<ResolvedCover | null>(() =>
    pageUrl === null ? null : (coverCache.get(pageUrl) ?? null)
  );

  useEffect(() => {
    if (pageUrl === null) {
      setResolved(null);
      return;
    }
    const cached = coverCache.get(pageUrl);
    if (cached !== undefined) {
      setResolved(cached);
      return;
    }
    let cancelled = false;
    const apply = async (): Promise<void> => {
      const loaded = await resolveCoverRef(pageUrl);
      if (cancelled === false) {
        setResolved(loaded);
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [pageUrl]);

  return resolved;
};

export const useCapturedImage = (remoteUrl: string | null): string | null => {
  const [ref, setRef] = useState<string | null>(() =>
    remoteUrl === null ? null : (imageCache.get(remoteUrl) ?? null)
  );

  useEffect(() => {
    if (remoteUrl === null) {
      setRef(null);
      return;
    }
    const cached = imageCache.get(remoteUrl);
    if (cached !== undefined) {
      setRef(cached);
      return;
    }
    let cancelled = false;
    const apply = async (): Promise<void> => {
      const resolved = await captureImageRef(remoteUrl);
      if (cancelled === false) {
        setRef(resolved);
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [remoteUrl]);

  return ref;
};
