// Per-site-type bookmark cards for the masonry grid. One shared shell +
// variant renderers driven by detectSite() — video thumbnails for YouTube,
// album-art cards for music, quote cards for social, repo cards for code, and
// a text-forward fallback. Cards are anchors (window-open handler → system
// browser) with hover-revealed edit-tags + trash; trashed cards show restore
// instead.
import { useSortable } from "@dnd-kit/sortable";
import type { ComponentType, ReactNode } from "react";
import { useEffect, useState } from "react";

import { useDndEdge } from "../dnd-context";
import { Favicon } from "./favicon";
import { detectSite } from "./site-detect";
import type { SiteInfo, SiteVariant } from "./site-detect";
import { usePageMetadata } from "./use-page-metadata";

export interface CardRow {
  readonly deletedAt: Date | null;
  readonly id: string;
  readonly kind: string;
  readonly parentId: string | null;
  /** group_concat of tag names joined by unit separators; sorted client-side. */
  readonly tagNames?: string | null;
  readonly title: string;
  readonly url: string | null;
}

interface BookmarkCardProps {
  readonly childCount: number | null;
  /** Position in the grid's SortableContext (keyboard intent derivation). */
  readonly index?: number;
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
  readonly onOpenFolder: (folderId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
}

const CARD_BASE_CLASS =
  "group relative mb-4 break-inside-avoid rounded-2xl border border-line bg-surface shadow-card transition-shadow duration-200 hover:shadow-float [content-visibility:auto] [contain-intrinsic-size:auto_320px]";

const TITLE_CLASS = "text-sm font-medium leading-snug text-ink";
const FAINT_CLASS = "text-ink-faint";

/** Deterministic two-stop gradient from the hostname-derived hue. */
const gradientFor = (hue: number): string =>
  `linear-gradient(135deg, hsl(${String(hue)} 42% 60%), hsl(${String((hue + 50) % 360)} 48% 36%))`;

/** Tinted pill classes per site variant — the mockup's little badges. */
const PILL_TONE: Record<SiteVariant, string> = {
  article: "bg-neutral-500/12 text-neutral-600",
  code: "bg-sky-500/12 text-sky-600",
  docs: "bg-blue-500/12 text-blue-600",
  image: "bg-pink-500/12 text-pink-600",
  music: "bg-emerald-500/12 text-emerald-600",
  shopping: "bg-amber-500/15 text-amber-600",
  social: "bg-violet-500/12 text-violet-600",
  video: "bg-violet-500/12 text-violet-600",
  youtube: "bg-red-500/12 text-red-600",
};

const titleDisplayOf = (title: string): string =>
  title === "" ? "Untitled" : title;

const COVER_TIMEOUT_MS = 3000;
const MAX_IMAGE_ATTEMPTS = 2;
const IMAGE_RETRY_DELAY_MS = 1500;

/** oEmbed cover-art cache shared across cards (oembed url → thumbnail). */
const coverCache = new Map<string, string>();

/**
 * Fetches Spotify cover art via the keyless, CORS-open oEmbed endpoint.
 * Any failure (offline, timeout, no metadata) returns null — the music card
 * falls back to its hostname-hue gradient art.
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
        // Offline / timeout / CORS — gradient art fallback renders instead.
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

interface CardLinkProps {
  readonly href: string;
  readonly title: string;
}

/** Invisible full-card anchor: clicks open the URL in the system browser.
 * Not draggable — the card shell owns the custom node-drag payload. */
const CardLink = ({ href, title }: CardLinkProps) => (
  <a
    aria-label={title}
    className="absolute inset-0 z-0 rounded-2xl"
    draggable={false}
    href={href}
    rel="noopener noreferrer"
    target="_blank"
  />
);

const TrashGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path
      d="M6 7.5h12M9.5 7.5V6a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 6v1.5m-7 0 .6 10a1.5 1.5 0 0 0 1.5 1.4h4.8a1.5 1.5 0 0 0 1.5-1.4l.6-10"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const TagGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path
      d="M3.7 10.7V5.2a1.5 1.5 0 0 1 1.5-1.5h5.5a2 2 0 0 1 1.42.59l7.79 7.79a2 2 0 0 1 0 2.83l-5.6 5.6a2 2 0 0 1-2.83 0l-7.79-7.79a2 2 0 0 1-.59-1.42Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="8.3" cy="8.3" r="1.2" fill="currentColor" stroke="none" />
  </svg>
);

const PencilGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path
      d="m16.5 4.5 3 3M4 20l.9-3.6L15.6 5.7a1.5 1.5 0 0 1 2.12 0l.58.58a1.5 1.5 0 0 1 0 2.12L7.6 19.1 4 20Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const MoveGlyph = () => (
  <svg
    aria-hidden
    className="size-3.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path
      d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.6a1.5 1.5 0 0 1 1.06.44l1.4 1.4a.5.5 0 0 0 .35.16H19A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M9 12h6.5m0 0-2.2-2.2M15.5 12l-2.2 2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

interface CardActionsProps {
  readonly deletedAt: Date | null;
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly rowId: string;
}

const ACTION_CLASS =
  "bg-surface/90 text-ink-soft shadow-card absolute top-2 z-10 rounded-full p-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:text-teal-600 focus-visible:opacity-100";

const CardActions = ({
  deletedAt,
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  rowId,
}: CardActionsProps) => {
  if (deletedAt !== null) {
    return (
      <button
        className="app-no-drag shadow-card absolute top-2 right-2 z-10 rounded-full bg-emerald-500/90 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500"
        onClick={() => {
          onRestore(rowId);
        }}
        type="button"
      >
        Restore
      </button>
    );
  }
  return (
    <>
      {onEditTags === undefined ? null : (
        <button
          aria-label="Edit tags"
          className={`${ACTION_CLASS} top-2 left-2`}
          onClick={() => {
            onEditTags(rowId);
          }}
          type="button"
        >
          <TagGlyph />
        </button>
      )}
      {onEdit === undefined ? null : (
        <button
          aria-label="Edit bookmark"
          className={`${ACTION_CLASS} left-11`}
          onClick={() => {
            onEdit(rowId);
          }}
          type="button"
        >
          <PencilGlyph />
        </button>
      )}
      {onMoveTo === undefined ? null : (
        <button
          aria-label="Move bookmark"
          className={`${ACTION_CLASS} left-[4.75rem]`}
          onClick={() => {
            onMoveTo(rowId);
          }}
          type="button"
        >
          <MoveGlyph />
        </button>
      )}
      <button
        aria-label="Trash bookmark"
        className="bg-surface/90 text-ink-soft shadow-card absolute top-2 right-2 z-10 rounded-full p-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:text-red-500 focus-visible:opacity-100"
        onClick={() => {
          onTrash(rowId);
        }}
        type="button"
      >
        <TrashGlyph />
      </button>
    </>
  );
};

interface CardPillProps {
  readonly children: React.ReactNode;
  readonly tone: string;
}

const CardPill = ({ children, tone }: CardPillProps) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone}`}
  >
    {children}
  </span>
);

/** Unit separator used by the grid query's group_concat — safe against tags
 * containing commas. */
const TAG_NAME_SEPARATOR = "\u001F";

const TAG_PILL_TONE = "bg-teal-500/12 text-teal-600 dark:text-teal-400";

const sortedTagNamesOf = (raw: string | null | undefined): string[] => {
  if (raw === null || raw === undefined || raw === "") {
    return [];
  }
  // group_concat order is unspecified — sort here; names are unique so
  // keying by name is safe.
  return raw.split(TAG_NAME_SEPARATOR).toSorted((a, b) => a.localeCompare(b));
};

/** Display-only #tag chips under the card footer. */
const CardTags = ({ names }: { names: string | null | undefined }) => {
  const sorted = sortedTagNamesOf(names);
  if (sorted.length === 0) {
    return null;
  }
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {sorted.map((name) => (
        <CardPill key={name} tone={TAG_PILL_TONE}>
          #{name}
        </CardPill>
      ))}
    </div>
  );
};

interface ThumbImageProps {
  readonly className?: string;
  readonly fallbackHue: number;
  readonly src: string | null;
}

/**
 * Lazy <img> that disappears on load error, revealing the gradient painted
 * on the parent media container behind it.
 */
const ThumbImage = ({ className, fallbackHue, src }: ThumbImageProps) => {
  const [attempt, setAttempt] = useState(0);
  const [hardFailed, setHardFailed] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setHardFailed(false);
  }, [src]);

  if (src === null || hardFailed) {
    return (
      <div
        className="absolute inset-0"
        style={{ backgroundImage: gradientFor(fallbackHue) }}
      />
    );
  }
  return (
    <img
      alt=""
      className={`absolute inset-0 size-full object-cover ${className ?? ""}`}
      key={`${src}#${String(attempt)}`}
      loading="lazy"
      onError={() => {
        // Image CDNs occasionally 429 on boot bursts — retry a couple of
        // times (key change remounts the img → fresh load) before falling
        // back to the gradient for good.
        if (attempt < MAX_IMAGE_ATTEMPTS) {
          window.setTimeout(
            () => {
              setAttempt(attempt + 1);
            },
            IMAGE_RETRY_DELAY_MS * (attempt + 1)
          );
        } else {
          setHardFailed(true);
        }
      }}
      src={src}
    />
  );
};

const MusicGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M9 18.5a3 3 0 1 1-2-2.83V6.2a1 1 0 0 1 .8-.98l8-1.6a1 1 0 0 1 1.2.98v10.4a3 3 0 1 1-2-2.83V7.61l-6 1.2v9.69Z" />
  </svg>
);

const BagGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M7 8V7a5 5 0 0 1 10 0v1h2.2a1 1 0 0 1 .99 1.1l-.9 9.9A2 2 0 0 1 17.3 21H6.7a2 2 0 0 1-1.99-1.99l-.9-9.9A1 1 0 0 1 4.8 8H7Zm2 0h6V7a3 3 0 0 0-6 0v1Z" />
  </svg>
);

const FolderGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.6a1.5 1.5 0 0 1 1.06.44l1.4 1.4a.5.5 0 0 0 .35.16H19A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z" />
  </svg>
);

const ImageGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm1.5 12.5h11L14 12l-2.5 3-2-2.5-3 4ZM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z" />
  </svg>
);

const PlayGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M8 5.5v13l11-6.5-11-6.5Z" />
  </svg>
);

interface CardCoverProps {
  readonly hue: number;
  readonly src: string | null;
}

/** Full-width 16:9 social-preview image at the top of a card. Fixed aspect
 * keeps CSS-column masonry stable while images stream in. */
const CardCover = ({ hue, src }: CardCoverProps) => (
  <div className="bg-surface-muted relative aspect-video w-full overflow-hidden rounded-t-2xl">
    <ThumbImage fallbackHue={hue} src={src} />
  </div>
);

