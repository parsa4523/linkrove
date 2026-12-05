// Collection context menu body: the sidebar row actions a right-click exposes
// — new collection inside, rename — mirroring the row's hover controls.
// Archiving a collection is deliberately absent: the Archived view lists only
// bookmarks, so an archived collection would have no restore path.
import { FolderPlus, Pencil } from "lucide-react";

import { MenuItem } from "../../ui/context-menu";

export interface CollectionMenuHandlers {
  readonly onCreateChild: (collectionId: string) => void;
  readonly onStartRename: (collectionId: string) => void;
}

interface CollectionMenuProps extends CollectionMenuHandlers {
  readonly collectionId: string;
}

const ICON_PROPS = { className: "size-3.5", strokeWidth: 1.7 } as const;

export const CollectionContextMenu = ({
  collectionId,
  onCreateChild,
  onStartRename,
}: CollectionMenuProps) => (
  <>
    <MenuItem
      icon={<FolderPlus {...ICON_PROPS} />}
      keepFocus
      label="New collection inside"
      onSelect={() => {
        onCreateChild(collectionId);
      }}
    />
    <MenuItem
      icon={<Pencil {...ICON_PROPS} />}
      keepFocus
      label="Rename"
      onSelect={() => {
        onStartRename(collectionId);
      }}
    />
  </>
);
