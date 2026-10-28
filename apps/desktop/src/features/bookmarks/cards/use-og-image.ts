// OG-image loader: asks the main process (via the IPC bridge) to extract a
// bookmark URL's social preview image. Results and in-flight requests are
// module-cached so a grid of many cards dedupes; a tiny task queue caps
// concurrent fetches. Plain-browser dev (bridge stub) resolves null and cards
// fall back to their gradient art.
import { useEffect, useState } from "react";

import { bookmarkBridge } from "../../../lib/bridge";

const MAX_CONCURRENT = 6;

const cache = new Map<string, string | null>();
const inFlight = new Map<string, Promise<string | null>>();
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

const fetchAndCache = async (url: string): Promise<string | null> => {
  active += 1;
  try {
    const image = await bookmarkBridge().fetchOgImage(url);
    cache.set(url, image);
    return image;
  } catch {
    cache.set(url, null);
    return null;
  } finally {
    active -= 1;
    startNext();
  }
};

/** fetchAndCache + inFlight cleanup once settled. */
const trackFetch = async (url: string): Promise<string | null> => {
  try {
    return await fetchAndCache(url);
  } finally {
    inFlight.delete(url);
  }
};

const loadOgImage = (url: string): Promise<string | null> => {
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
    const deferred = new Promise<string | null>((resolve) => {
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

/** Resolves the URL's og:image (null while loading / none found / offline). */
export const useOgImage = (url: string | null): string | null => {
  const [image, setImage] = useState<string | null>(() =>
    url === null ? null : (cache.get(url) ?? null)
  );

  useEffect(() => {
    if (url === null) {
      setImage(null);
      return;
    }
    const cached = cache.get(url);
    if (cached !== undefined) {
      setImage(cached);
      return;
    }
    let cancelled = false;
    const apply = async (): Promise<void> => {
      const resolved = await loadOgImage(url);
      if (cancelled === false) {
        setImage(resolved);
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [url]);

  return image;
};
