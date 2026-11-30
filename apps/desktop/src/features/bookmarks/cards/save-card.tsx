// SaveCard: Adaptive Hybrid + Alive Site Cards.
// Routes cards by cover ratio & SiteVariant: tall visuals and music stay
// full-bleed; 1.91:1 OG / YouTube / Shopping split cleanly (artwork on top,
// metadata below); small square icons tuck into an inset thumbnail; GitHub,
// Social, and No-cover cards render rich typographic/native layouts.
import type {
  PageMetadata,
  RichPageMetadata,
} from "@bookmark/extension-protocol";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import type { ResolvedCover } from "../../../lib/bridge";
import type { SiteInfo, SiteVariant } from "../../../lib/site-detect";
import { hueOf } from "../../../lib/site-detect";
import { ASPECT_CSS, DEFAULT_COVER_RATIO } from "../../../ui/aspect-ratio";
import { Favicon } from "./favicon";
import { useCapturedImage } from "./use-cover";

export interface CardRow {
  readonly aspect?: string | null;
  readonly coverHeight?: number | null;
  readonly coverWidth?: number | null;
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

const GENERIC_PLACEHOLDER_RE =
  /^(?:untitled|spotify(?:\s*[-–—]\s*web player|\s+web player)?|youtube|apple music|soundcloud|bandcamp|x|twitter|reddit|github)$/iu;

const isPlaceholderTitle = (
  rawTitle: string,
  domain: string,
  brand: string | null
): boolean => {
  const trimmed = rawTitle.trim();
  if (trimmed === "") {
    return true;
  }
  const lower = trimmed.toLowerCase();
  if (GENERIC_PLACEHOLDER_RE.test(lower)) {
    return true;
  }
  if (lower === domain.toLowerCase() || /^https?:\/\//u.test(lower)) {
    return true;
  }
  return brand !== null && lower === brand.toLowerCase();
};

export const displayTitleOf = (
  rowTitle: string,
  domain: string,
  brand: string | null,
  metadata: PageMetadata | null
): string => {
  const fetched = metadata?.title?.trim() ?? "";
  if (
    fetched !== "" &&
    !isPlaceholderTitle(fetched, domain, brand) &&
    isPlaceholderTitle(rowTitle, domain, brand)
  ) {
    return fetched;
  }
  return titleDisplayOf(rowTitle);
};

/** Split CardRow.tagNames — group_concat joins tag names on unit separators. */
export const tagNamesOf = (raw: string | null | undefined): string[] =>
  raw === null || raw === undefined || raw === ""
    ? []
    : raw
        .split("\u001F")
        .map((tag) => tag.trim())
        .filter(Boolean);

// Dynamic ratio band: natural ratio clamped between tall portrait (2:3) and OG.
const MIN_DYNAMIC_RATIO = 0.65;
const MAX_DYNAMIC_RATIO = 2.2;
const SMALL_ICON_MAX_PX = 420;
const TALL_RATIO_CUTOFF = 0.92;
const SQUARE_MIN_RATIO = 0.8;
const SQUARE_MAX_RATIO = 1.25;

interface CoverDims {
  readonly height?: number | null;
  readonly width?: number | null;
}

const numericRatioOf = (dims: CoverDims): number | null => {
  const { height, width } = dims;
  if (
    height === null ||
    height === undefined ||
    width === null ||
    width === undefined ||
    height <= 0 ||
    width <= 0
  ) {
    return null;
  }
  return width / height;
};

/**
 * Cover crop precedence: an explicit aspect override wins, then the natural
 * dims (live resolution first, committed row dims second) clamped to the
 * dynamic band, then the design default.
 */
export const coverRatioOf = (
  aspect: string | null | undefined,
  dims: CoverDims
): string => {
  if (aspect === "landscape" || aspect === "portrait" || aspect === "square") {
    return ASPECT_CSS[aspect];
  }
  const ratio = numericRatioOf(dims);
  if (ratio !== null && dims.width !== undefined && dims.height !== undefined) {
    if (ratio < MIN_DYNAMIC_RATIO) {
      return `${String(MIN_DYNAMIC_RATIO)} / 1`;
    }
    if (ratio > MAX_DYNAMIC_RATIO) {
      return `${String(MAX_DYNAMIC_RATIO)} / 1`;
    }
    return `${String(dims.width)} / ${String(dims.height)}`;
  }
  return DEFAULT_COVER_RATIO;
};

export type CardLayoutMode =
  | "code"
  | "full-bleed"
  | "inset-square"
  | "plain"
  | "social"
  | "split";

export const isSmallSquareCover = (dims: CoverDims): boolean => {
  const ratio = numericRatioOf(dims);
  if (
    ratio === null ||
    dims.width === null ||
    dims.width === undefined ||
    dims.height === null ||
    dims.height === undefined
  ) {
    return false;
  }
  return (
    dims.width <= SMALL_ICON_MAX_PX &&
    dims.height <= SMALL_ICON_MAX_PX &&
    ratio >= SQUARE_MIN_RATIO &&
    ratio <= SQUARE_MAX_RATIO
  );
};

const isDynamicAspect = (aspect: string | null | undefined): boolean =>
  aspect === null || aspect === undefined;

const coverlessLayoutOf = (
  variant: SiteVariant,
  repoPath: string | null
): CardLayoutMode => {
  if (variant === "code" && repoPath !== null) {
    return "code";
  }
  return variant === "social" ? "social" : "plain";
};

const isFullBleedCovered = (input: {
  readonly aspect: string | null | undefined;
  readonly ratio: number | null;
  readonly variant: SiteVariant;
}): boolean => {
  const { aspect, ratio, variant } = input;
  if (aspect === "portrait") {
    return true;
  }
  if (isDynamicAspect(aspect) && ratio !== null && ratio < TALL_RATIO_CUTOFF) {
    return true;
  }
  return (
    variant === "music" && (isDynamicAspect(aspect) || aspect === "square")
  );
};

/** Pure layout routing: Adaptive Hybrid + Site Variants. */
export const cardLayoutOf = (input: {
  readonly aspect: string | null | undefined;
  readonly coverSource: ResolvedCover["source"] | null;
  readonly dims: CoverDims;
  readonly hasCover: boolean;
  readonly repoPath: string | null;
  readonly variant: SiteVariant;
}): CardLayoutMode => {
  const { aspect, dims, hasCover, repoPath, variant } = input;
  if (!hasCover) {
    return coverlessLayoutOf(variant, repoPath);
  }
  const dynamic = isDynamicAspect(aspect);
  if (variant === "code" && repoPath !== null && dynamic) {
    return "code";
  }
  const ratio = numericRatioOf(dims);
  if (isFullBleedCovered({ aspect, ratio, variant })) {
    return "full-bleed";
  }
  const docsSquare =
    variant === "docs" && ratio !== null && ratio <= SQUARE_MAX_RATIO;
  if (dynamic && (isSmallSquareCover(dims) || docsSquare)) {
    return "inset-square";
  }
  return variant === "social" && dynamic ? "social" : "split";
};

interface ContextPill {
  readonly accent: string | null;
  readonly glyph: string | null;
  readonly label: string;
}

const PRICE_RE = /(?<price>(?:[$€£¥]\s?\d[\d.,]*)|(?:\d[\d.,]*\s?[€£]))/u;
const DURATION_RE = /(?<duration>\b\d{1,2}h\s?\d{1,2}m\b|\b\d{1,3}:\d{2}\b)/u;

export const extractPriceBadge = (
  title: string,
  description: string | null | undefined
): string | null => {
  const fromTitle = PRICE_RE.exec(title)?.groups?.price;
  if (fromTitle !== undefined) {
    return fromTitle.trim();
  }
  const fromDesc =
    description === null || description === undefined
      ? undefined
      : PRICE_RE.exec(description)?.groups?.price;
  return fromDesc === undefined ? null : fromDesc.trim();
};

const extractDurationBadge = (
  title: string,
  description: string | null | undefined
): string | null => {
  const fromTitle = DURATION_RE.exec(title)?.groups?.duration;
  if (fromTitle !== undefined) {
    return fromTitle.trim();
  }
  const fromDesc =
    description === null || description === undefined
      ? undefined
      : DURATION_RE.exec(description)?.groups?.duration;
  return fromDesc === undefined ? null : fromDesc.trim();
};

const shoppingPillOf = (
  brand: string | null,
  price: string | null
): ContextPill | null => {
  if (price !== null) {
    return { accent: null, glyph: null, label: price };
  }
  return brand === null
    ? null
    : { accent: "#d97e35", glyph: "◇", label: brand };
};

const contextPillOf = (input: {
  readonly brand: string | null;
  readonly description: string | null;
  readonly mode: CardLayoutMode;
  readonly rich: RichPageMetadata | null;
  readonly title: string;
  readonly variant: SiteVariant;
}): ContextPill | null => {
  const { brand, description, mode, rich, title, variant } = input;
  if (variant === "youtube" || variant === "video") {
    return {
      accent: variant === "youtube" ? "#ef4444" : "#8b5cf6",
      glyph: "▶",
      label:
        rich?.duration ??
        extractDurationBadge(title, description) ??
        brand ??
        "Video",
    };
  }
  if (variant === "music") {
    return {
      accent: "#1db954",
      glyph: "♫",
      label:
        rich?.duration ??
        extractDurationBadge(title, description) ??
        brand ??
        "Music",
    };
  }
  if (variant === "shopping") {
    return shoppingPillOf(
      brand,
      rich?.price ?? extractPriceBadge(title, description)
    );
  }
  return variant === "image" && mode === "full-bleed" && brand !== null
    ? { accent: "#e11d48", glyph: null, label: brand }
    : null;
};

const MAX_IMAGE_ATTEMPTS = 2;
const IMAGE_RETRY_DELAY_MS = 1500;

/** Hue-tinted monogram shown when a cover image hard-fails. */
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
        className="flex size-12 items-center justify-center rounded-2xl text-xl font-bold text-white"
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

/**
 * Captured-blob <img> that never stalls behind lazy intersection deferral or
 * hides already-cached local `capture://` images at opacity-0 on remount.
 */
const ThumbImage = ({
  domain,
  fit = "cover",
  src,
  title,
}: {
  readonly domain: string;
  readonly fit?: "contain" | "cover";
  readonly src: string;
  readonly title: string;
}) => {
  const isLocalCapture = src.startsWith("capture://");
  const [attempt, setAttempt] = useState(0);
  const [hardFailed, setHardFailed] = useState(false);
  const [loaded, setLoaded] = useState(isLocalCapture);

  useEffect(() => {
    setAttempt(0);
    setHardFailed(false);
    setLoaded(isLocalCapture);
  }, [isLocalCapture, src]);

  if (hardFailed) {
    return <CoverPlaceholder domain={domain} title={title} />;
  }
  return (
    <img
      alt=""
      className={`size-full ${
        fit === "contain" ? "object-contain" : "object-cover"
      } transition-opacity duration-150 ease-out ${
        loaded ? "opacity-100" : "opacity-0"
      }`}
      decoding="async"
      key={`${src}#${String(attempt)}`}
      loading={isLocalCapture ? "eager" : "lazy"}
      onError={() => {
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
      onLoad={() => {
        setLoaded(true);
      }}
      ref={(el) => {
        if (el !== null && el.complete && el.naturalWidth > 0 && !loaded) {
          setLoaded(true);
        }
      }}
      src={src}
    />
  );
};

const FloatingContextPill = ({
  favicon,
  pill,
}: {
  readonly favicon?: ReactNode;
  readonly pill: ContextPill;
}) => (
  <span className="favicon-on-dark pointer-events-none absolute top-2.5 left-2.5 z-[3] inline-flex max-w-[calc(100%-5rem)] items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[10.5px] font-semibold tracking-[-0.01em] text-white backdrop-blur-md">
    {favicon ??
      (pill.accent === null ? null : (
        <span
          aria-hidden
          className="flex size-3 shrink-0 items-center justify-center rounded-full text-[8px] leading-none text-white"
          style={{ backgroundColor: pill.accent }}
        >
          {pill.glyph ?? ""}
        </span>
      ))}
    <span className="truncate">{pill.label}</span>
  </span>
);

const BrandRow = ({
  brand,
  domain,
  logoUrl,
  pageUrl,
  title,
}: {
  readonly brand: string | null;
  readonly domain: string;
  readonly logoUrl: string | null;
  readonly pageUrl: string | null;
  readonly title: string;
}) => (
  <div className="text-ink-faint flex min-w-0 items-center gap-1.5 text-[11px] font-medium">
    <Favicon host={domain} logoUrl={logoUrl} pageUrl={pageUrl} title={title} />
    <span className="truncate">{brand ?? domain}</span>
  </div>
);

/** Tone dot + meta line, the design's sc-meta. */
const CardMeta = ({
  compact = false,
  label,
  light = false,
  tone,
}: {
  readonly compact?: boolean;
  readonly label: string;
  readonly light?: boolean;
  readonly tone: string;
}) => (
  <p
    className={`${compact ? "" : "mt-2 "}flex min-w-0 items-center gap-1.5 text-[11px] leading-none ${
      light ? "text-white/75" : "text-ink-faint"
    }`}
  >
    <span
      className="inline-block size-[7px] shrink-0 rounded-full"
      style={{ backgroundColor: tone }}
    />
    <span className="truncate">{label}</span>
  </p>
);

const CHIP_CLASS_PHOTO = "bg-white/15 backdrop-blur-md text-white/90";
const CHIP_CLASS_PLAIN = "bg-sunk text-ink-2";
const MAX_TAG_CHIPS = 3;

const CardTags = ({
  compact = false,
  onTagClick,
  tags,
  variant,
}: {
  readonly compact?: boolean;
  readonly onTagClick?: (tagName: string) => void;
  readonly tags: readonly string[];
  readonly variant: "photo" | "plain";
}) => {
  if (tags.length === 0) {
    return null;
  }
  const base =
    variant === "photo"
      ? `${CHIP_CLASS_PHOTO} rounded-full px-2 py-1`
      : `${CHIP_CLASS_PLAIN} rounded-full px-[7px] py-0.5`;
  const overflow = tags.length - MAX_TAG_CHIPS;
  return (
    <p
      className={`${
        compact ? "" : "mt-2 "
      }flex flex-wrap items-center gap-1.5 text-[11px] leading-none`}
    >
      {tags.slice(0, MAX_TAG_CHIPS).map((name, index) => {
        const key = `${name}#${String(index)}`;
        if (onTagClick === undefined) {
          return (
            <span className={base} key={key}>
              {name}
            </span>
          );
        }
        return (
          <button
            className={`${base} relative z-[2] cursor-pointer`}
            key={key}
            onClick={(event) => {
              event.stopPropagation();
              onTagClick(name);
            }}
            type="button"
          >
            {name}
          </button>
        );
      })}
      {overflow > 0 ? (
        <span className="opacity-70">+{String(overflow)}</span>
      ) : null}
    </p>
  );
};

const excerptOf = (
  title: string,
  metadata: PageMetadata | null
): string | null => {
  const desc = metadata?.description?.trim() ?? "";
  if (desc === "" || desc.toLowerCase() === title.trim().toLowerCase()) {
    return null;
  }
  return desc;
};

interface SaveCardProps {
  readonly collectionName: string;
  readonly cover: ResolvedCover | null;
  readonly metadata?: PageMetadata | null;
  readonly onTagClick?: (tagName: string) => void;
  readonly row: CardRow;
  readonly site: SiteInfo;
  readonly tags: readonly string[];
  readonly toneColor: string;
}

const LANGUAGE_COLORS: Readonly<Record<string, string>> = {
  CSS: "#563d7c",
  Go: "#00add8",
  HTML: "#e34c26",
  Java: "#b07219",
  JavaScript: "#f1e05a",
  Python: "#3572a5",
  Rust: "#dea584",
  Shell: "#89e051",
  Swift: "#f05138",
  TypeScript: "#3178c6",
};

const formatCompactCount = (value: number): string => {
  if (value >= 1000) {
    const k = value / 1000;
    return `${k >= 10 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/u, "")}k`;
  }
  return String(value);
};

const CapturedRemoteThumb = ({
  domain,
  remoteUrl,
  title,
}: {
  readonly domain: string;
  readonly remoteUrl: string;
  readonly title: string;
}) => {
  const captured = useCapturedImage(remoteUrl);
  return (
    <ThumbImage domain={domain} src={captured ?? remoteUrl} title={title} />
  );
};

const AuthorAvatar = ({
  avatarUrl,
  name,
  seed,
}: {
  readonly avatarUrl: string | null;
  readonly name: string;
  readonly seed: string;
}) => {
  const captured = useCapturedImage(avatarUrl);
  const hue = hueOf(seed);
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  if (captured !== null) {
    return (
      <img
        alt=""
        className="size-7 shrink-0 rounded-full object-cover"
        src={captured}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${String(hue)} 72% 54%), hsl(${String((hue + 40) % 360)} 72% 42%))`,
      }}
    >
      {initial}
    </span>
  );
};

interface CardVariantViewProps {
  readonly cover: ResolvedCover | null;
  readonly coverRatio: string;
  readonly displayTitle: string;
  readonly excerpt: string | null;
  readonly logoUrl: string | null;
  readonly meta: string;
  readonly onTagClick?: (tagName: string) => void;
  readonly pill: ContextPill | null;
  readonly rich: RichPageMetadata | null;
  readonly row: CardRow;
  readonly site: SiteInfo;
  readonly tags: readonly string[];
  readonly toneColor: string;
}

const FullBleedView = ({
  cover,
  coverRatio,
  displayTitle,
  logoUrl,
  meta,
  onTagClick,
  pill,
  rich,
  row,
  site,
  tags,
  toneColor,
}: CardVariantViewProps & { readonly cover: ResolvedCover }) => {
  const bleedRatio =
    site.variant === "music" && isDynamicAspect(row.aspect)
      ? "1 / 1"
      : coverRatio;
  const subLabel =
    site.variant === "music" && (rich?.authorName ?? null) !== null
      ? `${rich?.authorName ?? ""} · ${site.brand ?? site.domain}`
      : meta;
  const faviconBadge = (
    <Favicon
      className="size-3.5 shrink-0"
      host={site.domain}
      logoUrl={logoUrl}
      pageUrl={row.url}
      title={displayTitle}
    />
  );
  return (
    <div className="relative">
      <div
        className="bg-surface-muted sc-cover w-full overflow-hidden"
        style={{ aspectRatio: bleedRatio }}
      >
        <ThumbImage domain={site.domain} src={cover.ref} title={displayTitle} />
      </div>
      {pill === null ? null : (
        <FloatingContextPill favicon={faviconBadge} pill={pill} />
      )}
      <div className="absolute inset-x-0 bottom-0 z-[2] px-3.5 pt-12 pb-3">
        <span
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(13,15,19,0) 0%, rgba(13,15,19,0.36) 34%, rgba(13,15,19,0.86) 100%)",
          }}
        />
        {pill === null ? (
          <span className="favicon-on-dark relative mb-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/15 px-2 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md">
            <Favicon
              host={site.domain}
              logoUrl={logoUrl}
              pageUrl={row.url}
              title={displayTitle}
            />
            <span className="truncate">{site.brand ?? site.domain}</span>
          </span>
        ) : null}
        <p className="font-display relative line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] text-white">
          {displayTitle}
        </p>
        <div className="relative">
          <CardMeta label={subLabel} light tone={toneColor} />
          <CardTags onTagClick={onTagClick} tags={tags} variant="photo" />
        </div>
      </div>
    </div>
  );
};

const InsetSquareView = ({
  cover,
  displayTitle,
  logoUrl,
  meta,
  onTagClick,
  row,
  site,
  tags,
  toneColor,
}: CardVariantViewProps & { readonly cover: ResolvedCover }) => (
  <div className="flex flex-col px-3.5 py-3">
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <BrandRow
          brand={site.brand}
          domain={site.domain}
          logoUrl={logoUrl}
          pageUrl={row.url}
          title={displayTitle}
        />
        <p className="font-display text-ink mt-1.5 line-clamp-2 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.01em]">
          {displayTitle}
        </p>
      </div>
      <div className="bg-surface-muted border-line relative size-12 shrink-0 overflow-hidden rounded-xl border">
        <ThumbImage
          domain={site.domain}
          fit="contain"
          src={cover.ref}
          title={displayTitle}
        />
      </div>
    </div>
    <CardMeta label={meta} tone={toneColor} />
    <CardTags onTagClick={onTagClick} tags={tags} variant="plain" />
  </div>
);

const SocialMediaPreview = ({
  cover,
  coverRatio,
  domain,
  mediaImages,
  title,
}: {
  readonly cover: ResolvedCover | null;
  readonly coverRatio: string;
  readonly domain: string;
  readonly mediaImages: readonly string[];
  readonly title: string;
}) => {
  if (mediaImages.length >= 2) {
    return (
      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
        {mediaImages.slice(0, 2).map((remoteUrl) => (
          <div
            className="bg-surface-muted border-line aspect-[4/3] overflow-hidden rounded-lg border"
            key={remoteUrl}
          >
            <CapturedRemoteThumb
              domain={domain}
              remoteUrl={remoteUrl}
              title={title}
            />
          </div>
        ))}
      </div>
    );
  }
  if (cover === null) {
    return null;
  }
  return (
    <div
      className="bg-surface-muted border-line sc-cover mt-2.5 w-full overflow-hidden rounded-xl border"
      style={{ aspectRatio: coverRatio }}
    >
      <ThumbImage domain={domain} src={cover.ref} title={title} />
    </div>
  );
};

const SocialView = ({
  cover,
  coverRatio,
  displayTitle,
  excerpt,
  logoUrl,
  meta,
  onTagClick,
  rich,
  row,
  site,
  tags,
  toneColor,
}: CardVariantViewProps) => {
  const authorName = rich?.authorName ?? site.brand ?? site.domain;
  const subHandle = [rich?.authorHandle, site.domain]
    .filter(Boolean)
    .join(" · ");
  const postBody = rich?.text ?? excerpt ?? displayTitle;
  return (
    <div className="flex flex-col px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <AuthorAvatar
            avatarUrl={rich?.authorAvatar ?? null}
            name={authorName}
            seed={rich?.authorHandle ?? site.domain}
          />
          <div className="min-w-0">
            <p className="text-ink truncate text-[12px] leading-tight font-semibold">
              {authorName}
            </p>
            <p className="text-ink-faint truncate text-[10.5px] leading-tight">
              {subHandle}
            </p>
          </div>
        </div>
        <span className="bg-sunk text-ink-2 inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium">
          <Favicon
            className="size-3 shrink-0"
            host={site.domain}
            logoUrl={logoUrl}
            pageUrl={row.url}
            title={displayTitle}
          />
          <span>{site.brand ?? "Post"}</span>
        </span>
      </div>
      <p className="text-ink mt-2 line-clamp-4 text-[13px] leading-[1.42]">
        {postBody}
      </p>
      <SocialMediaPreview
        cover={cover}
        coverRatio={coverRatio}
        domain={site.domain}
        mediaImages={rich?.mediaImages ?? []}
        title={displayTitle}
      />
      <CardMeta label={meta} tone={toneColor} />
      <CardTags onTagClick={onTagClick} tags={tags} variant="plain" />
    </div>
  );
};

const CodeStatsRow = ({ rich }: { readonly rich: RichPageMetadata | null }) => {
  if (rich === null) {
    return null;
  }
  const hasStats =
    rich.language !== null || rich.stars !== null || rich.forks !== null;
  if (!hasStats) {
    return null;
  }
  const langColor =
    rich.language === null
      ? "#6366f1"
      : (LANGUAGE_COLORS[rich.language] ?? "#6366f1");
  return (
    <div className="text-ink-faint mt-2 flex flex-wrap items-center gap-3 text-[11px] leading-none">
      {rich.language === null ? null : (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="inline-block size-2 rounded-full"
            style={{ backgroundColor: langColor }}
          />
          <span>{rich.language}</span>
        </span>
      )}
      {rich.stars === null ? null : (
        <span>★ {formatCompactCount(rich.stars)}</span>
      )}
      {rich.forks === null ? null : (
        <span>⑂ {formatCompactCount(rich.forks)}</span>
      )}
    </div>
  );
};

const CodeView = ({
  displayTitle,
  excerpt,
  logoUrl,
  meta,
  onTagClick,
  rich,
  row,
  site,
  tags,
  toneColor,
}: CardVariantViewProps) => {
  const description = rich?.text ?? excerpt;
  return (
    <div className="card-code-surface flex h-full flex-col px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-ink flex min-w-0 items-center gap-1.5 font-mono text-[12px] font-semibold">
          <Favicon
            host={site.domain}
            logoUrl={logoUrl}
            pageUrl={row.url}
            title={displayTitle}
          />
          <span className="truncate">{site.repoPath ?? site.domain}</span>
        </div>
        <span className="bg-sunk text-ink-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium">
          {site.brand ?? "Code"}
        </span>
      </div>
      <p className="font-display text-ink mt-2 line-clamp-2 text-[14px] leading-[1.35] font-semibold tracking-[-0.01em]">
        {displayTitle}
      </p>
      {description === null ? null : (
        <p className="text-ink-soft mt-1 line-clamp-2 text-[12px] leading-[1.4]">
          {description}
        </p>
      )}
      <CodeStatsRow rich={rich} />
      <CardMeta label={meta} tone={toneColor} />
      <CardTags onTagClick={onTagClick} tags={tags} variant="plain" />
    </div>
  );
};

const SplitView = ({
  cover,
  coverRatio,
  displayTitle,
  logoUrl,
  meta,
  onTagClick,
  pill,
  rich,
  row,
  site,
  tags,
  toneColor,
}: CardVariantViewProps & { readonly cover: ResolvedCover }) => {
  const splitRatio =
    site.variant === "youtube" && isDynamicAspect(row.aspect)
      ? "16 / 9"
      : coverRatio;
  const brandLabel =
    site.variant === "youtube" && (rich?.authorName ?? null) !== null
      ? `${rich?.authorName ?? ""} · ${site.brand ?? site.domain}`
      : site.brand;
  return (
    <div className="flex flex-col">
      <div className="relative">
        <div
          className="bg-surface-muted sc-cover w-full overflow-hidden"
          style={{ aspectRatio: splitRatio }}
        >
          <ThumbImage
            domain={site.domain}
            src={cover.ref}
            title={displayTitle}
          />
        </div>
        {pill === null ? null : <FloatingContextPill pill={pill} />}
      </div>
      <div className="flex flex-col px-3.5 pt-2.5 pb-3">
        {site.variant === "code" && site.repoPath !== null ? (
          <div className="text-ink-soft flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-semibold">
            <Favicon
              host={site.domain}
              logoUrl={logoUrl}
              pageUrl={row.url}
              title={displayTitle}
            />
            <span className="truncate">{site.repoPath}</span>
          </div>
        ) : (
          <BrandRow
            brand={brandLabel}
            domain={site.domain}
            logoUrl={logoUrl}
            pageUrl={row.url}
            title={displayTitle}
          />
        )}
        <p className="font-display text-ink mt-1.5 line-clamp-2 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.01em]">
          {displayTitle}
        </p>
        <CardMeta label={meta} tone={toneColor} />
        <CardTags onTagClick={onTagClick} tags={tags} variant="plain" />
      </div>
    </div>
  );
};

const PlainView = ({
  displayTitle,
  excerpt,
  logoUrl,
  meta,
  onTagClick,
  row,
  site,
  tags,
  toneColor,
}: CardVariantViewProps) => (
  <div className="card-note-surface flex h-full flex-col px-3.5 py-3">
    <BrandRow
      brand={site.brand}
      domain={site.domain}
      logoUrl={logoUrl}
      pageUrl={row.url}
      title={displayTitle}
    />
    <p className="font-display text-ink mt-2 line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em]">
      {displayTitle}
    </p>
    {excerpt === null ? null : (
      <p className="text-ink-soft mt-1.5 line-clamp-2 text-[12px] leading-[1.4]">
        {excerpt}
      </p>
    )}
    <CardMeta label={meta} tone={toneColor} />
    <CardTags onTagClick={onTagClick} tags={tags} variant="plain" />
  </div>
);

const buildSharedCardProps = (
  input: SaveCardProps,
  mode: CardLayoutMode,
  coverRatio: string
): CardVariantViewProps => {
  const {
    collectionName,
    cover,
    metadata = null,
    onTagClick,
    row,
    site,
    tags,
    toneColor,
  } = input;
  const savedLabel = savedLabelOf(row);
  const rich = metadata?.rich ?? null;
  const displayTitle = displayTitleOf(
    row.title,
    site.domain,
    site.brand,
    metadata
  );
  return {
    cover,
    coverRatio,
    displayTitle,
    excerpt: excerptOf(displayTitle, metadata),
    logoUrl: metadata?.logo ?? null,
    meta: [collectionName, savedLabel].filter(Boolean).join(" · "),
    onTagClick,
    pill:
      cover === null
        ? null
        : contextPillOf({
            brand: site.brand,
            description: metadata?.description ?? null,
            mode,
            rich,
            title: displayTitle,
            variant: site.variant,
          }),
    rich,
    row,
    site,
    tags,
    toneColor,
  };
};

export const SaveCard = (props: SaveCardProps) => {
  const { cover, row, site } = props;
  const dims: CoverDims = {
    height: cover?.height ?? row.coverHeight ?? null,
    width: cover?.width ?? row.coverWidth ?? null,
  };
  const coverRatio = coverRatioOf(row.aspect, dims);
  const mode = cardLayoutOf({
    aspect: row.aspect,
    coverSource: cover?.source ?? null,
    dims,
    hasCover: cover !== null,
    repoPath: site.repoPath,
    variant: site.variant,
  });
  const shared = buildSharedCardProps(props, mode, coverRatio);

  if (cover !== null) {
    if (mode === "full-bleed") {
      return <FullBleedView {...shared} cover={cover} />;
    }
    if (mode === "inset-square") {
      return <InsetSquareView {...shared} cover={cover} />;
    }
    if (mode === "split") {
      return <SplitView {...shared} cover={cover} />;
    }
  }
  if (mode === "social") {
    return <SocialView {...shared} />;
  }
  if (mode === "code") {
    return <CodeView {...shared} />;
  }
  return <PlainView {...shared} />;
};
