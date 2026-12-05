// Context-menu hit resolution: which row a right-click landed on. Pure DOM
// walks from the event target up to the nearest element carrying a data
// attribute, so a menu never depends on which inner element was clicked.
/** Nearest ancestor-or-self carrying `attribute`; its value, else null. */
export const dataAttributeOf = (
  element: Element,
  attribute: string
): string | null => {
  const carrier = element.closest(`[${attribute}]`);
  return carrier?.getAttribute(attribute) ?? null;
};
