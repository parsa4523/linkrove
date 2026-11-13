// Page-metadata loader: asks the main process (via the IPC bridge) to fetch
// + extract a bookmark URL's page metadata (title/description/image/logo).
// Results and in-flight requests are module-cached so a grid of many cards
// dedupes; a tiny task queue caps concurrent fetches. Plain-browser dev
// (bridge stub) resolves null and cards fall back to their gradient art.
// SQLite persistence lives in the main process (page_metadata, 7-day TTL).
import type { PageMetadata } from "@bookmark/extension-protocol";
import { useEffect, useState } from "react";

import { bookmarkBridge } from "../../../lib/bridge";

const MAX_CONCURRENT = 6;

const cache = new Map<string, PageMetadata | null>();
const inFlight = new Map<string, Promise<PageMetadata | null>>();
const queue: (() => void)[] = [];
let active = 0;

const startNext = (): void => {
  if (active >= MAX_CONCURRENT) {
    return;
  }
  const next = queue.shift();
  if (next === undefined) {
    return;
  }
  // Fire-and-forget queue drain; its result is handled inside the thunk.
  // oxlint-disable-next-line callback-return
  void next();
};

const fetchAndCache = async (url: string): Promise<PageMetadata | null> => {
  active += 1;
  try {
    const metadata = await bookmarkBridge().fetchPageMetadata(url);
    cache.set(url, metadata);
    return metadata;
  } catch {
    cache.set(url, null);
    return null;
  } finally {
    active -= 1;
    startNext();
  }
};

/** fetchAndCache + inFlight cleanup once settled. */
const trackFetch = async (url: string): Promise<PageMetadata | null> => {
  try {
    return await fetchAndCache(url);
  } finally {
    inFlight.delete(url);
  }
};

const loadPageMetadata = (url: string): Promise<PageMetadata | null> => {
  const cached = cache.get(url);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }
  const pending = inFlight.get(url);
  if (pending !== undefined) {
    return pending;
  }
  if (active >= MAX_CONCURRENT) {
    // Deferred behind the queue; the executor only schedules, never awaits.
    // oxlint-disable-next-line avoid-new
    const deferred = new Promise<PageMetadata | null>((resolve) => {
      queue.push(async () => {
        resolve(await fetchAndCache(url));
      });
    });
    inFlight.set(url, deferred);
    return deferred;
  }
  const promise = trackFetch(url);
  inFlight.set(url, promise);
  return promise;
};

/** Resolves the URL's page metadata (null while loading / offline / none). */
export const usePageMetadata = (url: string | null): PageMetadata | null => {
  const [metadata, setMetadata] = useState<PageMetadata | null>(() =>
    url === null ? null : (cache.get(url) ?? null)
  );

  useEffect(() => {
    if (url === null) {
      setMetadata(null);
      return;
    }
    const cached = cache.get(url);
    if (cached !== undefined) {
      setMetadata(cached);
      return;
    }
    let cancelled = false;
    const apply = async (): Promise<void> => {
      const resolved = await loadPageMetadata(url);
      if (cancelled === false) {
        setMetadata(resolved);
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [url]);

  return metadata;
};
