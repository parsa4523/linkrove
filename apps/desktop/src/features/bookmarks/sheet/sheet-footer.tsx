// Sheet footer — Archive / Copy link / Open (edit) or Cancel / Add (add mode),
// per the approved sheet frames. Buttons mirror the Doop Button component.
import type { ReactElement } from "react";

import { Button } from "../../../ui/button";
import type { NodeRow } from "./commits";

const ArchiveGlyph = (): ReactElement => (
  <svg
    aria-hidden
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.8"
    viewBox="0 0 24 24"
  >
    <rect height="4" rx="1" width="18" x="3" y="3" />
    <path d="M5 7v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7M10 12h4" />
  </svg>
);

const LinkGlyph = (): ReactElement => (
  <svg
    aria-hidden
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.8"
    viewBox="0 0 24 24"
  >
    <path d="M10 14a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 5.93" />
    <path d="M14 10a5 5 0 0 0-7.07 0L4.1 12.83a5 5 0 0 0 7.07 7.07L13 17.93" />
  </svg>
);

interface SheetFooterProps {
  readonly canAdd: boolean;
  /** Overrides "Copy link" while the clipboard feedback is showing. */
  readonly copyLabel?: string;
  readonly isEdit: boolean;
  readonly node: NodeRow | null;
  readonly onAdd: () => void;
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
  onArchive,
  onClose,
  onCopy,
  onOpen,
}: SheetFooterProps) => {
  if (isEdit && node !== null) {
    return (
      <>
        <Button
          icon={<ArchiveGlyph />}
          onClick={onArchive}
          size="md"
          variant="ghost"
        >
          Archive
        </Button>
        <Button icon={<LinkGlyph />} onClick={onCopy} size="md" variant="ghost">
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
      <Button disabled={!canAdd} onClick={onAdd} size="md" variant="accent">
        Add bookmark
      </Button>
    </>
  );
};
