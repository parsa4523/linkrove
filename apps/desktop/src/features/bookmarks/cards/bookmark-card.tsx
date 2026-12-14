// BookmarkCard: one wall slot (a motion.div springing to its layoutWall
// position via GPU transform x/y) wrapping the real card (CardFace). The slot
// owns the drag ref/listeners and position; the article keeps its own CSS
// hover styles. The dragged card hides via CSS opacity — never motion-managed
// (.wall-slot/.slot-hidden live in index.css). Trashed rows dim + restore and
// opt out of dragging but keep their slot.
import { useDraggable } from "@dnd-kit/core";
import { motion } from "motion/react";
import type { Transition } from "motion/react";
import { memo, useCallback } from "react";
import type { Ref } from "react";

import type { WallSlot } from "../wall-layout";
import { CardFace } from "./bookmark-card-face";
import type { CardSize } from "./card-spec";
import type { CardRow } from "./save-card";

export type { CardRow } from "./save-card";

interface BookmarkCardProps {
  readonly collectionName: string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTagClick?: (tagName: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  /** Called with the slot element for wall height measurement. */
  readonly ref?: Ref<HTMLDivElement>;
  readonly row: CardRow;
  /** Wall slot from layoutWall; absent renders in normal flow. */
  readonly slot?: WallSlot;
  readonly toneColor: string;
  /** Selection state (wall cards participate in multi-select). */
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly sizeOverride?: CardSize | null;
  /** Slot width (the wall's column width); absent fills the container. */
  readonly width?: number;
}

/** Spring the slot rides between wall slots (iOS-like settle). */
const SLOT_SPRING: Transition = {
  damping: 34,
  stiffness: 420,
  type: "spring",
};

const slotClassNameOf = (isDragging: boolean, slotted: boolean): string => {
  const hidden = isDragging ? " slot-hidden" : "";
  if (slotted) {
    return `wall-slot absolute rounded-2xl${hidden}`;
  }
  return `wall-slot block break-inside-avoid rounded-2xl${hidden}`;
};

const BookmarkCardInner = ({
  collectionName,
  onEdit,
  onPermanentDelete,
  onRestore,
  onTagClick,
  onToggleFavorite,
  onToggleSelect,
  onTrash,
  ref,
  row,
  selected,
  selectionMode,
  sizeOverride,
  slot,
  toneColor,
  width,
}: BookmarkCardProps) => {
  const live = row.deletedAt === null;
  const { attributes, isDragging, listeners, setNodeRef } = useDraggable({
    data: {
      kind: row.kind,
      nodeId: row.id,
      title: row.title,
      type: "card",
      url: row.url,
    },
    disabled: !live,
    id: row.id,
  });

  const setSlotRef = useCallback(
    (element: HTMLDivElement | null): void => {
      setNodeRef(element);
      if (ref === null || ref === undefined) {
        return;
      }
      if (typeof ref === "function") {
        ref(element);
        return;
      }
      ref.current = element;
    },
    [ref, setNodeRef]
  );

  return (
    <motion.div
      animate={slot === undefined ? undefined : { x: slot.x, y: slot.y }}
      className={slotClassNameOf(isDragging, slot !== undefined)}
      initial={false}
      ref={setSlotRef}
      style={slot === undefined ? undefined : { left: 0, top: 0, width }}
      transition={SLOT_SPRING}
      {...attributes}
      {...listeners}
    >
      <CardFace
        collectionName={collectionName}
        onEdit={onEdit}
        onPermanentDelete={onPermanentDelete}
        onRestore={onRestore}
        onTagClick={onTagClick}
        onToggleFavorite={onToggleFavorite}
        onToggleSelect={onToggleSelect}
        onTrash={onTrash}
        row={row}
        selected={selected}
        selectionMode={selectionMode}
        sizeOverride={sizeOverride}
        toneColor={toneColor}
      />
    </motion.div>
  );
};

export const BookmarkCard = memo(BookmarkCardInner);
