// Global keyboard shortcuts for the bookmarks view: ⌘K palette, ⌘N add,
// ⇧⌘N new root collection, ⌘G view toggle, ⌘A select-all, ⌫ / ⌘⌫ archive
// selection, ⌘, settings. Sheet/palette own their Escape handling; this hook
// clears the selection first and backs out of settings last.
import { useEffect, useRef } from "react";

export interface GlobalKeysArgs {
  readonly archiveSelection: () => void;
  readonly clearSelection: () => void;
  readonly createCollectionThenRename: () => void;
  readonly mainView: "bookmarks" | "settings";
  readonly onAddBookmark: () => void;
  readonly onCloseSettings: () => void;
  readonly onFocusFilter: () => void;
  readonly onOpenSettings: () => void;
  readonly onTogglePalette: () => void;
  readonly selectedCount: number;
  readonly toggleSelectAll: () => void;
  readonly toggleViewMode: () => void;
}

const inEditableField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable);

/** Stateful gate each rule gets: decides whether the current app state lets
 * it fire. Pure over (rule, event, state). */
type Gate = (
  event: KeyboardEvent,
  inField: boolean,
  state: GlobalKeysArgs
) => boolean;

interface KeyRule {
  readonly gate?: Gate;
  readonly key: string;
  readonly needsCommand: boolean | "either";
  readonly run: (state: GlobalKeysArgs) => void;
  /** ⇧ variant of a command rule (⇧⌘N). */
  readonly shiftRun?: (state: GlobalKeysArgs) => void;
}

const LAYER_SELECTOR =
  '[data-slot="sheet-shell"], [data-slot="command-palette"], [role="alertdialog"], [role="dialog"]';

const BLOCKING_MODAL_SELECTOR =
  '[data-slot="sheet-shell"], [role="alertdialog"]';

const layerClosed = (): boolean =>
  document.querySelector(LAYER_SELECTOR) === null;

const blockingModalClosed = (): boolean =>
  document.querySelector(BLOCKING_MODAL_SELECTOR) === null;

const commandMatches = (
  needsCommand: boolean | "either",
  commandHeld: boolean
): boolean => needsCommand === "either" || needsCommand === commandHeld;

const rules: readonly KeyRule[] = [
  {
    gate: () => blockingModalClosed(),
    key: "k",
    needsCommand: true,
    run: (s) => s.onTogglePalette(),
  },
  {
    gate: () => layerClosed(),
    key: "n",
    needsCommand: true,
    run: (s) => s.onAddBookmark(),
    shiftRun: (s) => s.createCollectionThenRename(),
  },
  {
    gate: () => layerClosed(),
    key: "g",
    needsCommand: true,
    run: (s) => s.toggleViewMode(),
  },
  {
    gate: (_event, inField, state) =>
      state.mainView === "bookmarks" && !inField && layerClosed(),
    key: "a",
    needsCommand: true,
    run: (s) => s.toggleSelectAll(),
  },
  {
    gate: (_event, inField, state) =>
      state.mainView === "bookmarks" && !inField && layerClosed(),
    key: "f",
    needsCommand: true,
    run: (s) => s.onFocusFilter(),
  },
  {
    gate: (_event, inField, state) =>
      state.mainView === "bookmarks" &&
      !inField &&
      state.selectedCount > 0 &&
      layerClosed(),
    key: "backspace",
    needsCommand: "either",
    run: (s) => s.archiveSelection(),
  },
  {
    gate: (_event, inField, state) =>
      state.mainView === "bookmarks" &&
      !inField &&
      state.selectedCount > 0 &&
      layerClosed(),
    key: "delete",
    needsCommand: false,
    run: (s) => s.archiveSelection(),
  },
  {
    gate: (_event, inField, state) =>
      !inField && state.selectedCount > 0 && layerClosed(),
    key: "escape",
    needsCommand: false,
    run: (s) => s.clearSelection(),
  },
  {
    gate: () => layerClosed(),
    key: ",",
    needsCommand: true,
    run: (s) => s.onOpenSettings(),
  },
  {
    gate: (_event, inField, state) =>
      !inField && state.mainView === "settings" && layerClosed(),
    key: "escape",
    needsCommand: false,
    run: (s) => s.onCloseSettings(),
  },
];

export const useGlobalKeys = (args: GlobalKeysArgs): void => {
  const argsRef = useRef(args);
  useEffect(() => {
    argsRef.current = args;
  }, [args]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey) {
        return;
      }
      const key = event.key.toLowerCase();
      const commandHeld = event.metaKey || event.ctrlKey;
      const inField = inEditableField(event.target);
      const { current } = argsRef;
      for (const rule of rules) {
        if (
          rule.key !== key ||
          !commandMatches(rule.needsCommand, commandHeld)
        ) {
          continue;
        }
        if (event.shiftKey && rule.shiftRun === undefined) {
          continue;
        }
        if (rule.gate !== undefined && !rule.gate(event, inField, current)) {
          continue;
        }
        event.preventDefault();
        if (event.shiftKey && rule.shiftRun !== undefined) {
          rule.shiftRun(current);
          return;
        }
        rule.run(current);
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
};
