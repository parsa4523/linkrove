// Cover/favicon ref loaders over the capture IPC bridge. Module-level
// caches keyed by source URL: refs and nulls (failures) both cache for the
// session, so at most one ask per source per launch; in-flight maps dedupe
// concurrent asks. No queue — the main process Semaphore(4) owns throttling.
// Plain-browser dev (bridge stub) resolves null forever.
import { useEffect, useState } from "react";

import { bookmarkBridge } from "../../../lib/bridge";

const coverCache = new Map<string, string | null>();
const coverInFlight = new Map<string, Promise<string | null>>();
const imageCache = new Map<string, string | null>();
const imageInFlight = new Map<string, Promise<string | null>>();

/** Cached-or-dedupe-or-fetch; nulls cache for the session. */
const loadRef = (
  cache: Map<string, string | null>,
  inFlight: Map<string, Promise<string | null>>,
  key: string,
  load: (key: string) => Promise<string | null>
): Promise<string | null> => {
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
      const ref = await load(key);
      cache.set(key, ref);
      return ref;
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

const resolveCoverRef = (pageUrl: string): Promise<string | null> =>
  loadRef(coverCache, coverInFlight, pageUrl, async (url) => {
    const resolved = await bookmarkBridge().resolveCover(url);
    return resolved?.ref ?? null;
  });

const captureImageRef = (remoteUrl: string): Promise<string | null> =>
  loadRef(imageCache, imageInFlight, remoteUrl, (url) =>
    bookmarkBridge().captureImage(url)
  );

/** Refs for one page's cover (null while loading / offline / none). */
export const useCover = (pageUrl: string | null): string | null => {
  const [ref, setRef] = useState<string | null>(() =>
    pageUrl === null ? null : (coverCache.get(pageUrl) ?? null)
  );

  useEffect(() => {
    if (pageUrl === null) {
      setRef(null);
      return;
    }
    const cached = coverCache.get(pageUrl);
    if (cached !== undefined) {
      setRef(cached);
      return;
    }
    let cancelled = false;
    const apply = async (): Promise<void> => {
      const resolved = await resolveCoverRef(pageUrl);
      if (cancelled === false) {
        setRef(resolved);
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [pageUrl]);

  return ref;
};

/** Refs for one remote image (favicon/logo capture, phase 2). */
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
