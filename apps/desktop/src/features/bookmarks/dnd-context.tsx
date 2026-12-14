// Drag & drop for the whole app surface (sidebar tree + masonry wall). Drop
// decision tree:
//   - tree collection/root rows -> onMoveNode(nodeId, collectionId|null)
//   - plain cards               -> not drop targets (manual order is retired)
// Plan math lives in move-rules.ts; this shell only translates events.
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type {
  CollisionDetection,
  DragEndEvent,
  DragStartEvent,
} from "@dnd-kit/core";
import { useMemo, useRef, useState } from "react";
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

/** Droppable id of the tree root ("Library") row. */
export const ROOT_DROPPABLE_ID = "collection:root";

interface ActiveDrag {
  readonly cardData: DragCardData | null;
  readonly id: string;
  readonly payload: DndPayload;
  readonly width: number;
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

const DEFAULT_CLONE_WIDTH = 280;

export const BookmarkDndContext = ({
  children,
  onMoveNode,
}: BookmarkDndContextProps) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      keyboardCodes: {
        cancel: ["Escape"],
        end: ["Space"],
        start: ["Space"],
      },
    })
  );
  const [active, setActive] = useState<ActiveDrag | null>(null);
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

  const handleDragStart = (event: DragStartEvent): void => {
    const payload = payloadOf(event.active.data.current);
    if (payload === null) {
      return;
    }
    setActive({
      cardData: wallRef.current.cardDataOf?.(payload.nodeId) ?? null,
      id: String(event.active.id),
      payload,
      width: wallRef.current.columnWidth ?? DEFAULT_CLONE_WIDTH,
    });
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
      // Tree rows move dragged nodes into the target collection (null = root).
      if (
        (overPayload.type === "collection" || overPayload.type === "root") &&
        draggedId !== overPayload.nodeId
      ) {
        onMoveNode(
          draggedId,
          overPayload.type === "root" ? null : overPayload.nodeId
        );
      }
    } finally {
      setActive(null);
    }
  };

  const handleDragCancel = (): void => {
    setActive(null);
  };

  return (
    <DndContext
      collisionDetection={pointerOrClosest}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
      onDragStart={handleDragStart}
      sensors={sensors}
    >
      <WallRegistrationProvider value={registration}>
        {children}
      </WallRegistrationProvider>
      <DragOverlay dropAnimation={null}>
        {active === null || active.cardData === null ? null : (
          <DragCardClone cardData={active.cardData} width={active.width} />
        )}
      </DragOverlay>
    </DndContext>
  );
};
