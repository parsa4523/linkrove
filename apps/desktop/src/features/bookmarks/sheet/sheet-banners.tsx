// Top banners for BookmarkSheet: clipboard URL offer, "saved & add another"
// confirmation, and duplicate URL warning (live view or archive restore).
import type { DuplicateMatch, TreeRow } from "./commits";

const collectionTitleOf = (
  collectionId: string | null,
  treeRows: readonly TreeRow[]
): string => {
  if (collectionId === null) {
    return "Library";
  }
  const match = treeRows.find((row) => row.id === collectionId);
  if (match === undefined || (match.title ?? "") === "") {
    return "Untitled";
  }
  return match.title ?? "Untitled";
};

interface DuplicateBannerProps {
  readonly match: DuplicateMatch;
  readonly onOpenExisting?: (nodeId: string) => void;
  readonly onRestore?: (nodeId: string, force?: boolean) => void;
  readonly treeRows: readonly TreeRow[];
}

const DuplicateBanner = ({
  match,
  onOpenExisting,
  onRestore,
  treeRows,
}: DuplicateBannerProps) => {
  let action = null;
  if (match.trashed && onRestore !== undefined) {
    action = (
      <button
        className="bg-surface border-line text-ink hover:bg-sunk shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
        onClick={() => {
          onRestore(match.id, true);
          onOpenExisting?.(match.id);
        }}
        type="button"
      >
        Restore
      </button>
    );
  } else if (onOpenExisting !== undefined) {
    action = (
      <button
        className="bg-surface border-line text-ink hover:bg-sunk shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
        onClick={() => {
          onOpenExisting(match.id);
        }}
        type="button"
      >
        View existing
      </button>
    );
  }

  return (
    <div
      className="border-warn/35 bg-warn/10 mt-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
      role="status"
    >
      <div className="min-w-0">
        <p className="text-ink font-semibold">
          {match.trashed
            ? "Already in Archive"
            : `Already saved in ${collectionTitleOf(match.parentId, treeRows)}`}
        </p>
        <p className="text-ink-2 truncate">{match.title}</p>
      </div>
      {action}
    </div>
  );
};

interface SheetBannersProps {
  readonly clipboardOffer: string | null;
  readonly duplicateMatch: DuplicateMatch | null;
  readonly onDismissClipboard: () => void;
  readonly onOpenExisting?: (nodeId: string) => void;
  readonly onPasteClipboard: (url: string) => void;
  readonly onRestore?: (nodeId: string, force?: boolean) => void;
  readonly savedAnother: boolean;
  readonly showClipboardOffer: boolean;
  readonly treeRows: readonly TreeRow[];
}

export const SheetBanners = ({
  clipboardOffer,
  duplicateMatch,
  onDismissClipboard,
  onOpenExisting,
  onPasteClipboard,
  onRestore,
  savedAnother,
  showClipboardOffer,
  treeRows,
}: SheetBannersProps) => (
  <>
    {showClipboardOffer && clipboardOffer !== null ? (
      <div className="border-accent/25 bg-accent-soft mt-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs">
        <div className="min-w-0">
          <p className="text-ink font-semibold">Link in clipboard</p>
          <p className="text-ink-2 truncate">{clipboardOffer}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            className="text-ink-3 hover:text-ink px-1.5 py-1 text-[11px]"
            onClick={onDismissClipboard}
            type="button"
          >
            Dismiss
          </button>
          <button
            className="bg-accent text-on-accent rounded-lg px-2.5 py-1 text-[11px] font-medium"
            onClick={() => {
              onPasteClipboard(clipboardOffer);
            }}
            type="button"
          >
            Paste
          </button>
        </div>
      </div>
    ) : null}

    {savedAnother ? (
      <div className="border-fresh/30 bg-fresh/10 text-ink mt-3 rounded-xl border px-3 py-2 text-xs font-medium">
        Bookmark added. Ready for the next link.
      </div>
    ) : null}

    {duplicateMatch === null ? null : (
      <DuplicateBanner
        match={duplicateMatch}
        onOpenExisting={onOpenExisting}
        onRestore={onRestore}
        treeRows={treeRows}
      />
    )}
  </>
);
