// BookmarkCard: one wall slot (a motion.div springing to its layoutWall
// position) wrapping the real card (CardFace). The slot owns the drag
// ref/listeners and position; the article keeps its own CSS hover
// transform, so motion and CSS never fight over a transform.
// The dragged card hides via CSS opacity — never motion-managed (motion
// pins opacity after dnd-kit drags; .wall-slot/.slot-hidden live in
// index.css). Trashed rows dim + restore and opt out of dragging but keep
// their slot.
import { useSortable } from "@dnd-kit/sortable";
import { motion } from "motion/react";
import type { Transition } from "motion/react";
import type { Ref } from "react";

import { useDndEdge } from "../dnd-context";
import type { DndEdge } from "../dnd-context";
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

const RING_CLASS = " ring-2 ring-accent ring-offset-2 ring-offset-canvas";

const slotSuffixOf = (isDragging: boolean, ringEdge: DndEdge): string =>
  `${isDragging ? " slot-hidden" : ""}${ringEdge === null ? "" : RING_CLASS}`;

const slotClassNameOf = (
  isDragging: boolean,
  ringEdge: DndEdge,
  slotted: boolean
): string => {
  if (slotted) {
    return `wall-slot absolute rounded-2xl${slotSuffixOf(isDragging, ringEdge)}`;
  }
  return `wall-slot block break-inside-avoid rounded-2xl${slotSuffixOf(isDragging, ringEdge)}`;
};

export const BookmarkCard = ({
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
  const { attributes, isDragging, listeners, setNodeRef } = useSortable({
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
  const dropEdge = useDndEdge(row.id);
  // Only collection-kind cards take the drop ring (move-into target); plain
  // cards are no longer reorder targets.
  const ringEdge = row.kind === "collection" ? dropEdge : null;
  const setSlotRef = (element: HTMLDivElement | null): void => {
    setNodeRef(element);
    if (ref === null || ref === undefined) {
      return;
    }
    if (typeof ref === "function") {
      ref(element);
      return;
    }
    ref.current = element;
  };
  return (
    <motion.div
      animate={slot === undefined ? undefined : { left: slot.x, top: slot.y }}
      // Slots position via left/top, not transforms: dnd-kit measures droppable
      // rects once at registration and never again, so the measured rect must
      // be the real slot position in the first paint (a transform reads as
      // (0,0) at that moment and misroutes wall drops to sidebar droppables).
      className={slotClassNameOf(isDragging, ringEdge, slot !== undefined)}
      initial={false}
      ref={setSlotRef}
      style={slot === undefined ? undefined : { width }}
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
