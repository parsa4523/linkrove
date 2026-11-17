// CardFace: the SaveCard article (cover resolution, badges, meta) shared by
// the wall slot and the drag-overlay clone. Cover per variant: YouTube
// thumbs, Spotify oEmbed art, otherwise page-metadata og:image; no cover ⇒
// plain card layout. Handlers are optional — the drag clone renders it inert.
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { HOVER_SPRING } from "../../../ui/motion";
import { CardActions, MediaBadge, PlayBadge } from "./card-actions";
import { SaveCard, isFresh } from "./save-card";
import type { CardRow } from "./save-card";
import { detectSite } from "./site-detect";
import type { SiteInfo } from "./site-detect";
import { usePageMetadata } from "./use-page-metadata";

// Motion owns the transform (spring scale on hover); CSS keeps only the shadow.
const CARD_CLASS =
  "group relative block overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition-[box-shadow] duration-200 hover:shadow-float";

const TRASHED_CLASS = " opacity-60 saturate-50";

const COVER_TIMEOUT_MS = 3000;

/** oEmbed cover-art cache shared across cards (oembed url → thumbnail). */
const coverCache = new Map<string, string>();

/**
 * Fetches Spotify cover art via the keyless, CORS-open oEmbed endpoint.
 * Any failure (offline, timeout, no metadata) returns null — the card falls
 * back to its plain layout.
 */
const useSpotifyCover = (oembedUrl: string | null): string | null => {
  const [cover, setCover] = useState<string | null>(() =>
    oembedUrl === null ? null : (coverCache.get(oembedUrl) ?? null)
  );
  useEffect(() => {
    if (oembedUrl === null) {
      return;
    }
    const cached = coverCache.get(oembedUrl);
    if (cached !== undefined) {
      setCover(cached);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
    }, COVER_TIMEOUT_MS);
    const loadCover = async (): Promise<void> => {
      try {
        const response = await fetch(oembedUrl, { signal: controller.signal });
        if (!response.ok) {
          return;
        }
        const data: unknown = await response.json();
        const thumbnail =
          typeof data === "object" &&
          data !== null &&
          "thumbnail_url" in data &&
          typeof data.thumbnail_url === "string"
            ? data.thumbnail_url
            : null;
        if (thumbnail !== null) {
          coverCache.set(oembedUrl, thumbnail);
          setCover(thumbnail);
        }
      } catch {
        // Offline / timeout / CORS — plain layout renders instead.
      }
    };
    void loadCover();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [oembedUrl]);
  return cover;
};

interface CoverInput {
  readonly fallback: string | null;
  readonly site: SiteInfo;
  readonly spotify: string | null;
  readonly ytThumb: string | null;
}

/** Variant-specific cover: YouTube thumb / Spotify art / og:image. */
const coverOf = (input: CoverInput): string | null => {
  const { fallback, site, spotify, ytThumb } = input;
  if (site.variant === "youtube") {
    return ytThumb ?? fallback;
  }
  if (site.variant === "music") {
    return spotify ?? fallback;
  }
  return fallback;
};

/** Media badge pill for covers (play glyph + brand for video sources). */
const badgeOf = (cover: string | null, site: SiteInfo): ReactNode => {
  if (cover === null) {
    return null;
  }
  if (site.variant === "youtube" || site.variant === "video") {
    return <PlayBadge brand={site.brand ?? "Video"} />;
  }
  return <MediaBadge>{site.brand ?? site.domain}</MediaBadge>;
};

interface CardFaceProps {
  readonly collectionName: string;
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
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
  onEditTags,
  onMoveTo,
  onRestore,
  onToggleFavorite,
  onTrash,
  row,
  toneColor,
}: CardFaceProps) => {
  const live = row.deletedAt === null;
  const site = detectSite(row.url ?? "");
  const ytThumb = site.variant === "youtube" ? site.thumbnailUrl : null;
  const pageMeta = usePageMetadata(ytThumb === null ? row.url : null);
  const spotifyCover = useSpotifyCover(
    site.variant === "music" ? site.oembedUrl : null
  );
  const cover = coverOf({
    fallback: pageMeta?.image ?? null,
    site,
    spotify: spotifyCover,
    ytThumb,
  });
  const badge = badgeOf(cover, site);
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
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onToggleFavorite={onToggleFavorite}
        onTrash={onTrash}
        rowId={row.id}
        trashed={!live}
      />
      <SaveCard
        badge={badge}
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
