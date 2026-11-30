// BookmarksView: the panel interior for the bookmarks main view — toolbar,
// subcollection strip, onboarding card (first run), then the grid or list.
// Owns no data; App passes everything down.
import type { ReactNode } from "react";

import { OnboardingCard } from "../app/onboarding-card";
import { BookmarkGrid } from "./bookmark-grid";
import { ListView } from "./list-view";
import type { SortMode } from "./sort-rows";
import { SubcollectionStrip } from "./subcollection-strip";
import type { SubcollectionChip } from "./subcollection-strip";
import { Toolbar } from "./toolbar";
import type { Crumb } from "./toolbar";

export interface BookmarksViewProps {
  readonly activeTagName: string | null;
  readonly bookmarksLive: number;
  readonly crumbs: readonly Crumb[];
  readonly empty: ReactNode;
  readonly filterTerm: string;
  readonly gridProps: Omit<React.ComponentProps<typeof BookmarkGrid>, "empty">;
  readonly listProps: Omit<React.ComponentProps<typeof ListView>, "empty">;
  readonly onClearTag: (() => void) | undefined;
  readonly onCreate: () => void;
  readonly onEmptyArchive?: () => void;
  readonly onFilterTerm: (term: string) => void;
  readonly onOpenSettings: () => void;
  readonly onSelectCrumb: (collectionId: string | null) => void;
  readonly onSortMode: (mode: SortMode) => void;
  readonly onViewMode: (mode: "grid" | "list") => void;
  readonly pairedBrowsers: number;
  readonly rowsCount: number;
  readonly showOnboarding: boolean;
  readonly showStrip: boolean;
  readonly sortMode: SortMode;
  readonly subcollections: readonly SubcollectionChip[];
  readonly title: string;
  readonly viewMode: "grid" | "list";
}

export const BookmarksView = ({
  activeTagName,
  bookmarksLive,
  crumbs,
  empty,
  filterTerm,
  gridProps,
  listProps,
  onClearTag,
  onCreate,
  onEmptyArchive,
  onFilterTerm,
  onOpenSettings,
  onSelectCrumb,
  onSortMode,
  onViewMode,
  pairedBrowsers,
  rowsCount,
  showOnboarding,
  showStrip,
  sortMode,
  subcollections,
  title,
  viewMode,
}: BookmarksViewProps) => {
  const onboarding = showOnboarding ? (
    <OnboardingCard
      bookmarkCount={bookmarksLive}
      onAddBookmark={onCreate}
      onOpenSettings={onOpenSettings}
      pairedBrowsers={pairedBrowsers}
      sourcesHealthy
    />
  ) : null;
  return (
    <>
      <Toolbar
        countLabel={rowsCount.toLocaleString()}
        crumbs={crumbs}
        filterTerm={filterTerm}
        onClearTag={onClearTag}
        onCreate={onCreate}
        onEmptyArchive={onEmptyArchive}
        onFilterTerm={onFilterTerm}
        onSortMode={onSortMode}
        onSelectCrumb={onSelectCrumb}
        onViewMode={onViewMode}
        sortMode={sortMode}
        tagName={activeTagName}
        title={title}
        viewMode={viewMode}
      />
      {showStrip ? (
        <SubcollectionStrip chips={subcollections} onSelect={onSelectCrumb} />
      ) : null}
      {onboarding}
      {viewMode === "list" ? (
        <ListView {...listProps} empty={empty} />
      ) : (
        <BookmarkGrid {...gridProps} empty={empty} />
      )}
    </>
  );
};
