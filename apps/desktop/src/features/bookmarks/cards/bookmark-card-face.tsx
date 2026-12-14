// CardFace: the SaveCard article (cover, badges, meta, spotlight sheen) shared
// by the wall slot, the drag-overlay clone, and the dev Card Gallery. CardFace
// binds Evolu + IPC cover/metadata loaders; CardFaceView is pure presentation.
import type { PageMetadata } from "@bookmark/extension-protocol";
import { bookmarkPatch } from "@bookmark/schema/writes";
import { useEffect, useRef } from "react";
import type { MouseEvent, PointerEvent } from "react";

import { applyLibraryWrites } from "../../../evolu/apply";
import { useEvolu } from "../../../evolu/store";
import type { ResolvedCover } from "../../../lib/bridge";
import { asNodeId } from "../../../lib/library";
import { detectSite } from "../../../lib/site-detect";
import { isValidUrl } from "../sheet/commits";
import { CardActions } from "./card-actions";
import type { CardRow, CardSize } from "./card-spec";
import { isFresh, tagNamesOf } from "./card-spec";
import { SaveCard } from "./save-card";
import { useCover } from "./use-cover";
import { usePageMetadata } from "./use-page-metadata";

const CARD_CLASS =
  "card-sheen group relative block overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition duration-200 hover:shadow-float";

const TRASHED_CLASS = " opacity-60 saturate-50";

export interface CardFaceViewProps {
  readonly collectionName: string;
  readonly cover: ResolvedCover | null;
  readonly metadata: PageMetadata | null;
  readonly onEdit?: (nodeId: string) => void;
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTagClick?: (tagName: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly sizeOverride?: CardSize | null;
  readonly toneColor: string;
}

/** Pure card article shell with cursor spotlight sheen, actions, and SaveCard. */
export const CardFaceView = ({
  collectionName,
  cover,
  metadata,
  onEdit,
  onPermanentDelete,
  onRestore,
  onTagClick,
  onToggleFavorite,
  onToggleSelect,
  onTrash,
  row,
  selected,
  selectionMode,
  sizeOverride,
  toneColor,
}: CardFaceViewProps) => {
  const live = row.deletedAt === null;
  const site = detectSite(row.url ?? "");
  const fresh = live && isFresh(row);
  const safeHref = row.url !== null && isValidUrl(row.url) ? row.url : null;
  const articleRef = useRef<HTMLElement | null>(null);
  const rectRef = useRef<DOMRect | null>(null);

  const handlePointerEnter = (): void => {
    if (!live || articleRef.current === null) {
      return;
    }
    rectRef.current = articleRef.current.getBoundingClientRect();
  };

  const handlePointerLeave = (): void => {
    rectRef.current = null;
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>): void => {
    if (!live || articleRef.current === null) {
      return;
    }
    const rect = rectRef.current ?? articleRef.current.getBoundingClientRect();
    rectRef.current = rect;
    articleRef.current.style.setProperty(
      "--mx",
      `${String(event.clientX - rect.left)}px`
    );
    articleRef.current.style.setProperty(
      "--my",
      `${String(event.clientY - rect.top)}px`
    );
  };

  const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (onToggleSelect === undefined) {
      return;
    }
    if (event.metaKey || event.ctrlKey || selectionMode === true) {
      event.preventDefault();
      event.stopPropagation();
      onToggleSelect(row.id, true);
    }
  };

  const handleArticleClick = (event: MouseEvent<HTMLElement>): void => {
    if (!live || onToggleSelect === undefined) {
      return;
    }
    if (event.metaKey || event.ctrlKey || selectionMode === true) {
      event.preventDefault();
      onToggleSelect(row.id, true);
    }
  };