interface VariantProps {
  readonly onEdit?: (nodeId: string) => void;
  readonly onEditTags?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
  readonly onOpenFolder: (folderId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
  readonly site: SiteInfo;
}

const YouTubeCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  // Channel/playlist pages have no video id — fall back to the page image.
  const pageMeta = usePageMetadata(site.thumbnailUrl === null ? row.url : null);
  const thumb = site.thumbnailUrl ?? pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      <div className="bg-surface-muted relative aspect-video w-full overflow-hidden rounded-t-2xl">
        <ThumbImage fallbackHue={site.hue} src={thumb} />
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex size-9 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm">
            <PlayGlyph className="ml-0.5 size-4 text-white" />
          </span>
        </span>
      </div>
      <div className="p-3 pt-2.5">
        <p className={`${TITLE_CLASS} line-clamp-2`}>
          {titleDisplayOf(row.title)}
        </p>
        <div className="mt-2 flex items-center gap-1.5">
          <CardPill tone={PILL_TONE.youtube}>
            <PlayGlyph className="size-2.5" />
            {site.brand ?? site.domain}
          </CardPill>
        </div>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const MusicCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const spotifyCover = useSpotifyCover(site.oembedUrl);
  const pageMeta = usePageMetadata(row.url);
  const cover = spotifyCover ?? pageMeta?.image ?? null;
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      <div
        className="relative aspect-square w-full overflow-hidden rounded-t-2xl"
        style={{ backgroundImage: gradientFor(site.hue) }}
      >
        {cover === null ? (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-white/25 backdrop-blur-sm">
              <MusicGlyph className="size-6 text-white" />
              <span className="absolute size-20 rounded-full border border-white/30" />
            </span>
          </span>
        ) : (
          <ThumbImage fallbackHue={site.hue} src={cover} />
        )}
      </div>
      <div className="p-3 pt-2.5">
        <p className={`${TITLE_CLASS} line-clamp-2`}>
          {titleDisplayOf(row.title)}
        </p>
        <div className="mt-2 flex items-center gap-1.5">
          <CardPill tone={PILL_TONE.music}>
            <MusicGlyph className="size-2.5" />
            {site.brand ?? site.domain}
          </CardPill>
        </div>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const SocialCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  const pageMeta = usePageMetadata(row.url);
  const cover = pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      {cover === null ? null : <CardCover hue={site.hue} src={cover} />}
      <div className={cover === null ? "p-4" : "p-3 pt-2.5"}>
        <p
          className={`text-ink leading-snug font-medium ${
            cover === null ? "line-clamp-5 text-[15px]" : "line-clamp-3 text-sm"
          }`}
        >
          {titleDisplayOf(row.title)}
        </p>
        <div className="mt-3 flex items-center gap-2">
          <Favicon
            host={site.domain}
            logoUrl={pageMeta?.logo ?? null}
            title={row.title}
          />
          <span className={`${FAINT_CLASS} text-xs`}>{site.domain}</span>
          <span className="ml-auto">
            <CardPill tone={PILL_TONE.social}>{site.brand ?? "Post"}</CardPill>
          </span>
        </div>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const CodeCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  const pageMeta = usePageMetadata(row.url);
  const cover = pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      {cover === null ? null : <CardCover hue={site.hue} src={cover} />}
      <div
        className={
          cover === null
            ? "rounded-t-2xl bg-neutral-900 px-3.5 py-3"
            : "px-3.5 pt-2.5"
        }
      >
        <p
          className={`truncate font-mono text-[13px] ${
            cover === null ? "text-neutral-100" : "text-ink-soft"
          }`}
        >
          {site.repoPath ?? site.domain}
        </p>
      </div>
      <div className="p-3 pt-2.5">
        <p className={`${TITLE_CLASS} line-clamp-2`}>
          {titleDisplayOf(row.title)}
        </p>
        <div className="mt-2 flex items-center gap-1.5">
          <Favicon
            host={site.domain}
            logoUrl={pageMeta?.logo ?? null}
            title={row.title}
          />
          <span className={`${FAINT_CLASS} text-xs`}>{site.domain}</span>
          <span className="ml-auto">
            <CardPill tone={PILL_TONE.code}>{site.brand ?? "Code"}</CardPill>
          </span>
        </div>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const DocsCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  const pageMeta = usePageMetadata(row.url);
  const cover = pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      {cover === null ? null : <CardCover hue={site.hue} src={cover} />}
      <div className={cover === null ? "p-4" : "p-3 pt-2.5"}>
        <div className="mb-2 flex items-center gap-2">
          <Favicon
            host={site.domain}
            logoUrl={pageMeta?.logo ?? null}
            title={row.title}
          />
          <span className={`${FAINT_CLASS} text-xs`}>
            {site.brand ?? site.domain}
          </span>
        </div>
        <p className={`${TITLE_CLASS} line-clamp-3`}>
          {titleDisplayOf(row.title)}
        </p>
        <p className={`mt-2 line-clamp-1 text-xs ${FAINT_CLASS}`}>
          {row.url ?? ""}
        </p>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const ShoppingCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  const pageMeta = usePageMetadata(row.url);
  const cover = pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      <div
        className="relative aspect-[4/3] w-full overflow-hidden rounded-t-2xl"
        style={{ backgroundImage: gradientFor(site.hue) }}
      >
        {cover === null ? null : (
          <ThumbImage fallbackHue={site.hue} src={cover} />
        )}
        <span className="absolute top-2 left-2 z-10">
          <CardPill tone="bg-white/85 text-neutral-800">
            {site.brand ?? site.domain}
          </CardPill>
        </span>
        {cover === null ? (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-white/25 backdrop-blur-sm">
              <BagGlyph className="size-5 text-white" />
            </span>
          </span>
        ) : null}
      </div>
      <div className="p-3 pt-2.5">
        <p className={`${TITLE_CLASS} line-clamp-2`}>
          {titleDisplayOf(row.title)}
        </p>
        <p className={`mt-1.5 text-xs ${FAINT_CLASS}`}>{site.domain}</p>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const ImageCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  const pageMeta = usePageMetadata(row.url);
  const cover = pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      <div
        className="relative aspect-square w-full overflow-hidden rounded-t-2xl"
        style={{ backgroundImage: gradientFor(site.hue) }}
      >
        {cover === null ? (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-white/25 backdrop-blur-sm">
              <ImageGlyph className="size-5 text-white" />
            </span>
          </span>
        ) : (
          <ThumbImage fallbackHue={site.hue} src={cover} />
        )}
      </div>
      <div className="p-3 pt-2.5">
        <p className={`${TITLE_CLASS} line-clamp-2`}>
          {titleDisplayOf(row.title)}
        </p>
        <div className="mt-2 flex items-center gap-1.5">
          <CardPill tone={PILL_TONE.image}>
            {site.brand ?? site.domain}
          </CardPill>
        </div>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const GenericCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  const pageMeta = usePageMetadata(row.url);
  const cover = pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      {cover === null ? (
        <div
          className="h-1.5 w-full rounded-t-2xl"
          style={{ backgroundImage: gradientFor(site.hue) }}
        />
      ) : (
        <CardCover hue={site.hue} src={cover} />
      )}
      <div className="p-3.5">
        <div className="mb-2 flex items-center gap-2">
          <Favicon
            host={site.domain}
            logoUrl={pageMeta?.logo ?? null}
            title={row.title}
          />
          <span className={`${FAINT_CLASS} text-xs`}>{site.domain}</span>
        </div>
        <p className={`${TITLE_CLASS} line-clamp-3`}>
          {titleDisplayOf(row.title)}
        </p>
        <p className={`mt-2 line-clamp-1 text-xs ${FAINT_CLASS}`}>
          {row.url ?? ""}
        </p>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

interface FolderCardProps {
  readonly childCount: number | null;
  readonly onEdit?: (nodeId: string) => void;
  readonly onMoveTo?: (nodeId: string) => void;
  readonly onOpenFolder: (folderId: string) => void;
  readonly onRestore: (nodeId: string) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly row: CardRow;
}

const countLabelOf = (childCount: number | null): string => {
  if (childCount === null) {
    return "";
  }
  if (childCount === 1) {
    return "1 item";
  }
  return `${String(childCount)} items`;
};

const FolderCard = ({
  childCount,
  onEdit,
  onMoveTo,
  onOpenFolder,
  onRestore,
  onTrash,
  row,
}: FolderCardProps) => {
  const trashed = row.deletedAt !== null;
  const countLabel = countLabelOf(childCount);
  // Div root: CardActions holds real buttons, so a button root would nest
  // them (invalid HTML — the card shell must not be a button itself).
  return (
    <div
      className={`${CARD_BASE_CLASS} app-no-drag text-left ${trashed ? "opacity-60 saturate-50" : ""}`}
    >
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      <button
        className="flex w-full items-center gap-3 p-3.5 text-left"
        onClick={() => {
          onOpenFolder(row.id);
        }}
        type="button"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15">
          <FolderGlyph className="size-4.5 text-amber-600" />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`${TITLE_CLASS} block truncate`}>
            {titleDisplayOf(row.title === "" ? "Untitled folder" : row.title)}
          </span>
          {countLabel === "" ? null : (
            <span className={`mt-0.5 block text-xs ${FAINT_CLASS}`}>
              {countLabel}
            </span>
          )}
        </span>
      </button>
    </div>
  );
};

