import type { SourceView } from "../../lib/library";
// Sidebar: the design's left rail — drag strip (traffic lights), wordmark,
// ⌘K search row, Library / Collections / Browsers / Tags sections and the sync +
// user footer. 232px, transparent over the canvas.
import { SearchGlyph } from "../bookmarks/glyphs";
import type { TagRow } from "../tags/tag-cloud";
import { TagCloud } from "../tags/tag-cloud";
import { BrowserSection } from "./browser-section";
import type { SidebarCollection } from "./collection-section";
import { CollectionSection } from "./collection-section";
import type { LibraryCounts, LibraryView } from "./library-section";
import { LibrarySection } from "./library-section";
import { SidebarFooter } from "./sidebar-footer";

interface SidebarProps {
  readonly activeCollectionId: string | null;
  readonly activeTagId: string | null;
  readonly activeView: LibraryView;
  readonly counts: LibraryCounts;
  readonly deviceName: string | null;
  readonly collections: SidebarCollection[];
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
  readonly pendingRenameId: string | null;
  readonly rootCreateOpen: boolean;
  readonly sourceRows: readonly SourceView[];
  readonly tagRows: readonly TagRow[];
}

export const Sidebar = (props: SidebarProps) => (
  <aside className="flex w-58 shrink-0 flex-col overflow-auto pr-3 pb-3 pl-3">
    <div className="app-drag h-9 shrink-0" />
    <div className="flex items-baseline gap-1 px-2.5 pb-2.5">
      <span className="font-display text-ink text-[18px] leading-none font-extrabold tracking-[-0.02em]">
        Bookmark
      </span>
      <span
        aria-hidden
        className="size-2 self-center rounded-full"
        style={{
          background:
            "conic-gradient(from 220deg, #F6B73C, #E5484D, #B085F5, #4CC38A, #F6B73C)",
        }}
      />
    </div>
    <button
      className="bg-ink/5 text-ink-faint hover:bg-ink/10 app-no-drag rounded-row flex h-[34px] items-center gap-2 px-2.5 text-[13px]"
      onClick={props.onOpenPalette}
      type="button"
    >
      <SearchGlyph className="size-3.5" />
      <span className="flex-1 text-left">Search bookmarks…</span>
      <kbd className="bg-surface text-ink-faint rounded-md px-1.5 py-1 text-[11px] font-medium">
        ⌘K
      </kbd>
    </button>
    <LibrarySection
      activeView={props.activeView}
      counts={props.counts}
      onSelect={props.onSelectView}
    />
    <CollectionSection
      activeCollectionId={props.activeCollectionId}
      collections={props.collections}
      onCreateCollection={props.onCreateCollection}
      onPendingRenameChange={props.onPendingRenameChange}
      onRenameCollection={props.onRenameCollection}
      onRootCreateChange={props.onRootCreateChange}
      onSelectCollection={props.onSelectCollection}
      pendingRenameId={props.pendingRenameId}
      rootCreateOpen={props.rootCreateOpen}
    />
    <BrowserSection rows={props.sourceRows} />
    <TagCloud
      activeTagId={props.activeTagId}
      onDeleteTag={props.onDeleteTag}
      onRenameTag={props.onRenameTag}
      onSelectTag={props.onSelectTag}
      rows={props.tagRows}
    />
    <SidebarFooter
      deviceName={props.deviceName}
      onOpenSettings={props.onOpenSettings}
    />
  </aside>
);