  return (
    <article
      className={`${CARD_CLASS}${live ? "" : TRASHED_CLASS}${
        selected === true ? " outline-accent outline-2 -outline-offset-2" : ""
      }`}
      data-bookmark-id={row.id}
      data-selected={selected === true ? "true" : undefined}
      onClick={live ? handleArticleClick : undefined}
      onPointerEnter={live ? handlePointerEnter : undefined}
      onPointerLeave={live ? handlePointerLeave : undefined}
      onPointerMove={live ? handlePointerMove : undefined}
      ref={articleRef}
    >
      {live ? (
        <>
          <span aria-hidden className="card-sheen-spot" />
          <span aria-hidden className="card-sheen-border" />
        </>
      ) : null}
      {live && safeHref !== null ? (
        <a
          aria-label={row.title === "" ? "Untitled" : row.title}
          className="absolute inset-0 z-0 rounded-2xl"
          draggable={false}
          href={safeHref}
          onClick={handleLinkClick}
          rel="noopener noreferrer"
          target="_blank"
        />
      ) : null}
      <CardActions
        favorited={(row.favoritedAt ?? null) !== null}
        onEdit={onEdit}
        onPermanentDelete={onPermanentDelete}
        onRestore={onRestore}
        onToggleFavorite={onToggleFavorite}
        onToggleSelect={onToggleSelect}
        onTrash={onTrash}
        rowId={row.id}
        selected={selected}
        selectionMode={selectionMode}
        trashed={!live}
      />
      <SaveCard
        collectionName={collectionName}
        cover={cover}
        metadata={metadata}
        onTagClick={onTagClick}
        row={row}
        site={site}
        sizeOverride={sizeOverride}
        tags={tagNamesOf(row.tagNames)}
        toneColor={toneColor}
      />
      {fresh ? (
        <span
          aria-label="Recently synced"
          className="bg-fresh ring-surface absolute top-3 right-3 z-3 size-2 rounded-full ring-2 transition-opacity group-hover:opacity-0"
        />
      ) : null}
    </article>
  );
};

interface CardFaceProps {
  readonly collectionName: string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onPermanentDelete?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTagClick?: (tagName: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onToggleSelect?: (nodeId: string, additive: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly sizeOverride?: CardSize | null;
  readonly toneColor: string;
}

/** Evolu-wired SaveCard article with cover/metadata resolution and dims commit. */
export const CardFace = ({
  collectionName,
  onEdit,
  onPermanentDelete,
  onRestore,
  onTagClick,
  onToggleFavorite,
  onToggleSelect,
  onTrash,
  row,
  selected,
  selectionMode,
  sizeOverride,
  toneColor,
}: CardFaceProps) => {
  const live = row.deletedAt === null;
  const pageUrl = live && row.url !== null ? row.url : null;
  const cover = useCover(pageUrl);
  const metadata = usePageMetadata(pageUrl);
  const evolu = useEvolu();

  // One-time commit: the first resolve carrying dims writes them onto the
  // node, so later sessions render the ratio without re-resolving.
  const dimsCommitted = useRef(false);
  const missingDims =
    row.coverWidth === null ||
    row.coverWidth === undefined ||
    row.coverHeight === null ||
    row.coverHeight === undefined;
  const dimsToCommit = missingDims ? cover : null;
  useEffect(() => {
    if (
      dimsCommitted.current ||
      live === false ||
      dimsToCommit === null ||
      dimsToCommit.width === null ||
      dimsToCommit.height === null
    ) {
      return;
    }
    dimsCommitted.current = true;
    applyLibraryWrites(evolu, [
      bookmarkPatch(asNodeId(row.id), {
        coverHeight: dimsToCommit.height,
        coverWidth: dimsToCommit.width,
      }),
    ]);
  }, [dimsToCommit, evolu, live, row.id]);

  return (
    <CardFaceView
      collectionName={collectionName}
      cover={cover}
      metadata={metadata}
      onEdit={onEdit}
      onPermanentDelete={onPermanentDelete}
      onRestore={onRestore}
      onTagClick={onTagClick}
      onToggleFavorite={onToggleFavorite}
      onToggleSelect={onToggleSelect}
      onTrash={onTrash}
      row={row}
      selected={selected}
      selectionMode={selectionMode}
      sizeOverride={sizeOverride}
      toneColor={toneColor}
    />
  );
};