const SeparatorRow = ({ row }: { row: CardRow }) => (
  <div
    className="mb-4 flex items-center gap-3 px-1 [column-span:all]"
    role="separator"
  >
    <p className="text-ink-faint text-xs font-medium">
      {row.title === "" ? "·" : row.title}
    </p>
    <span className="bg-line h-px flex-1" />
  </div>
);

const VideoCard = ({
  onEdit,
  onEditTags,
  onMoveTo,
  onRestore,
  onTrash,
  row,
  site,
}: VariantProps) => {
  const trashed = row.deletedAt !== null;
  const showLink = trashed ? false : row.url !== null;
  const pageMeta = usePageMetadata(row.url);
  const cover = pageMeta?.image ?? null;
  return (
    <article
      className={`${CARD_BASE_CLASS}${trashed ? " opacity-60 saturate-50" : ""}`}
    >
      {showLink ? (
        <CardLink href={row.url ?? ""} title={titleDisplayOf(row.title)} />
      ) : null}
      <CardActions
        deletedAt={row.deletedAt}
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onRestore={onRestore}
        onTrash={onTrash}
        rowId={row.id}
      />
      <div
        className="relative aspect-video w-full overflow-hidden rounded-t-2xl"
        style={{ backgroundImage: gradientFor(site.hue) }}
      >
        {cover === null ? null : (
          <ThumbImage fallbackHue={site.hue} src={cover} />
        )}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex size-9 items-center justify-center rounded-full bg-black/40 backdrop-blur-sm">
            <PlayGlyph className="ml-0.5 size-4 text-white" />
          </span>
        </span>
      </div>
      <div className="p-3 pt-2.5">
        <p className={`${TITLE_CLASS} line-clamp-2`}>
          {titleDisplayOf(row.title)}
        </p>
        <div className="mt-2 flex items-center gap-1.5">
          <CardPill tone={PILL_TONE.video}>
            {site.brand ?? site.domain}
          </CardPill>
        </div>
        <CardTags names={row.tagNames} />
      </div>
    </article>
  );
};

