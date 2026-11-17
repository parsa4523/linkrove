// CardFace: the SaveCard article (cover resolution, badges, meta) shared by
// the wall slot and the drag-overlay clone. The cover is a locally captured
// ref resolved once per page in the main process (useCover); no cover ⇒
// plain card layout. Handlers are optional — the drag clone renders it inert.
import { motion } from "motion/react";

import { detectSite } from "../../../lib/site-detect";
import { HOVER_SPRING } from "../../../ui/motion";
import { CardActions } from "./card-actions";
import { SaveCard, isFresh } from "./save-card";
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
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
  readonly toneColor: string;
}

/** The SaveCard article with its cover art resolved (wall + drag clone). */
export const CardFace = ({
  collectionName,
  onEdit,
  onRestore,
  onToggleFavorite,
  onTrash,
  row,
  toneColor,
}: CardFaceProps) => {
  const live = row.deletedAt === null;
  const site = detectSite(row.url ?? "");
  const cover = useCover(live && row.url !== null ? row.url : null);
  const fresh = live && isFresh(row);
  return (
    <motion.article
      className={`${CARD_CLASS}${live ? "" : TRASHED_CLASS}`}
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
        onTrash={onTrash}
        rowId={row.id}
        trashed={!live}
      />
      <SaveCard
        cover={cover}
        collectionName={collectionName}
        row={row}
        siteBrand={site.brand}
        siteDomain={site.domain}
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
