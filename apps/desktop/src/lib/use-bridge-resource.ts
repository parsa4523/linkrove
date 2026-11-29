// Generic cached-bridge-resource: one mechanism for the renderer's
// cache + in-flight dedupe + optional concurrency-capped IPC loaders and
// their React hooks (covers, captured images, page metadata). Nulls cache
// like values; errors degrade to null. Plain-browser dev (bridge stub)
// resolves null and cards fall back to their own art.
import { useEffect, useState } from "react";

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

export const createCachedResource = <T>(
  load: (key: string) => Promise<T | null>,
  options: { readonly maxConcurrent?: number } = {}
): CachedResource<T> => {
  const cache = new Map<string, T | null>();
  const inFlight = new Map<string, Promise<T | null>>();
  const { maxConcurrent } = options;
  const queue: (() => void)[] = [];
  let active = 0;

  const startNext = (): void => {
    const next = queue.shift();
    if (next !== undefined) {
      // Slot handoff: the queued fetch resumes inside its own runFetch.
      return next();
    }
  };

  const runFetch = async (key: string): Promise<T | null> => {
    // Await a queue slot when a cap is set and the workers are busy.
    // oxlint-disable-next-line promise/avoid-new -- slot handoff is the queue
    await new Promise<void>((resolve) => {
      if (maxConcurrent === undefined) {
        resolve();
        return;
      }
      if (active < maxConcurrent) {
        resolve();
        return;
      }
      queue.push(resolve);
    });
    active += 1;
    try {
      const resolved = await load(key);
      cache.set(key, resolved);
      return resolved;
    } catch {
      cache.set(key, null);
      return null;
    } finally {
      active -= 1;
      startNext();
    }
  };

  const loader = (key: string): Promise<T | null> => {
    const cached = cache.get(key);
    if (cached !== undefined) {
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
        setState({ loading: false, value: null });
        return;
      }
      if (cache.has(key)) {
        setState({ loading: false, value: cache.get(key) ?? null });
        return;
      }
      setState({ loading: true, value: null });
      let cancelled = false;
      const apply = async (): Promise<void> => {
        const resolved = await loader(key);
        if (cancelled === false) {
          setState({ loading: false, value: resolved });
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
