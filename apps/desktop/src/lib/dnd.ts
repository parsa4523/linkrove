// Native HTML5 drag-and-drop payloads for bookmark nodes. Cards set the MIME
// type on dragstart; sidebar folders + the grid check it (types are readable
// during dragover — getData is not — so gating uses `types.includes`).
export const NODE_MIME = "application/x-bookmark-node";

/** Structural source of drag data: works for DOM and React drag events. */
interface DragPayloadSource {
  readonly dataTransfer?: DataTransfer | null;
}

export const setDragNode = (event: DragPayloadSource, nodeId: string): void => {
  event.dataTransfer?.setData(NODE_MIME, nodeId);
  if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
    event.dataTransfer.effectAllowed = "copyMove";
  }
};

/** Whether the drag carries our node payload (safe during dragover). */
export const hasDragNode = (event: DragPayloadSource): boolean =>
  event.dataTransfer?.types.includes(NODE_MIME) ?? false;

/** Reads the dragged node id — only during drop (protected elsewhere). */
export const readDragNode = (event: DragPayloadSource): string | null =>
  event.dataTransfer?.getData(NODE_MIME) || null;