const VARIANT_COMPONENT: Record<SiteVariant, ComponentType<VariantProps>> = {
  article: GenericCard,
  code: CodeCard,
  docs: DocsCard,
  image: ImageCard,
  music: MusicCard,
  shopping: ShoppingCard,
  social: SocialCard,
  video: VideoCard,
  youtube: YouTubeCard,
};

/** Per-surface sortable disable: trashed rows opt out entirely; separators
 * stay droppable-but-not-draggable (parity with the HTML5 behavior). */
const sortableDisableOf = (
  live: boolean,
  kind: string
): boolean | { readonly draggable: boolean } => {
  if (!live) {
    return true;
  }
  return kind === "separator" ? { draggable: true } : false;
};

const RING_CLASS = " ring-offset-canvas ring-2 ring-teal-400 ring-offset-2";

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
  childCount,
  index,
  onEdit,
  onEditTags,
  onMoveTo,
  onOpenFolder,
  onRestore,
  onTrash,
  row,
}: BookmarkCardProps) => {
  const live = row.deletedAt === null;
  // No transform/transition styles: CSS multi-column reflow makes translated
  // rects wrong. Feedback = dim + DragOverlay + the insertion ring.
  const { attributes, isDragging, listeners, setNodeRef } = useSortable({
    data: {
      index,
      kind: row.kind,
      nodeId: row.id,
      title: row.title,
      type: "card",
      url: row.url,
    },
    disabled: sortableDisableOf(live, row.kind),
    id: row.id,
  });
  const dropEdge = useDndEdge(row.id);
  let body: ReactNode;
  if (row.kind === "folder") {
    body = (
      <FolderCard
        childCount={childCount}
        onEdit={onEdit}
        onMoveTo={onMoveTo}
        onOpenFolder={onOpenFolder}
        onRestore={onRestore}
        onTrash={onTrash}
        row={row}
      />
    );
  } else if (row.kind === "separator") {
    body = <SeparatorRow row={row} />;
  } else {
    const site = detectSite(row.url ?? "");
    const CardComponent = VARIANT_COMPONENT[site.variant];
    body = (
      <CardComponent
        onEdit={onEdit}
        onEditTags={onEditTags}
        onMoveTo={onMoveTo}
        onOpenFolder={onOpenFolder}
        onRestore={onRestore}
        onTrash={onTrash}
        row={row}
        site={site}
      />
    );
  }
  return (
    <div
      className={shellClassOf(isDragging, live, dropEdge)}
      ref={setNodeRef}
      {...attributes}
      {...listeners}
    >
      {body}
    </div>
  );
};
