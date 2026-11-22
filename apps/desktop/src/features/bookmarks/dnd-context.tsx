// Drag & drop for the whole app surface (sidebar tree + masonry wall). Drop
// decision tree:
//   - tree collection/root rows -> onMoveNode(nodeId, collectionId|null)
//   - collection-kind cards     -> into (move into the collection)
//   - plain cards               -> not drop targets (manual order is retired)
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
import type { DragCardData, WallRegistration } from "./dnd-wall";

/** Data attached to every draggable/droppable; tree ids are `collection:`-prefixed. */
export interface DndPayload {
  readonly kind?: string;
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

export type DndEdge = "into-over" | null;

interface DndEdgeContextValue {
  readonly edgeFor: (rowId: string) => DndEdge;
}

const DndEdgeContext = createContext<DndEdgeContextValue>({
  edgeFor: () => null,
});

/** Insertion-ring state for the hovered collection card during a drag. */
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
    kind: typeof record.kind === "string" ? record.kind : undefined,
    nodeId,
    title: typeof record.title === "string" ? record.title : undefined,
    type: type === "collection" || type === "root" ? type : "card",
    url: typeof record.url === "string" ? record.url : null,
  };
};

interface BookmarkDndContextProps {
  readonly children: ReactNode;
  readonly onMoveNode: (nodeId: string, collectionId: string | null) => void;
}

/** Wall facts the drag events need; written by the grid via registration. */
interface WallState {
  cardDataOf: ((nodeId: string) => DragCardData | null) | null;
  columnWidth: number | null;
}

export const BookmarkDndContext = ({
  children,
  onMoveNode,
}: BookmarkDndContextProps) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: {
        cancel: ["Escape"],
        end: ["Space"],
        start: ["Space"],
      },
    })
  );
  const [active, setActive] = useState<ActiveDrag | null>(null);
  const [edge, setEdge] = useState<{
    readonly id: string;
    readonly into: boolean;
  } | null>(null);
  const wallRef = useRef<WallState>({
    cardDataOf: null,
    columnWidth: null,
  });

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
    }),
    []
  );

  const edgeFor = useMemo(
    () =>
      (rowId: string): DndEdge =>
        edge?.id === rowId && edge.into ? "into-over" : null,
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
    // Only collection-kind targets keep a drop affordance: the ring.
    const into =
      overPayload.kind === "collection" || overPayload.type !== "card";
    const id = String(over.id);
    setEdge((previous) =>
      previous?.id === id && previous.into === into ? previous : { id, into }
    );
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    const current = active;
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
      // Tree rows and collection-kind cards move into the target (null =
      // root). Dropping on the dragged node itself is a no-op.
      if (
        (overPayload.type === "collection" ||
          overPayload.type === "root" ||
          overPayload.kind === "collection") &&
        draggedId !== overPayload.nodeId
      ) {
        onMoveNode(
          draggedId,
          overPayload.type === "root" ? null : overPayload.nodeId
        );
      }
    } finally {
      clearDrag();
    }
  };

  const handleDragCancel = (): void => {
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
