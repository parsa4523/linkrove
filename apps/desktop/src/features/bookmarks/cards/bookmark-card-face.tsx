// CardFace: the SaveCard article (cover, badges, meta) shared by the wall
// slot and the drag-overlay clone. Handlers are optional — the drag clone
// renders it inert.
import { bookmarkPatch } from "@bookmark/schema/writes";
import { motion } from "motion/react";
import { useEffect, useRef } from "react";

import { applyLibraryWrites } from "../../../evolu/apply";
import { useEvolu } from "../../../evolu/store";
import { asNodeId } from "../../../lib/library";
import { detectSite } from "../../../lib/site-detect";
import { HOVER_SPRING } from "../../../ui/motion";
import { CardActions } from "./card-actions";
import { SaveCard, isFresh, tagNamesOf } from "./save-card";
import type { CardRow } from "./save-card";
import { useCover } from "./use-cover";

// Motion owns the transform (spring scale on hover); CSS keeps only the shadow.
const CARD_CLASS =
  "group relative block overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition-[box-shadow] duration-200 hover:shadow-float";

const TRASHED_CLASS = " opacity-60 saturate-50";

interface CardFaceProps {
  readonly collectionName: string;
  readonly onEdit?: (nodeId: string) => void;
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

/** The SaveCard article with its cover art resolved (wall + drag clone). */
export const CardFace = ({
  collectionName,
  onEdit,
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
  const site = detectSite(row.url ?? "");
  const cover = useCover(live && row.url !== null ? row.url : null);
  const fresh = live && isFresh(row);
  const evolu = useEvolu();
  // One-time commit: the first resolve carrying dims writes them onto the
  // node, so later sessions render the ratio without re-resolving. The row
  // refetch (coverWidth/coverHeight set) flips the guard off for good.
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
  return (
    <motion.article
      className={`${CARD_CLASS}${live ? "" : TRASHED_CLASS}${
        selected === true ? " card-selected" : ""
      }`}
      // Hover reads as grow-into-shadow (user rejected vertical lift), shadow deepens via hover:shadow-float CSS.
      transition={HOVER_SPRING}
      whileHover={live ? { scale: 1.02 } : undefined}
      whileTap={live ? { scale: 0.99 } : undefined}
    >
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
        onTagClick={onTagClick}
        row={row}
        siteBrand={site.brand}
        siteDomain={site.domain}
        tags={tagNamesOf(row.tagNames)}
        toneColor={toneColor}
      />
      {fresh ? (
        <span
          aria-label="Recently synced"
          className="fresh-dot bg-fresh ring-surface absolute top-3 right-3 z-[3] size-2 rounded-full ring-2 transition-opacity group-hover:opacity-0"
        />
      ) : null}
    </motion.article>
  );
};
