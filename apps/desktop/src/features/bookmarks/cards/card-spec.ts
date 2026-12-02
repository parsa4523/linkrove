// Pure card specification and metadata helpers: resolves (row, site, cover,
// metadata) into an explicit CardSpec (mode × size × chrome × coverRatio) and
// provides initial height estimation for the masonry wall before ResizeObserver
// settles.
import type {
  PageMetadata,
  RichPageMetadata,
} from "@bookmark/extension-protocol";

import type { ResolvedCover } from "../../../lib/bridge";
import type { SiteVariant } from "../../../lib/site-detect";
import { ASPECT_CSS, DEFAULT_COVER_RATIO } from "../../../ui/aspect-ratio";

export interface CardRow {
  readonly aspect?: string | null;
  readonly cardSize?: string | null;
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

export type CardLayoutMode =
  | "code"
  | "full-bleed"
  | "inset-square"
  | "plain"
  | "social"
  | "split";

export type CardSize = "compact" | "standard" | "tall";

export const normalizeCardSize = (value?: string | null): CardSize | null =>
  value === "compact" || value === "standard" || value === "tall"
    ? value
    : null;

export type CardChrome = "full" | "quiet";

export interface CardSpec {
  readonly chrome: CardChrome;
  readonly coverRatio: string;
  readonly mode: CardLayoutMode;
  readonly size: CardSize;
}

export interface CoverDims {
  readonly height?: number | null;
  readonly width?: number | null;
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

export const excerptOf = (
  title: string,
  metadata: PageMetadata | null
): string | null => {
  const desc = metadata?.description?.trim() ?? "";
  if (desc === "" || desc.toLowerCase() === title.trim().toLowerCase()) {
    return null;
  }
  return desc;
};

// Dynamic ratio band: natural ratio clamped between tall portrait (2:3) and OG.
const MIN_DYNAMIC_RATIO = 0.65;
const MAX_DYNAMIC_RATIO = 2.2;
const SMALL_ICON_MAX_PX = 420;
const TALL_RATIO_CUTOFF = 0.92;
const SQUARE_MIN_RATIO = 0.8;
const SQUARE_MAX_RATIO = 1.25;
const SHORT_QUOTE_MAX_CHARS = 96;
const LONG_SOCIAL_MIN_CHARS = 100;

export const numericRatioOf = (dims: CoverDims): number | null => {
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

export const isDynamicAspect = (aspect: string | null | undefined): boolean =>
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

export interface CardRoutingInput {
  readonly aspect: string | null | undefined;
  readonly coverSource: ResolvedCover["source"] | null;
  readonly dims: CoverDims;
  readonly hasCover: boolean;
  readonly hasExcerpt?: boolean;
  readonly hasRichMedia?: boolean;
  readonly hasRichStats?: boolean;
  readonly repoPath: string | null;
  readonly sizeOverride?: CardSize | null;
  readonly titleLength?: number;
  readonly variant: SiteVariant;
}

const resolveExplicitSizeSpec = (
  input: CardRoutingInput,
  size: CardSize,
  baseRatio: string
): CardSpec => {
  const { aspect, hasCover, repoPath, variant } = input;
  if (size === "compact") {
    if (variant === "code" && repoPath !== null) {
      return { chrome: "full", coverRatio: baseRatio, mode: "code", size };
    }
    if (variant === "social") {
      return { chrome: "full", coverRatio: baseRatio, mode: "social", size };
    }
    return {
      chrome: "full",
      coverRatio: baseRatio,
      mode: hasCover ? "inset-square" : "plain",
      size,
    };
  }
  if (size === "tall") {
    if (hasCover && variant === "code" && repoPath !== null) {
      return {
        chrome: "full",
        coverRatio: baseRatio,
        mode: "split",
        size: "tall",
      };
    }
    if (hasCover) {
      const ratio = numericRatioOf(input.dims);
      let tallRatio = baseRatio;
      if (isDynamicAspect(aspect)) {
        if (variant === "music") {
          tallRatio = "1 / 1";
        } else if (ratio === null || ratio >= 1) {
          tallRatio = ASPECT_CSS.portrait;
        }
      }
      return {
        chrome: variant === "image" ? "quiet" : "full",
        coverRatio: tallRatio,
        mode: "full-bleed",
        size: "tall",
      };
    }
    return {
      chrome: "full",
      coverRatio: baseRatio,
      mode: coverlessLayoutOf(variant, repoPath),
      size: "standard",
    };
  }
  if (variant === "code" && repoPath !== null) {
    return { chrome: "full", coverRatio: baseRatio, mode: "code", size };
  }
  if (variant === "social") {
    return { chrome: "full", coverRatio: baseRatio, mode: "social", size };
  }
  return {
    chrome: "full",
    coverRatio: baseRatio,
    mode: hasCover ? "split" : "plain",
    size,
  };
};

const resolveCoverlessSize = (input: CardRoutingInput): CardSize => {
  const {
    hasExcerpt = false,
    hasRichMedia = false,
    hasRichStats = false,
    repoPath,
    titleLength,
    variant,
  } = input;
  if (variant === "code" && repoPath !== null) {
    return hasExcerpt || hasRichStats ? "standard" : "compact";
  }
  if (variant === "social") {
    const longPost =
      titleLength !== undefined && titleLength > LONG_SOCIAL_MIN_CHARS;
    return hasExcerpt || hasRichMedia || longPost ? "standard" : "compact";
  }
  if (variant === "docs") {
    return "compact";
  }
  if (hasExcerpt) {
    return "standard";
  }
  if (
    titleLength !== undefined &&
    titleLength > 0 &&
    titleLength <= SHORT_QUOTE_MAX_CHARS
  ) {
    return "standard";
  }
  return "compact";
};

/** Pure card spec routing: decides layout mode, size tier, chrome, and ratio. */
export const resolveCardSpec = (input: CardRoutingInput): CardSpec => {
  const { aspect, dims, hasCover, repoPath, sizeOverride, variant } = input;
  const baseRatio = coverRatioOf(aspect, dims);

  if (sizeOverride !== undefined && sizeOverride !== null) {
    return resolveExplicitSizeSpec(input, sizeOverride, baseRatio);
  }

  if (!hasCover) {
    return {
      chrome: "full",
      coverRatio: baseRatio,
      mode: coverlessLayoutOf(variant, repoPath),
      size: resolveCoverlessSize(input),
    };
  }

  const dynamic = isDynamicAspect(aspect);
  if (variant === "code" && repoPath !== null && dynamic) {
    return {
      chrome: "full",
      coverRatio: baseRatio,
      mode: "code",
      size: "standard",
    };
  }

  const ratio = numericRatioOf(dims);
  if (isFullBleedCovered({ aspect, ratio, variant })) {
    return {
      chrome: variant === "image" ? "quiet" : "full",
      coverRatio: variant === "music" && dynamic ? "1 / 1" : baseRatio,
      mode: "full-bleed",
      size: "tall",
    };
  }

  const docsSquare =
    variant === "docs" && ratio !== null && ratio <= SQUARE_MAX_RATIO;
  if (
    dynamic &&
    (isSmallSquareCover(dims) || docsSquare || variant === "docs")
  ) {
    return {
      chrome: "full",
      coverRatio: baseRatio,
      mode: "inset-square",
      size: "compact",
    };
  }

  if (variant === "social" && dynamic) {
    return {
      chrome: "full",
      coverRatio: baseRatio,
      mode: "social",
      size: "standard",
    };
  }

  return {
    chrome: "full",
    coverRatio: baseRatio,
    mode: "split",
    size: "standard",
  };
};

/** Pure layout routing: Adaptive Hybrid + Site Variants. */
export const cardLayoutOf = (input: CardRoutingInput): CardLayoutMode =>
  resolveCardSpec(input).mode;

const RATIO_SPLIT_RE = /^(?<w>\d+(?:\.\d+)?)\s*\/\s*(?<h>\d+(?:\.\d+)?)$/u;

const parseRatioValue = (ratioCss: string): number => {
  const match = RATIO_SPLIT_RE.exec(ratioCss);
  if (match?.groups === undefined) {
    return 1200 / 630;
  }
  const w = Number(match.groups.w);
  const h = Number(match.groups.h);
  if (!Number.isFinite(w) || !Number.isFinite(h) || h <= 0) {
    return 1200 / 630;
  }
  return w / h;
};

const COMPACT_HEIGHT_ESTIMATE = 92;
const SPLIT_FOOTER_HEIGHT = 92;
const CODE_HEIGHT_ESTIMATE = 172;
const SOCIAL_HEIGHT_ESTIMATE = 180;
const PLAIN_HEIGHT_ESTIMATE = 152;

/** Estimates initial card height in pixels before ResizeObserver settles. */
export const estimateCardHeight = (
  spec: CardSpec,
  columnWidth: number
): number => {
  if (spec.size === "compact" || spec.mode === "inset-square") {
    return COMPACT_HEIGHT_ESTIMATE;
  }
  if (spec.mode === "full-bleed") {
    return Math.round(columnWidth / parseRatioValue(spec.coverRatio));
  }
  if (spec.mode === "split") {
    return (
      Math.round(columnWidth / parseRatioValue(spec.coverRatio)) +
      SPLIT_FOOTER_HEIGHT
    );
  }
  if (spec.mode === "code") {
    return CODE_HEIGHT_ESTIMATE;
  }
  if (spec.mode === "social") {
    return SOCIAL_HEIGHT_ESTIMATE;
  }
  return PLAIN_HEIGHT_ESTIMATE;
};

export interface ContextPill {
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

export const contextPillOf = (input: {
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

export const hasRichCodeStats = (rich: RichPageMetadata | null): boolean =>
  rich !== null &&
  (rich.language !== null || rich.stars !== null || rich.forks !== null);
