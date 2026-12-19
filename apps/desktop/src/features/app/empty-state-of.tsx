// Pure empty-state derivation for the library views: which EmptyState the
// current view shows. JSX in a .tsx pure module — no hooks, no store access;
// the one interactive case (Add bookmark) takes its handler as an argument.
import { Archive, Folder, Inbox, Star } from "lucide-react";
import type { ReactNode } from "react";

import { formatShortcut } from "../../lib/platform";
import { EmptyState } from "../../ui/empty-state";
import { TagChip } from "../../ui/tag-chip";
import type { LibraryView } from "../sidebar/library-section";

export interface EmptyStateArgs {
  readonly activeTagName: string | null;
  readonly collectionId: string | null;
  readonly collectionNameOf: (collectionId: string) => string;
  readonly libraryView: LibraryView;
  readonly onAddBookmark: () => void;
}

export const emptyStateOf = (args: EmptyStateArgs): ReactNode => {
  if (args.libraryView === "archive") {
    return (
      <EmptyState
        glyph={<Archive />}
        hint="Archived items rest here until you restore them."
        title="Archive is empty"
      />
    );
  }
  if (args.libraryView === "favorites") {
    return (
      <EmptyState
        glyph={<Star />}
        hint="Favorite a bookmark to find it here."
        title="No favorites yet"
      />
    );
  }
  if (args.libraryView === "unsorted") {
    return (
      <EmptyState
        glyph={<Inbox />}
        hint="Everything is filed. New top-level bookmarks land here."
        title="Nothing unsorted"
      />
    );
  }
  if (args.activeTagName !== null) {
    return (
      <EmptyState
        hint="Add the tag from any bookmark's sheet."
        media={<TagChip label={args.activeTagName} variant="rest" />}
        title={`Nothing tagged ${args.activeTagName} yet`}
      />
    );
  }
  if (args.collectionId !== null) {
    return (
      <EmptyState
        glyph={<Folder />}
        hint="Bookmarks you file here will appear. Drag cards in, or move them from the sheet."
        title={`Nothing in ${args.collectionNameOf(args.collectionId)} yet`}
      />
    );
  }
  return (
    <EmptyState
      action={{
        label: "Add bookmark",
        onClick: args.onAddBookmark,
      }}
      glyph={<Inbox />}
      hint={`Save your first bookmark — paste a URL or press ${formatShortcut("N")}.`}
      title="No bookmarks yet"
    />
  );
};
