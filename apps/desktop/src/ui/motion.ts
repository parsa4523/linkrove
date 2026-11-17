// Shared motion transitions. One module decides how fast the app moves;
// components reference these instead of inlining springs, so the feel stays
// consistent and tuning happens in one place.
import type { Transition } from "motion/react";

/** Hover responses (card lift): fast rise, quick settle. */
export const HOVER_SPRING: Transition = {
  damping: 28,
  stiffness: 500,
  type: "spring",
};

/** Press feedback (buttons, card tap): snappier than hover. */
export const PRESS_SPRING: Transition = {
  damping: 30,
  stiffness: 600,
  type: "spring",
};

/** Overlay pop (palette, menus, pills): scale in with a soft overshoot. */
export const POP_SPRING: Transition = {
  damping: 26,
  stiffness: 480,
  type: "spring",
};

/** Panel slide (bookmark sheet): matches the wall slot spring's feel. */
export const SLIDE_SPRING: Transition = {
  damping: 34,
  stiffness: 420,
  type: "spring",
};

/** Scrim fades stay tweens — opacity springs feel laggy. */
export const SCRIM_FADE: Transition = {
  duration: 0.15,
  ease: "easeOut",
};
