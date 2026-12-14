// AppOverlays: floating app-level surfaces (selection bar, toast viewport,
// bookmark sheet, confirmation modal, and ⌘K command palette) extracted from
// App so the root shell stays focused on data + navigation wiring.
import { Suspense } from "react";

import { ConfirmDialog } from "../../ui/confirm-dialog";
import { BookmarkSheet } from "../bookmarks/bookmark-sheet";
import type { SheetRequest } from "../bookmarks/bookmark-sheet";
import { CommandPalette } from "../command/command-palette";
import type {
  PaletteBookmarkInput,
  PaletteEntry,
} from "../command/palette-model";
import type { ToastSpec } from "../feedback/toast";
import { ToastViewport } from "../feedback/toast-viewport";
import { SelectionBar } from "../selection/selection-bar";
import type { CollectionOption } from "../selection/selection-bar";
import type { ConfirmSpec } from "./confirm-specs";

export interface AppOverlaysProps {
  readonly archiveSelection: () => void;
  readonly confirmModal: ConfirmSpec | null;
  readonly currentCollectionId: string | null;
  readonly moveOptions: readonly CollectionOption[];
  readonly onArchiveSingle: (nodeId: string) => void;
  readonly onClearSelection: () => void;
  readonly onCloseSheet: () => void;
  readonly onCommitEdit: (args: {
    description?: string | null;
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly onCreateBookmark: () => void;
  readonly onCreateCollection: (
    parentId: string | null,
    title: string
  ) => string;
  readonly onCreateCollectionThenRename: () => void;
  readonly onDismissConfirm: () => void;
  readonly onDismissToast: () => void;
  readonly onMoveNode: (nodeId: string, collectionId: string | null) => void;
  readonly onMoveSelectionTo: (collectionId: string | null) => void;
  readonly onOpenEdit: (nodeId: string) => void;
  readonly onOpenSettings: () => void;
  readonly onPaletteOpenChange: (open: boolean) => void;
  readonly onRestore: (nodeId: string, force?: boolean) => void;
  readonly onRevealBookmark: (entry: PaletteEntry) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleView: () => void;
  readonly paletteBookmarks: readonly PaletteBookmarkInput[];
  readonly paletteOpen: boolean;
  readonly selectedCount: number;
  readonly sheet: SheetRequest | null;
  readonly showSelectionBar: boolean;
  readonly toast: ToastSpec | null;
}

export const AppOverlays = ({
  archiveSelection,
  confirmModal,
  currentCollectionId,
  moveOptions,
  onArchiveSingle,
  onClearSelection,
  onCloseSheet,
  onCommitEdit,
  onCreateBookmark,
  onCreateCollection,
  onCreateCollectionThenRename,
  onDismissConfirm,
  onDismissToast,
  onMoveNode,
  onMoveSelectionTo,
  onOpenEdit,
  onOpenSettings,
  onPaletteOpenChange,
  onRestore,
  onRevealBookmark,
  onToggleFavorite,
  onToggleView,
  paletteBookmarks,
  paletteOpen,
  selectedCount,
  sheet,
  showSelectionBar,
  toast,
}: AppOverlaysProps) => (
  <>
    {showSelectionBar && selectedCount > 0 ? (
      <SelectionBar
        collections={moveOptions}
        count={selectedCount}
        onArchive={archiveSelection}
        onClear={onClearSelection}
        onMoveTo={onMoveSelectionTo}
      />
    ) : null}
    <ToastViewport onExpire={onDismissToast} toast={toast} />
    <Suspense fallback={null}>
      <BookmarkSheet
        currentCollectionId={currentCollectionId}
        onClose={onCloseSheet}
        onCommitEdit={onCommitEdit}
        onCreateCollection={onCreateCollection}
        onMove={onMoveNode}
        onOpenExisting={onOpenEdit}
        onRestore={onRestore}
        onToggleFavorite={onToggleFavorite}
        onTrash={onArchiveSingle}
        request={sheet}
      />
    </Suspense>
    {confirmModal === null ? null : (
      <ConfirmDialog
        checkboxLabel={confirmModal.checkboxLabel}
        confirmLabel={confirmModal.confirmLabel}
        description={confirmModal.description}
        onConfirm={confirmModal.onConfirm}
        onOpenChange={(open) => {
          if (!open) {
            onDismissConfirm();
          }
        }}
        open
        preview={confirmModal.preview}
        title={confirmModal.title}
        variant={confirmModal.variant}
      />
    )}
    <CommandPalette
      archiveSelection={archiveSelection}
      bookmarks={paletteBookmarks}
      hasSelection={selectedCount > 0}
      onCreateBookmark={onCreateBookmark}
      onCreateCollection={onCreateCollectionThenRename}
      onOpenChange={onPaletteOpenChange}
      onOpenSettings={onOpenSettings}
      onReveal={onRevealBookmark}
      onToggleView={onToggleView}
      open={paletteOpen}
    />
  </>
);
