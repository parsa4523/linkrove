// SaveCard: the Doop card design for the masonry wall (canvas EC2CSitLTl).
// One shell, two layouts: photo (cover + bottom-gradient overlay body, blur
// source pill; failed covers fall back to a hue monogram placeholder) and
// plain (text-only, ink on surface). Identity lives in the bottom pill only.
import { useEffect, useState } from "react";

import { hueOf } from "../../../lib/site-detect";
import { ASPECT_CSS, DEFAULT_COVER_RATIO } from "../../../ui/aspect-ratio";
import { Favicon } from "./favicon";

export interface CardRow {
  readonly aspect?: string | null;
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

/** Cover crop per stored aspect; null (or unknown) keeps the design default. */
const coverRatioOf = (aspect: string | null | undefined): string => {
  if (aspect === "landscape" || aspect === "portrait" || aspect === "square") {
    return ASPECT_CSS[aspect];
  }
  return DEFAULT_COVER_RATIO;
};

const MAX_IMAGE_ATTEMPTS = 2;
const IMAGE_RETRY_DELAY_MS = 1500;

/** Hue-tinted monogram shown when a cover image hard-fails; keeps the wall
 * slot's height stable instead of leaving a dark void. */
const CoverPlaceholder = ({
  domain,
  title,
}: {
  readonly domain: string;
  readonly title: string;
}) => {
  const hue = hueOf(domain === "" ? title : domain);
  const letter = (domain[0] ?? title.trim()[0] ?? "?").toUpperCase();
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
      <span
        className="flex size-14 items-center justify-center rounded-2xl text-2xl font-bold text-white"
        style={{
          backgroundImage: `linear-gradient(135deg, hsl(${String(hue)} 70% 55%), hsl(${String((hue + 40) % 360)} 70% 42%))`,
        }}
      >
        {letter}
      </span>
      <span className="text-[11px] text-white/60">{domain}</span>
    </div>
  );
};

/** Lazy <img> that silently gives up after a few retries. Hidden until its
 * first load so the browser's broken-image glyph never flashes mid-retry. */
const ThumbImage = ({
  domain,
  src,
  title,
}: {
  readonly domain: string;
  readonly src: string;
  readonly title: string;
}) => {
  const [attempt, setAttempt] = useState(0);
  const [hardFailed, setHardFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setHardFailed(false);
    setLoaded(false);
  }, [src]);

  if (hardFailed) {
    return <CoverPlaceholder domain={domain} title={title} />;
  }
  return (
    <img
      alt=""
      className={`size-full object-cover transition-[opacity,transform] duration-500 ease-out group-hover:scale-105 ${
        loaded ? "opacity-100" : "opacity-0"
      }`}
      key={`${src}#${String(attempt)}`}
      loading="lazy"
      onLoad={() => {
        setLoaded(true);
      }}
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

interface SaveCardProps {
  readonly cover: string | null;
  readonly collectionName: string;
  readonly row: CardRow;
  readonly siteBrand: string | null;
  readonly siteDomain: string;
  readonly toneColor: string;
}

export const SaveCard = ({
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
          <div
            className="bg-surface-muted sc-cover w-full overflow-hidden"
            style={{ aspectRatio: coverRatioOf(row.aspect) }}
          >
            <ThumbImage domain={siteDomain} src={cover} title={row.title} />
          </div>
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
