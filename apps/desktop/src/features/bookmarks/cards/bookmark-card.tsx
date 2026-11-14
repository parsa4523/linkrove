// BookmarkCard: sortable shell + cover/badge resolution for the SaveCard
// design. Cover per variant: YouTube thumbs, Spotify oEmbed art, otherwise
// page-metadata og:image; no cover ⇒ plain card layout. Cards are anchors
// (system-browser open); trashed rows dim + restore and opt out of dnd.
import { useSortable } from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { useDndEdge } from "../dnd-context";
import { CardActions, MediaBadge, PlayBadge } from "./card-actions";
import { SaveCard, isFresh } from "./save-card";
import type { CardRow } from "./save-card";
import { detectSite } from "./site-detect";
import type { SiteInfo } from "./site-detect";
import { usePageMetadata } from "./use-page-metadata";

export type { CardRow } from "./save-card";

interface BookmarkCardProps {
  readonly collectionName: string;
  /** Position in the grid's SortableContext (keyboard intent derivation). */
  readonly index?: number;
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onToggleFavorite: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
  /** Collection-tone dot color (design palette, hashed per collection). */
  readonly toneColor: string;
}

const CARD_CLASS =
  "group relative block break-inside-avoid rounded-2xl border border-line bg-surface shadow-card transition-[box-shadow,transform] duration-200 hover:-translate-y-px hover:shadow-float [content-visibility:auto] [contain-intrinsic-size:auto_420px]";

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

/** Trashed rows opt out of dragging entirely. */
const sortableDisableOf = (live: boolean): boolean => !live;

const RING_CLASS = " ring-2 ring-accent ring-offset-2 ring-offset-canvas";

const shellClassOf = (
  isDragging: boolean,
  live: boolean,
  dropEdge: "after" | "before" | "into-over" | null
): string => {
  if (isDragging) {
    return "break-inside-avoid rounded-2xl opacity-40";
  }
  if (live && dropEdge !== null) {
    return `break-inside-avoid rounded-2xl${RING_CLASS}`;
  }
  return "break-inside-avoid rounded-2xl";
};

export const BookmarkCard = ({
  collectionName,
  index,
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onToggleFavorite,
  onTrash,
  row,
  toneColor,
}: BookmarkCardProps) => {
  const live = row.deletedAt === null;
  // No transform/transition styles on this wrapper: CSS multi-column reflow
  // makes translated rects wrong. Feedback = dim + DragOverlay + ring; the
  // hover raise lives on the inner article.
  const { attributes, isDragging, listeners, setNodeRef } = useSortable({
    data: {
      index,
      kind: row.kind,
      nodeId: row.id,
      title: row.title,
      type: "card",
      url: row.url,
    },
    disabled: sortableDisableOf(live),
    id: row.id,
  });
  const dropEdge = useDndEdge(row.id);
  const site = detectSite(row.url ?? "");
  const ytThumb = site.variant === "youtube" ? site.thumbnailUrl : null;
  const pageMeta = usePageMetadata(ytThumb === null ? row.url : null);
  const spotifyCover = useSpotifyCover(
    site.variant === "music" ? site.oembedUrl : null
  );
  const fallbackCover = pageMeta?.image ?? null;
  const cover = coverOf({
    fallback: fallbackCover,
    site,
    spotify: spotifyCover,
    ytThumb,
  });
  const badge = badgeOf(cover, site);
  const fresh = live && isFresh(row);
  return (
    <div
      className={shellClassOf(isDragging, live, dropEdge)}
      ref={setNodeRef}
      {...attributes}
      {...listeners}
    >
      <article className={`${CARD_CLASS}${live ? "" : TRASHED_CLASS}`}>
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
      </article>
    </div>
  );
};
