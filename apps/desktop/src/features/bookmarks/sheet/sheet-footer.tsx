// Sheet footer — Archive / Copy link / Open (edit) or Cancel / Save & add
// another / Add bookmark (add mode), per the approved sheet frames.
import { Archive, Link } from "lucide-react";

import { Button } from "../../../ui/button";
import type { NodeRow } from "./commits";

interface SheetFooterProps {
  readonly canAdd: boolean;
  /** Overrides "Copy link" while the clipboard feedback is showing. */
  readonly copyLabel?: string;
  readonly isEdit: boolean;
  readonly node: NodeRow | null;
  readonly onAdd: () => void;
  readonly onAddAnother?: () => void;
  readonly onArchive: () => void;
  readonly onClose: () => void;
  readonly onCopy: () => void;
  readonly onOpen: () => void;
}

export const SheetFooter = ({
  canAdd,
  copyLabel,
  isEdit,
  node,
  onAdd,
  onAddAnother,
  onArchive,
  onClose,
  onCopy,
  onOpen,
}: SheetFooterProps) => {
  if (isEdit && node !== null) {
    return (
      <>
        <Button
          icon={<Archive strokeWidth={1.8} />}
          onClick={onArchive}
          size="md"
          variant="ghost"
        >
          Archive
        </Button>
        <Button
          icon={<Link strokeWidth={1.8} />}
          onClick={onCopy}
          size="md"
          variant="ghost"
        >
          {copyLabel ?? "Copy link"}
        </Button>
        <span aria-hidden className="ml-auto" />
        <Button onClick={onOpen} size="md" variant="ink">
          Open
        </Button>
      </>
    );
  }
  return (
    <>
      <Button onClick={onClose} size="md" variant="ghost">
        Cancel
      </Button>
      <span aria-hidden className="ml-auto" />
      {onAddAnother === undefined ? null : (
        <Button
          disabled={!canAdd}
          onClick={onAddAnother}
          size="md"
          variant="soft"
        >
          Add &amp; another
        </Button>
      )}
      <Button disabled={!canAdd} onClick={onAdd} size="md" variant="accent">
        Add bookmark
      </Button>
    </>
  );
};
