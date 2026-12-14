// Wall measurement hooks: one ResizeObserver tracks card heights (id →
// border-box height) and one tracks the wall container width. Measurements
// feed the pure layoutWall; unmeasured cards lay out at its estimate until
// the observer corrects them.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Ref, RefObject } from "react";

interface CardHeights {
  readonly heights: ReadonlyMap<string, number>;
  /** Ref callback factory: `ref={observe(rowId)}` on each card slot. */
  readonly observe: (id: string) => Ref<HTMLDivElement>;
}

export const useCardHeights = (
  validIds?: ReadonlyMap<string, unknown>
): CardHeights => {
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(
    () => new Map()
  );
  const idByElement = useRef(new Map<Element, string>());
  const elementById = useRef(new Map<string, Element>());
  const callbacks = useRef(new Map<string, Ref<HTMLDivElement>>());
  const observerRef = useRef<ResizeObserver | null>(null);
  const validIdsRef = useRef(validIds);

  useEffect(() => {
    validIdsRef.current = validIds;
    if (validIds === undefined) {
      return;
    }
    setHeights((previous) => {
      let pruned = false;
      for (const id of previous.keys()) {
        if (!validIds.has(id)) {
          pruned = true;
          break;
        }
      }
      if (!pruned) {
        return previous;
      }
      const next = new Map<string, number>();
      for (const [id, height] of previous) {
        if (validIds.has(id)) {
          next.set(id, height);
        }
      }
      return next;
    });
  }, [validIds]);

  // The observer lives in an effect (not render-body lazy init): StrictMode's
  // simulated unmount nulls it and refs never re-attach, so a render-time
  // observer stays dead after the first commit (measured live 2026-11-17).
  // The effect re-subscribes on the StrictMode re-run.
  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      setHeights((previous) => {
        const next = new Map(previous);
        let changed = false;
        for (const entry of entries) {
          const id = idByElement.current.get(entry.target);
          if (id === undefined) {
            continue;
          }
          const [box] = entry.borderBoxSize;
          const height =
            box === undefined ? entry.contentRect.height : box.blockSize;
          if (next.get(id) === height) {
            continue;
          }
          next.set(id, height);
          changed = true;
        }
        return changed ? next : previous;
      });
    });
    for (const element of elementById.current.values()) {
      observer.observe(element);
    }
    observerRef.current = observer;
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, []);

  // Stable per-id callbacks: a fresh closure per render would re-run
  // React's detach/attach cycle every time and re-fire the observer.
  const observe = useCallback((id: string): Ref<HTMLDivElement> => {
    const cached = callbacks.current.get(id);
    if (cached !== undefined) {
      return cached;
    }
    const callback = (element: HTMLDivElement | null): void => {
      const observer = observerRef.current;
      const observed = elementById.current.get(id);
      if (observed !== undefined && observed !== element) {
        observer?.unobserve(observed);
        idByElement.current.delete(observed);
      }
      if (element === null) {
        elementById.current.delete(id);
        callbacks.current.delete(id);
        const currentValid = validIdsRef.current;
        if (currentValid === undefined || !currentValid.has(id)) {
          setHeights((previous) => {
            if (!previous.has(id)) {
              return previous;
            }
            const next = new Map(previous);
            next.delete(id);
            return next;
          });
        }
        return;
      }
      idByElement.current.set(element, id);
      elementById.current.set(id, element);
      observer?.observe(element);
    };
    callbacks.current.set(id, callback);
    return callback;
  }, []);

  return { heights, observe };
};

interface ContainerMeasure {
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly width: number;
}

export const useContainerWidth = (): ContainerMeasure => {
  const [width, setWidth] = useState(0);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const [entry] = entries;
      if (entry === undefined) {
        return;
      }
      const [box] = entry.borderBoxSize;
      setWidth(box === undefined ? entry.contentRect.width : box.inlineSize);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { ref, width };
};
