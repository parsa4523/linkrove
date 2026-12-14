// Generic cached-bridge-resource: one mechanism for the renderer's LRU
// cache + in-flight dedupe + optional concurrency-capped IPC loaders and
// their React hooks (covers, captured images, page metadata). Resolved values
// (including null) cache up to the LRU cap; transient IPC errors are not
// cached so subsequent mounts can retry. Plain-browser dev (bridge stub)
// resolves null and cards fall back to their own art.
import { useEffect, useState } from "react";

const DEFAULT_MAX_CACHE_ENTRIES = 2000;

export interface ResourceState<T> {
  readonly loading: boolean;
  readonly value: T | null;
}

export interface CachedResource<T> {
  /** Hook: resolves the key's resource (null while loading / absent). */
  readonly use: (key: string | null) => T | null;
  /** Hook: resolves the key's resource along with loading state. */
  readonly useState: (key: string | null) => ResourceState<T>;
}

const sameState = <T>(
  previous: ResourceState<T>,
  loading: boolean,
  value: T | null
): ResourceState<T> =>
  previous.loading === loading && previous.value === value
    ? previous
    : { loading, value };

export const createCachedResource = <T>(
  load: (key: string) => Promise<T | null>,
  options: {
    readonly maxConcurrent?: number;
    readonly maxEntries?: number;
  } = {}
): CachedResource<T> => {
  const cache = new Map<string, T | null>();
  const inFlight = new Map<string, Promise<T | null>>();
  const { maxConcurrent, maxEntries = DEFAULT_MAX_CACHE_ENTRIES } = options;
  const queue: (() => void)[] = [];
  let active = 0;

  const touchCache = (key: string, value: T | null): void => {
    if (cache.has(key)) {
      cache.delete(key);
    }
    cache.set(key, value);
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next();
      if (oldest.done === true) {
        break;
      }
      cache.delete(oldest.value);
    }
  };

  const acquireSlot = (): Promise<void> | null => {
    if (maxConcurrent === undefined) {
      return null;
    }
    if (active < maxConcurrent) {
      active += 1;
      return null;
    }
    // oxlint-disable-next-line promise/avoid-new -- slot handoff is the queue
    return new Promise<void>((resolve) => {
      queue.push(resolve);
    });
  };

  const releaseSlot = (): void => {
    if (maxConcurrent === undefined) {
      return;
    }
    const next = queue.shift();
    if (next !== undefined) {
      // Slot ownership transfers directly to the resumed caller; active stays unchanged.
      next();
      return;
    }
    active -= 1;
  };

  const runFetch = async (key: string): Promise<T | null> => {
    // Acquire synchronously before yielding so concurrent callers respect maxConcurrent.
    const wait = acquireSlot();
    if (wait !== null) {
      await wait;
    }
    try {
      const resolved = await load(key);
      touchCache(key, resolved);
      return resolved;
    } catch {
      // Do not cache transient IPC rejections as null so retries can succeed.
      return null;
    } finally {
      releaseSlot();
    }
  };

  const loader = (key: string): Promise<T | null> => {
    if (cache.has(key)) {
      const cached = cache.get(key) ?? null;
      touchCache(key, cached);
      return Promise.resolve(cached);
    }
    const pending = inFlight.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const promise = runFetch(key);
    inFlight.set(key, promise);
    void (async () => {
      // Bookkeeping after the promise settles; loader must return it sync.
      // The fetch never rejects (runFetch catches), but stay honest.
      try {
        await promise;
      } catch {
        // unreachable
      }
      inFlight.delete(key);
    })();
    return promise;
  };

  const useResourceState = (key: string | null): ResourceState<T> => {
    const [state, setState] = useState<ResourceState<T>>(() => {
      if (key === null) {
        return { loading: false, value: null };
      }
      if (cache.has(key)) {
        return { loading: false, value: cache.get(key) ?? null };
      }
      return { loading: true, value: null };
    });

    useEffect(() => {
      if (key === null) {
        setState((previous) => sameState(previous, false, null));
        return;
      }
      if (cache.has(key)) {
        const cached = cache.get(key) ?? null;
        touchCache(key, cached);
        setState((previous) => sameState(previous, false, cached));
        return;
      }
      setState((previous) => sameState(previous, true, null));
      let cancelled = false;
      const apply = async (): Promise<void> => {
        const resolved = await loader(key);
        if (cancelled === false) {
          setState((previous) => sameState(previous, false, resolved));
        }
      };
      void apply();
      return () => {
        cancelled = true;
      };
    }, [key]);

    return state;
  };

  return {
    use: (key) => useResourceState(key).value,
    useState: useResourceState,
  };
};
