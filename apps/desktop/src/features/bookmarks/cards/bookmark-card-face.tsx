// CardFace: the SaveCard article (cover, badges, meta, spotlight sheen) shared
// by the wall slot and the drag-overlay clone. Handlers are optional — the drag
// clone renders it inert. Hover uses a cursor-tracking spotlight sheen with
// zero vertical lift.
import { bookmarkPatch } from "@bookmark/schema/writes";
import { useEffect, useRef } from "react";
import type { PointerEvent } from "react";

import { applyLibraryWrites } from "../../../evolu/apply";
import { useEvolu } from "../../../evolu/store";
import { asNodeId } from "../../../lib/library";
import { detectSite } from "../../../lib/site-detect";
import { CardActions } from "./card-actions";
import { SaveCard, isFresh, tagNamesOf } from "./save-card";
import type { CardRow } from "./save-card";
import { useCover } from "./use-cover";
import { usePageMetadata } from "./use-page-metadata";

const CARD_CLASS =
  "card-sheen group relative block overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition-[box-shadow,border-color] duration-200 hover:shadow-float";

const TRASHED_CLASS = " opacity-60 saturate-50";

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
  readonly toneColor: string;
}

/** The SaveCard article with its cover art and cursor spotlight sheen. */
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
  toneColor,
}: CardFaceProps) => {
  const live = row.deletedAt === null;
  const pageUrl = live && row.url !== null ? row.url : null;
  const site = detectSite(row.url ?? "");
  const cover = useCover(pageUrl);
  const metadata = usePageMetadata(pageUrl);
  const fresh = live && isFresh(row);
  const evolu = useEvolu();
  const articleRef = useRef<HTMLElement | null>(null);

  // One-time commit: the first resolve carrying dims writes them onto the
  // node, so later sessions render the ratio without re-resolving.
  const dimsCommitted = useRef(false);
  const dimsToCommit =
    row.coverWidth === null || row.coverHeight === null ? cover : null;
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

  const handlePointerMove = (event: PointerEvent<HTMLElement>): void => {
    if (!live || articleRef.current === null) {
      return;
    }
    const rect = articleRef.current.getBoundingClientRect();
    articleRef.current.style.setProperty(
      "--mx",
      `${String(event.clientX - rect.left)}px`
    );
    articleRef.current.style.setProperty(
      "--my",
      `${String(event.clientY - rect.top)}px`
    );
  };

  return (
    <article
      className={`${CARD_CLASS}${live ? "" : TRASHED_CLASS}${
        selected === true ? " card-selected" : ""
      }`}
      onPointerMove={live ? handlePointerMove : undefined}
      ref={articleRef}
    >
      {live ? (
        <>
          <span aria-hidden className="card-sheen-spot" />
          <span aria-hidden className="card-sheen-border" />
        </>
      ) : null}
      {live && row.url !== null ? (
        <a
          aria-label={row.title === "" ? "Untitled" : row.title}
          className="absolute inset-0 z-0 rounded-2xl"
          draggable={false}
          href={row.url}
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
        tags={tagNamesOf(row.tagNames)}
        toneColor={toneColor}
      />
      {fresh ? (
        <span
          aria-label="Recently synced"
          className="fresh-dot bg-fresh ring-surface absolute top-3 right-3 z-[3] size-2 rounded-full ring-2 transition-opacity group-hover:opacity-0"
        />
      ) : null}
    </article>
  );
};
