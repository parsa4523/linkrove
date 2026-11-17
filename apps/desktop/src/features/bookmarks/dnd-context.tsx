// Drag & drop for the whole app surface (sidebar tree + masonry wall). Drop
// decision tree:
//   - tree collection/root rows -> onMoveNode(nodeId, collectionId|null)
//   - collection-kind cards     -> 30/40/30 zone (into / before / after)
//   - plain cards               -> live preview: the wall host splices the
//                                  session order on dragOver, and the drop
//                                  commits once through commitIntent
// Plan math lives in move-rules.ts; this shell only translates events.
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type {
  CollisionDetection,
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { createContext, useContext, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { DragCardClone, WallRegistrationProvider } from "./dnd-wall";
import type { DragCardData, WallDragHost, WallRegistration } from "./dnd-wall";
import type { ReorderIntent } from "./move-rules";
import { collectionCardZone } from "./move-rules";

/** Data attached to every draggable/droppable; tree ids are `collection:`-prefixed. */
export interface DndPayload {
  readonly kind?: string;
  readonly index?: number;
  readonly nodeId: string;
  readonly title?: string;
  readonly type: "card" | "collection" | "root";
  readonly url?: string | null;
}

/** Droppable id for a sidebar tree collection row (avoids card-id collisions). */
export const collectionDroppableId = (collectionId: string): string =>
  `collection:${collectionId}`;

/** Droppable id of the tree root ("All bookmarks") row. */
export const ROOT_DROPPABLE_ID = "collection:root";

export type DndEdge = "after" | "before" | "into-over" | null;

interface DndEdgeContextValue {
  readonly edgeFor: (rowId: string) => DndEdge;
}

const DndEdgeContext = createContext<DndEdgeContextValue>({
  edgeFor: () => null,
});

/** Insertion-ring state for the hovered card during an active drag. */
export const useDndEdge = (rowId: string): DndEdge =>
  useContext(DndEdgeContext).edgeFor(rowId);

interface ActiveDrag {
  readonly id: string;
  readonly payload: DndPayload;
}

/** pointerWithin over gaps, closestCenter for keyboard / non-pointer drags. */
const pointerOrClosest: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  return pointerCollisions.length > 0 ? pointerCollisions : closestCenter(args);
};

/** Narrows dnd-kit's Record<string, any> drag data into a DndPayload. */
const payloadOf = (data: unknown): DndPayload | null => {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  const record = data as Record<string, unknown>;
  const { nodeId } = record;
  if (typeof nodeId !== "string") {
    return null;
  }
  const { type } = record;
  return {
    index: typeof record.index === "number" ? record.index : undefined,
    kind: typeof record.kind === "string" ? record.kind : undefined,
    nodeId,
    title: typeof record.title === "string" ? record.title : undefined,
    type: type === "collection" || type === "root" ? type : "card",
    url: typeof record.url === "string" ? record.url : null,
  };
};

/** Live pointer Y (activator + delta); null for keyboard-driven drags. */
const pointerYOf = (event: DragOverEvent | DragEndEvent): number | null => {
  const activator = event.activatorEvent as { clientY?: unknown };
  const y0 = activator?.clientY;
  if (typeof y0 !== "number") {
    return null;
  }
  return y0 + event.delta.y;
};

/** Collection-card zone / plain-card edge for one drop position. */
const dropIntentOf = (
  activePayload: DndPayload,
  overPayload: DndPayload,
  overRect: { readonly height: number; readonly top: number },
  pointerY: number | null
): { readonly edge: "after" | "before" | "into-over" } => {
  if (overPayload.kind === "collection") {
    if (pointerY === null) {
      return { edge: "into-over" };
    }
    const ratio = (pointerY - overRect.top) / overRect.height;
    const zone = collectionCardZone(ratio);
    return { edge: zone === "into" ? "into-over" : zone };
  }
  if (pointerY !== null) {
    return {
      edge: pointerY < overRect.top + overRect.height / 2 ? "before" : "after",
    };
  }
  // Keyboard: moving up targets before, moving down targets after.
  return {
    edge:
      (overPayload.index ?? 0) < (activePayload.index ?? 0)
        ? "before"
        : "after",
  };
};

interface BookmarkDndContextProps {
  readonly children: ReactNode;
  readonly onMoveNode: (nodeId: string, collectionId: string | null) => void;
  readonly onReorder: (intent: ReorderIntent) => void;
}

/** Wall facts the drag events need; written by the grid via registration. */
interface WallState {
  cardDataOf: ((nodeId: string) => DragCardData | null) | null;
  columnWidth: number | null;
  host: WallDragHost | null;
}

export const BookmarkDndContext = ({
  children,
  onMoveNode,
  onReorder,
}: BookmarkDndContextProps) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );
  const [active, setActive] = useState<ActiveDrag | null>(null);
  const [edge, setEdge] = useState<{
    readonly edge: "after" | "before" | "into-over";
    readonly id: string;
  } | null>(null);
  const wallRef = useRef<WallState>({
    cardDataOf: null,
    columnWidth: null,
    host: null,
  });
  // Whether a wall host existed when this drag started; the dragEnd
  // edge-intent fallback fires only for drags that never saw one (list view).
  const hostWasAttachedRef = useRef<boolean>(false);

  const registration = useMemo<WallRegistration>(
    () => ({
      registerCardDataOf: (
        fn: ((nodeId: string) => DragCardData | null) | null
      ): void => {
        wallRef.current.cardDataOf = fn;
      },
      registerColumnWidth: (width: number | null): void => {
        wallRef.current.columnWidth = width;
      },
      registerHost: (host: WallDragHost | null): void => {
        wallRef.current.host = host;
      },
    }),
    []
  );

  const edgeFor = useMemo(
    () =>
      (rowId: string): DndEdge =>
        edge?.id === rowId ? edge.edge : null,
    [edge]
  );
  const edgeContext = useMemo(() => ({ edgeFor }), [edgeFor]);

  const clearDrag = (): void => {
    setActive(null);
    setEdge(null);
  };

  const handleDragStart = (event: DragStartEvent): void => {
    const payload = payloadOf(event.active.data.current);
    if (payload === null) {
      return;
    }
    setActive({ id: String(event.active.id), payload });
    if (payload.type === "card") {
      wallRef.current.host?.begin(payload.nodeId);
      hostWasAttachedRef.current = wallRef.current.host !== null;
    }
  };

  const handleDragOver = (event: DragOverEvent): void => {
    if (active === null) {
      return;
    }
    const { over } = event;
    const overPayload = payloadOf(over?.data.current);
    if (over === null || overPayload === null) {
      setEdge(null);
      return;
    }
    // Plain-card pairs: the moving gap replaces the insertion ring.
    const { host } = wallRef.current;
    const draggedId = active.payload.nodeId;
    if (
      host !== null &&
      active.payload.type === "card" &&
      overPayload.type === "card" &&
      overPayload.nodeId !== draggedId
    ) {
      host.moveTo(overPayload.nodeId);
      setEdge(null);
      return;
    }
    const { edge: nextEdge } = dropIntentOf(
      active.payload,
      overPayload,
      over.rect,
      pointerYOf(event)
    );
    setEdge((previous) =>
      previous?.edge === nextEdge && previous.id === String(over.id)
        ? previous
        : { edge: nextEdge, id: String(over.id) }
    );
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    const current = active;
    const { host } = wallRef.current;
    let committed = false;
    // One commit site: the intent is read from the host's final arrangement
    // and dispatched once; committed flips only after the callback returns.
    const dispatchCommit = (draggedId: string): void => {
      const intent = host?.commitIntent(draggedId) ?? null;
      if (intent !== null) {
        onReorder({
          draggedId: intent.draggedId,
          hoverId: intent.hoverId,
          placeBefore: intent.placeBefore,
        });
        // Flag set only after onReorder returns: a throwing callback reverts
        // the wall instead of stranding a preview.
        committed = true;
      }
    };
    try {
      if (current === null) {
        return;
      }
      const { over } = event;
      const overPayload = payloadOf(over?.data.current);
      if (over === null || overPayload === null) {
        return;
      }
      const draggedId = current.payload.nodeId;
      // Tree rows: move into the collection (null = root); dropping a collection row
      // hover on itself is a no-op.
      if (overPayload.type === "collection" || overPayload.type === "root") {
        if (draggedId !== overPayload.nodeId) {
          onMoveNode(
            draggedId,
            overPayload.type === "root" ? null : overPayload.nodeId
          );
        }
        return;
      }
      if (overPayload.nodeId === draggedId) {
        // Release inside the moving gap: the pointer sits on the dragged
        // card's own reflowed slot, and an open preview IS the drop intent
        // (springboard semantics). A pristine session yields null and the
        // finally discards, so pickup-plus-putback still reverts.
        dispatchCommit(draggedId);
        return;
      }
      const { edge: intentEdge } = dropIntentOf(
        current.payload,
        overPayload,
        over.rect,
        pointerYOf(event)
      );
      if (overPayload.kind === "collection" && intentEdge === "into-over") {
        onMoveNode(draggedId, overPayload.nodeId);
        return;
      }
      if (!hostWasAttachedRef.current) {
        // No wall host ever attached (list-view drags): fall back to edge intent.
        onReorder({
          draggedId,
          hoverId: overPayload.nodeId,
          placeBefore: intentEdge === "before",
        });
        return;
      }
      dispatchCommit(draggedId);
    } finally {
      clearDrag();
      if (!committed) {
        wallRef.current.host?.discard();
      }
    }
  };

  const handleDragCancel = (): void => {
    wallRef.current.host?.discard();
    clearDrag();
  };

  const activeData =
    active === null || wallRef.current.cardDataOf === null
      ? null
      : wallRef.current.cardDataOf(active.payload.nodeId);

  return (
    <DndContext
      collisionDetection={pointerOrClosest}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragStart={handleDragStart}
      sensors={sensors}
    >
      <DndEdgeContext.Provider value={edgeContext}>
        <WallRegistrationProvider value={registration}>
          {children}
        </WallRegistrationProvider>
        <DragOverlay dropAnimation={null}>
          {active === null || activeData === null ? null : (
            <DragCardClone
              cardData={activeData}
              width={wallRef.current.columnWidth ?? 280}
            />
          )}
        </DragOverlay>
      </DndEdgeContext.Provider>
    </DndContext>
  );
};
