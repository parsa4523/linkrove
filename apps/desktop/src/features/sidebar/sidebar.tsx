// Sidebar: the design's left rail — aligned header (traffic lights +
// wordmark + Settings), ⌘K search row, 2×2 Library Bento, scrollable
// Collections + Tags accordions, and merged sync + sources footer.
import { Search, Settings } from "lucide-react";

import type { SourceView } from "../../lib/library";
import { formatShortcut, isMacElectron } from "../../lib/platform";
import type { TagRow } from "../tags/tag-cloud";
import { TagCloud } from "../tags/tag-cloud";
import type { SidebarCollection } from "./collection-section";
import { CollectionSection } from "./collection-section";
import type { LibraryCounts, LibraryView } from "./library-section";
import { LibrarySection } from "./library-section";
import { SidebarFooter } from "./sidebar-footer";

interface SidebarProps {
  readonly activeCollectionId: string | null;
  readonly activeTagId: string | null;
  readonly activeView: LibraryView;
  readonly collections: SidebarCollection[];
  readonly connectedClientIds: ReadonlySet<string>;
  readonly counts: LibraryCounts;
  readonly deviceName: string | null;
  readonly onCreateCollection: (parentId: string | null, title: string) => void;
  readonly onDeleteTag: (tagId: string) => void;
  readonly onOpenPalette: () => void;
  readonly onOpenSettings: () => void;
  readonly onPendingRenameChange: (collectionId: string | null) => void;
  readonly onRenameCollection: (collectionId: string, title: string) => void;
  readonly onRenameTag: (tagId: string, name: string) => void;
  readonly onRootCreateChange: (open: boolean) => void;
  readonly onSelectCollection: (collectionId: string | null) => void;
  readonly onSelectTag: (tagId: string | null) => void;
  readonly onSelectView: (view: LibraryView) => void;
  /** Ids requested from the subcollection strip's context menu. */
  readonly requestedCreateId: string | null;
  readonly requestedRenameId: string | null;
  readonly onStripRequestChange: (
    createId: string | null,
    renameId: string | null
  ) => void;
  readonly pendingRenameId: string | null;
  readonly rootCreateOpen: boolean;
  readonly sourceRows: readonly SourceView[];
  readonly tagRows: readonly TagRow[];
}

export const Sidebar = (props: SidebarProps) => (
  <aside className="flex w-62 shrink-0 flex-col overflow-hidden px-2.5 pb-2.5">
    {isMacElectron ? (
      <div className="app-drag h-9 shrink-0" />
    ) : (
      <div className="h-2.5 shrink-0" />
    )}
    <div className="mb-2 flex h-8 shrink-0 items-center gap-2 px-2.5">
      <div className="flex items-center gap-1.5">
        <span className="font-display text-ink tracking-display text-lg leading-none font-extrabold">
          Linkrove
        </span>
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{
            background:
              "conic-gradient(from 220deg, #F6B73C, #E5484D, #B085F5, #4CC38A, #F6B73C)",
          }}
        />
      </div>
      <span className="flex-1" />
      <button
        aria-label="Settings"
        className="app-no-drag text-ink-faint hover:bg-ink/5 hover:text-ink rounded-md p-1.5"
        onClick={props.onOpenSettings}
        type="button"
      >
        <Settings className="size-4" strokeWidth={1.7} />
      </button>
    </div>

    <button
      className="bg-ink/5 text-ink-faint hover:bg-ink/10 app-no-drag rounded-row text-caption flex h-8 shrink-0 items-center gap-2 px-2.5"
      onClick={props.onOpenPalette}
      type="button"
    >
      <Search className="size-3.5 shrink-0" />
      <span className="flex-1 truncate text-left">Search bookmarks…</span>
      <kbd className="bg-surface text-ink-faint text-2xs rounded-md px-1.5 py-0.5 font-medium">
        {formatShortcut("K")}
      </kbd>
    </button>

    <LibrarySection
      activeView={
        props.activeCollectionId === null && props.activeTagId === null
          ? props.activeView
          : null
      }
      counts={props.counts}
      onSelect={props.onSelectView}
    />

    {/* px-1.5/-mx-1.5 widens the scroll container's clip box past the rows'
        focus rings without moving them; the aside's own padding absorbs it. */}
    <div className="-mx-1.5 mt-1 min-h-0 flex-1 overflow-y-auto px-1.5">
      <CollectionSection
        activeCollectionId={props.activeCollectionId}
        collections={props.collections}
        onCreateCollection={props.onCreateCollection}
        onPendingRenameChange={props.onPendingRenameChange}
        onRenameCollection={props.onRenameCollection}
        onRootCreateChange={props.onRootCreateChange}
        onSelectCollection={props.onSelectCollection}
        onStripRequestChange={props.onStripRequestChange}
        pendingRenameId={props.pendingRenameId}
        requestedCreateId={props.requestedCreateId}
        requestedRenameId={props.requestedRenameId}
        rootCreateOpen={props.rootCreateOpen}
      />
      <TagCloud
        activeTagId={props.activeTagId}
        onDeleteTag={props.onDeleteTag}
        onRenameTag={props.onRenameTag}
        onSelectTag={props.onSelectTag}
        rows={props.tagRows}
      />
    </div>

    <SidebarFooter
      connectedClientIds={props.connectedClientIds}
      deviceName={props.deviceName}
      onOpenSettings={props.onOpenSettings}
      sourceRows={props.sourceRows}
    />
  </aside>
);
