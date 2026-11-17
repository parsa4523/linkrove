// Wall-side drag contract: the grid registers its drag-session host, column
// width, and card-data provider with the shared DndContext through one
// context; dnd-context translates drag events into host calls, and the
// overlay clone renders the active card via CardFace.
import { motion } from "motion/react";
import type { Transition } from "motion/react";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import { CardFace } from "./cards/bookmark-card-face";
import type { CardRow } from "./cards/save-card";
import type { ReorderIntent } from "./move-rules";

/** Grid-side facts the overlay clone needs to render the active card. */
export interface DragCardData {
  readonly collectionName: string;
  readonly row: CardRow;
  readonly toneColor: string;
}

/**
 * The grid's live drag-session host: begin/discard bracket one wall drag,
 * moveTo splices the preview, and commitIntent reads the drop.
 */
export interface WallDragHost {
  /** Open a session over the current wall order (replaces any lingering one). */
  readonly begin: (activeId: string) => void;
  /** Commit intent from the session's final order; null when no session is open. */
  readonly commitIntent: (draggedId: string) => ReorderIntent | null;
  /** Throw the session away (cancel, or a drop that cannot land). */
  readonly discard: () => void;
  /** Splice the preview so the session's activeId sits at `overId`'s slot. */
  readonly moveTo: (overId: string) => void;
}

/** Registration API the grid calls on mount (ref writes, no re-renders). */
export interface WallRegistration {
  readonly registerCardDataOf: (
    fn: ((nodeId: string) => DragCardData | null) | null
  ) => void;
  readonly registerColumnWidth: (width: number | null) => void;
  readonly registerHost: (host: WallDragHost | null) => void;
}

/** Context default for surfaces without a wall (settings, list view). */
const noop = (): void => {
  // Nothing to register outside the wall.
};

const NO_REGISTRATION: WallRegistration = {
  registerCardDataOf: noop,
  registerColumnWidth: noop,
  registerHost: noop,
};

const WallRegistrationContext =
  createContext<WallRegistration>(NO_REGISTRATION);

/** Wall → DndContext registration API (grid calls the register* methods). */
export const useDndWall = (): WallRegistration =>
  useContext(WallRegistrationContext);

interface WallRegistrationProviderProps {
  readonly children: ReactNode;
  readonly value: WallRegistration;
}

/** Provides the grid's registration API down to the wall components. */
export const WallRegistrationProvider = ({
  children,
  value,
}: WallRegistrationProviderProps) => (
  <WallRegistrationContext.Provider value={value}>
    {children}
  </WallRegistrationContext.Provider>
);

const CLONE_SPRING: Transition = {
  damping: 26,
  stiffness: 380,
  type: "spring",
};

const CLONE_SCALE = 1.04;
const CLONE_TILT_DEG = 1.5;

/** Clone handlers are inert: the overlay never receives pointer events. */
const ignoreNode = (): void => {
  // The overlay is unmounted before any click can land on it.
};

/** Inert full-card clone that rides the pointer with a spring lift. */
export const DragCardClone = ({
  cardData,
  width,
}: {
  readonly cardData: DragCardData;
  readonly width: number;
}) => {
  const { collectionName, row, toneColor } = cardData;
  return (
    <motion.div
      animate={{ rotate: CLONE_TILT_DEG, scale: CLONE_SCALE }}
      className="pointer-events-none drop-shadow-2xl"
      initial={{ rotate: 0, scale: 1 }}
      style={{ width }}
      transition={CLONE_SPRING}
    >
      <CardFace
        collectionName={collectionName}
        onRestore={ignoreNode}
        onToggleFavorite={ignoreNode}
        onTrash={ignoreNode}
        row={row}
        toneColor={toneColor}
      />
    </motion.div>
  );
};
