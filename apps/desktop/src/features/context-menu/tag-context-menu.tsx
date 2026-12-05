// Tag context menu body: rename and delete, mirroring the tag chip's hover
// controls. Delete goes through the chip's own confirm step rather than
// removing the tag outright.
import { Pencil, X } from "lucide-react";

import { MenuItem } from "../../ui/context-menu";

export interface TagMenuHandlers {
  readonly onRequestDelete: (tagId: string) => void;
  readonly onStartRename: (tagId: string) => void;
}

interface TagMenuProps extends TagMenuHandlers {
  readonly tagId: string;
}

const ICON_PROPS = { className: "size-3.5", strokeWidth: 1.7 } as const;

export const TagContextMenu = ({
  onRequestDelete,
  onStartRename,
  tagId,
}: TagMenuProps) => (
  <>
    <MenuItem
      icon={<Pencil {...ICON_PROPS} />}
      keepFocus
      label="Rename"
      onSelect={() => {
        onStartRename(tagId);
      }}
    />
    <MenuItem
      danger
      icon={<X {...ICON_PROPS} />}
      label="Delete"
      onSelect={() => {
        onRequestDelete(tagId);
      }}
    />
  </>
);
