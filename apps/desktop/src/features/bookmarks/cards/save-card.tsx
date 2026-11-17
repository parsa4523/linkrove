// SaveCard: the Doop card design for the masonry wall (canvas EC2CSitLTl).
// One shell, two layouts: photo (cover + bottom-gradient overlay body, blur
// source pill, optional media badge) and plain (text-only, ink on surface).
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { Favicon } from "./favicon";

export interface CardRow {
  readonly createdAt: Date | null;
  readonly deletedAt: Date | null;
  readonly favoritedAt?: Date | null;
  readonly id: string;
  readonly kind: string;
  readonly lastSeenAt: Date | null;
  readonly parentId: string | null;
  /** group_concat of tag names joined by unit separators; sorted client-side. */
  readonly tagNames?: string | null;
  readonly title: string;
  readonly updatedAt?: Date;
  readonly url: string | null;
}

const FRESH_WINDOW_MS = 120_000;
const EPOCH_CUTOFF_MS = 946_684_800_000;

const MIN = 60_000;
const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Design-style relative label: just now / 5m / 2h / 3d / Mar 2. */
export const savedLabelOf = (row: CardRow): string => {
  const created =
    row.createdAt !== null && row.createdAt.getTime() > EPOCH_CUTOFF_MS
      ? row.createdAt
      : (row.updatedAt ?? row.createdAt);
  if (created === null || created.getTime() <= EPOCH_CUTOFF_MS) {
    return "";
  }
  const diff = Date.now() - created.getTime();
  if (diff < MIN) {
    return "Saved just now";
  }
  if (diff < DAY) {
    return diff < HOUR
      ? `Saved ${String(Math.floor(diff / MIN))}m ago`
      : `Saved ${String(Math.floor(diff / HOUR))}h ago`;
  }
  if (diff < 7 * DAY) {
    return `Saved ${String(Math.floor(diff / DAY))}d ago`;
  }
  return `Saved ${created.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  })}`;
};

/** True when the node re-synced within the design's "fresh" window. */
export const isFresh = (row: CardRow): boolean =>
  row.lastSeenAt !== null &&
  row.lastSeenAt.getTime() > Date.now() - FRESH_WINDOW_MS;

export const titleDisplayOf = (title: string): string =>
  title === "" ? "Untitled" : title;

const MAX_IMAGE_ATTEMPTS = 2;
const IMAGE_RETRY_DELAY_MS = 1500;

/** Lazy <img> that silently gives up after a few retries. */
const ThumbImage = ({ src }: { readonly src: string }) => {
  const [attempt, setAttempt] = useState(0);
  const [hardFailed, setHardFailed] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setHardFailed(false);
  }, [src]);

  if (hardFailed) {
    return null;
  }
  return (
    <img
      alt=""
      className="size-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
      key={`${src}#${String(attempt)}`}
      loading="lazy"
      onError={() => {
        // Image CDNs occasionally 429 on boot bursts — retry a couple of
        // times (key change remounts the img → fresh load) before giving up.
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

/** Tone dot + meta line, the design's sc-meta. */
const CardMeta = ({
  label,
  tone,
}: {
  readonly label: string;
  readonly tone: string;
}) => (
  <p className="mt-2 flex items-center gap-1.5 text-[11px] leading-none">
    <span
      className="inline-block size-[7px] shrink-0 rounded-full"
      style={{ backgroundColor: tone }}
    />
    <span className="truncate">{label}</span>
  </p>
);

interface MediaBadgeProps {
  readonly children: ReactNode;
}

/** Blur pill pinned top-left on the media (design's sc-badge). */
const MediaBadge = ({ children }: MediaBadgeProps) => (
  <span className="absolute top-3 left-3 z-[3] inline-flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur-md">
    {children}
  </span>
);

interface SaveCardProps {
  readonly badge: ReactNode;
  readonly cover: string | null;
  readonly collectionName: string;
  readonly row: CardRow;
  readonly siteBrand: string | null;
  readonly siteDomain: string;
  readonly toneColor: string;
}

export const SaveCard = ({
  badge,
  cover,
  collectionName,
  row,
  siteBrand,
  siteDomain,
  toneColor,
}: SaveCardProps) => {
  const savedLabel = savedLabelOf(row);
  const meta = [collectionName, savedLabel].filter(Boolean).join(" · ");
  return (
    <>
      {cover === null ? (
        // Plain card (design variant="plain"): text-only, ink on surface.
        <div className="flex h-full min-h-28 flex-col p-3.5">
          <div className="text-ink-faint flex items-center gap-1.5 text-[11px] font-medium">
            <Favicon host={siteDomain} title={row.title} />
            <span className="truncate">{siteBrand ?? siteDomain}</span>
          </div>
          <p className="font-display text-[13px]/1.35 text-ink mt-2 line-clamp-3 font-semibold tracking-[-0.01em]">
            {titleDisplayOf(row.title)}
          </p>
          <div className="mt-auto pt-2">
            <CardMeta label={meta} tone={toneColor} />
          </div>
        </div>
      ) : (
        // Photo card: cover + overlay body on the design's bottom gradient.
        <div className="relative">
          <div className="bg-surface-muted aspect-[4/4.8] w-full overflow-hidden">
            <ThumbImage src={cover} />
          </div>
          {badge === null ? null : <MediaBadge>{badge}</MediaBadge>}
          <div className="absolute inset-x-0 bottom-0 px-3.5 pt-12 pb-3">
            <span
              aria-hidden
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(180deg, rgba(13,15,19,0) 0%, rgba(13,15,19,.32) 32%, rgba(13,15,19,.82) 100%)",
              }}
            />
            {/* Hover deepens the scrim additively over the base: ≈ .43 at the 32% stop, ≈ .87 at the bottom. */}
            <span
              aria-hidden
              className="absolute inset-0 opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-100"
              style={{
                background:
                  "linear-gradient(180deg, rgba(13,15,19,0) 0%, rgba(13,15,19,.16) 32%, rgba(13,15,19,.3) 100%)",
              }}
            />
            <span className="relative mb-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/15 px-2 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md">
              <Favicon host={siteDomain} title={row.title} />
              <span className="truncate">{siteBrand ?? siteDomain}</span>
            </span>
            <p className="font-display text-[13px]/1.35 relative line-clamp-2 font-semibold tracking-[-0.01em] text-white">
              {titleDisplayOf(row.title)}
            </p>
            <p className="relative mt-2 flex items-center gap-1.5 text-[11px] leading-none text-white/75">
              <span
                className="inline-block size-[7px] shrink-0 rounded-full"
                style={{ backgroundColor: toneColor }}
              />
              <span className="truncate">{meta}</span>
            </p>
          </div>
        </div>
      )}
    </>
  );
};
