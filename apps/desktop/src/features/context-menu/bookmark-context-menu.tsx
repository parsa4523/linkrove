// Bookmark context menu body: the card/row actions a right-click exposes —
// open, copy link, favorite, edit, move to a collection, archive — mirroring
// the hover controls so the menu supplements them, never replaces them.
import { ContextMenu } from "@base-ui/react/context-menu";
import {
  Archive,
  CheckSquare,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderInput,
  Pencil,
  RotateCcw,
  Star,
  Trash2,
} from "lucide-react";

import { MenuItem } from "../../ui/context-menu";
import { menuVariants } from "../../ui/menu-kit";
import type { CardRow } from "../bookmarks/cards/card-spec";

export interface MoveTarget {
  readonly id: string;
  readonly title: string;
}

export interface BookmarkMenuHandlers {
  readonly onArchive: (nodeId: string) => void;
  readonly onCopy: (url: string) => void;
  /** Absent where editing is unavailable (e.g. the dev gallery). */
  readonly onEdit?: (nodeId: string) => void;
  readonly onMoveTo: (nodeId: string, collectionId: string | null) => void;
  readonly onOpen: (url: string) => void;
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
}

interface BookmarkMenuProps extends BookmarkMenuHandlers {
  readonly moveTargets: readonly MoveTarget[];
  /** The collection the bookmark sits in, so it is not offered as a target. */
  readonly parentId: string | null;
  readonly row: CardRow;
  readonly selected?: boolean;
}

const ICON_PROPS = { className: "size-3.5", strokeWidth: 1.7 } as const;

/** "Move to" flyout: the library root plus every live collection. */
const MoveToSubmenu = ({
  moveTargets,
  onSelect,
  parentId,
}: {
  readonly moveTargets: readonly MoveTarget[];
  readonly onSelect: (collectionId: string | null) => void;
  readonly parentId: string | null;
}) => {
  const styles = menuVariants();
  return (
    <ContextMenu.SubmenuRoot>
      <ContextMenu.SubmenuTrigger className={styles.item()}>
        <span aria-hidden className={styles.icon()}>
          <FolderInput {...ICON_PROPS} />
        </span>
        <span className="flex-1 truncate">Move to</span>
        <ChevronRight
          className={styles.hint({ className: "size-3" })}
          strokeWidth={1.8}
        />
      </ContextMenu.SubmenuTrigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner alignOffset={-4} sideOffset={-4}>
          <ContextMenu.Popup className={styles.popup()} data-slot="menu-popup">
            <MenuItem
              disabled={parentId === null}
              label="Library (root)"
              onSelect={() => {
                onSelect(null);
              }}
            />
            {moveTargets.map((target) => (
              <MenuItem
                disabled={target.id === parentId}
                key={target.id}
                label={target.title}
                onSelect={() => {
                  onSelect(target.id);
                }}
              />
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.SubmenuRoot>
  );
};

export const BookmarkContextMenu = ({
  moveTargets,
  onArchive,
  onCopy,
  onEdit,
  onMoveTo,
  onOpen,
  onPermanentDelete,
  onRestore,
  onToggleFavorite,
  onToggleSelect,
  parentId,
  row,
  selected = false,
}: BookmarkMenuProps) => {
  const live = row.deletedAt === null;
  const url = row.url ?? "";
  const favorited = (row.favoritedAt ?? null) !== null;
  const styles = menuVariants();
  if (!live) {
    return (
      <>
        <MenuItem
          icon={<RotateCcw {...ICON_PROPS} />}
          label="Restore"
          onSelect={() => {
            onRestore(row.id);
          }}
        />
        <ContextMenu.Separator className={styles.separator()} />
        <MenuItem
          danger
          disabled={onPermanentDelete === undefined}
          icon={<Trash2 {...ICON_PROPS} />}
          label="Delete permanently"
          onSelect={() => {
            onPermanentDelete?.(row.id);
          }}
        />
      </>
    );
  }
  return (
    <>
      <MenuItem
        disabled={url === ""}
        icon={<ExternalLink {...ICON_PROPS} />}
        label="Open"
        onSelect={() => {
          onOpen(url);
        }}
      />
      <MenuItem
        disabled={url === ""}
        icon={<Copy {...ICON_PROPS} />}
        label="Copy URL"
        onSelect={() => {
          onCopy(url);
        }}
      />
      <MenuItem
        icon={<Star {...ICON_PROPS} />}
        label={favorited ? "Remove from favorites" : "Add to favorites"}
        onSelect={() => {
          onToggleFavorite(row.id, !favorited);
        }}
      />
      {onToggleSelect === undefined ? null : (
        <MenuItem
          icon={<CheckSquare {...ICON_PROPS} />}
          label={selected ? "Deselect" : "Select"}
          onSelect={() => {
            onToggleSelect(row.id, true);
          }}
        />
      )}
      <ContextMenu.Separator className={styles.separator()} />
      {onEdit === undefined ? null : (
        <MenuItem
          icon={<Pencil {...ICON_PROPS} />}
          label="Edit"
          onSelect={() => {
            onEdit(row.id);
          }}
        />
      )}
      <MoveToSubmenu
        moveTargets={moveTargets}
        onSelect={(collectionId) => {
          onMoveTo(row.id, collectionId);
        }}
        parentId={parentId}
      />
      <ContextMenu.Separator className={styles.separator()} />
      <MenuItem
        danger
        icon={<Archive {...ICON_PROPS} />}
        label="Archive"
        onSelect={() => {
          onArchive(row.id);
        }}
      />
    </>
  );
};
