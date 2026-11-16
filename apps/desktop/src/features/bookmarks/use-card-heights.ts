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

export const useCardHeights = (): CardHeights => {
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(
    () => new Map()
  );
  const idByElement = useRef(new Map<Element, string>());
  const elementById = useRef(new Map<string, Element>());
  const callbacks = useRef(new Map<string, Ref<HTMLDivElement>>());
  // Lazy init (not in an effect): slot refs attach before effects run, so
  // the observer must exist by then.
  const observerRef = useRef<ResizeObserver | null>(null);
  if (observerRef.current === null) {
    observerRef.current = new ResizeObserver((entries) => {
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
  }
  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    },
    []
  );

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
