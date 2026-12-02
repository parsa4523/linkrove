// SaveCard: Organized Variant × Size card renderer.
// Resolves (row, site, cover, metadata) via resolveCardSpec into one of 6
// anatomical modes (full-bleed, split, inset-square, social, code, plain) and
// 3 size tiers (compact, standard, tall), with quiet chrome on visual art cards.
import type {
  PageMetadata,
  RichPageMetadata,
} from "@bookmark/extension-protocol";

import type { ResolvedCover } from "../../../lib/bridge";
import type { SiteInfo } from "../../../lib/site-detect";
import {
  AuthorAvatar,
  BrandRow,
  CapturedRemoteThumb,
  CardMeta,
  CardTags,
  FloatingContextPill,
  ThumbImage,
} from "./card-primitives";
import {
  contextPillOf,
  displayTitleOf,
  excerptOf,
  hasRichCodeStats,
  isDynamicAspect,
  normalizeCardSize,
  resolveCardSpec,
  savedLabelOf,
} from "./card-spec";
import type {
  CardChrome,
  CardRow,
  CardSize,
  CardSpec,
  ContextPill,
} from "./card-spec";
import { Favicon } from "./favicon";

export {
  cardLayoutOf,
  coverRatioOf,
  displayTitleOf,
  extractPriceBadge,
  isFresh,
  isSmallSquareCover,
  resolveCardSpec,
  savedLabelOf,
  tagNamesOf,
  titleDisplayOf,
} from "./card-spec";
export type {
  CardChrome,
  CardLayoutMode,
  CardRow,
  CardSize,
  CardSpec,
} from "./card-spec";

interface SaveCardProps {
  readonly collectionName: string;
  readonly cover: ResolvedCover | null;
  readonly metadata?: PageMetadata | null;
  readonly onTagClick?: (tagName: string) => void;
  readonly row: CardRow;
  readonly site: SiteInfo;
  readonly sizeOverride?: CardSize | null;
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

interface CardVariantViewProps {
  readonly chrome: CardChrome;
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
  readonly size: CardSize;
  readonly tags: readonly string[];
  readonly toneColor: string;
}

const SHORT_TEXT_CUTOFF = 110;

const FullBleedView = ({
  chrome,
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
  const scrimRevealClass =
    chrome === "quiet"
      ? "translate-y-1 opacity-0 transition-[opacity,transform] duration-200 ease-out group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100"
      : "";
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
      <div
        className={`absolute inset-x-0 bottom-0 z-[2] px-3.5 pt-12 pb-3 ${scrimRevealClass}`}
      >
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

const CompactMediaThumb = ({
  cover,
  displayTitle,
  domain,
  isVideo,
}: {
  readonly cover: ResolvedCover;
  readonly displayTitle: string;
  readonly domain: string;
  readonly isVideo: boolean;
}) => {
  if (isVideo) {
    return (
      <div className="bg-surface-muted border-line relative h-11 w-[66px] shrink-0 overflow-hidden rounded-lg border">
        <ThumbImage domain={domain} src={cover.ref} title={displayTitle} />
        <span
          aria-hidden
          className="absolute inset-0 flex items-center justify-center bg-black/30 text-[10px] text-white"
        >
          ▶
        </span>
      </div>
    );
  }
  return (
    <div className="bg-surface-muted border-line relative size-11 shrink-0 overflow-hidden rounded-xl border">
      <ThumbImage
        domain={domain}
        fit="contain"
        src={cover.ref}
        title={displayTitle}
      />
    </div>
  );
};

const InsetSquareView = ({
  cover,
  displayTitle,
  logoUrl,
  meta,
  onTagClick,
  pill,
  row,
  site,
  tags,
  toneColor,
}: CardVariantViewProps & { readonly cover: ResolvedCover }) => {
  const isVideo = site.variant === "youtube" || site.variant === "video";
  const inlineBadge =
    site.variant === "shopping" || isVideo ? (pill?.label ?? null) : null;
  return (
    <div className="flex flex-col px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <BrandRow
            badge={inlineBadge}
            brand={site.brand}
            domain={site.domain}
            logoUrl={logoUrl}
            pageUrl={row.url}
            title={displayTitle}
          />
          <p className="font-display text-ink mt-1 line-clamp-2 text-[13.5px] leading-[1.3] font-semibold tracking-[-0.01em]">
            {displayTitle}
          </p>
        </div>
        <CompactMediaThumb
          cover={cover}
          displayTitle={displayTitle}
          domain={site.domain}
          isVideo={isVideo}
        />
      </div>
      <CardMeta compact label={meta} tone={toneColor} />
      <CardTags compact onTagClick={onTagClick} tags={tags} variant="plain" />
    </div>
  );
};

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

const SocialCompactView = ({
  displayTitle,
  logoUrl,
  meta,
  postBody,
  rich,
  row,
  site,
  toneColor,
}: {
  readonly displayTitle: string;
  readonly logoUrl: string | null;
  readonly meta: string;
  readonly postBody: string;
  readonly rich: RichPageMetadata | null;
  readonly row: CardRow;
  readonly site: SiteInfo;
  readonly toneColor: string;
}) => (
  <div className="flex flex-col px-3 py-2.5">
    <BrandRow
      brand={rich?.authorHandle ?? site.brand}
      domain={site.domain}
      logoUrl={logoUrl}
      pageUrl={row.url}
      title={displayTitle}
    />
    <p className="text-ink mt-1 line-clamp-2 text-[13px] leading-[1.35] font-medium">
      {postBody}
    </p>
    <CardMeta compact label={meta} tone={toneColor} />
  </div>
);

const SocialHeader = ({
  authorName,
  avatarUrl,
  brand,
  displayTitle,
  domain,
  logoUrl,
  pageUrl,
  seed,
  subHandle,
}: {
  readonly authorName: string;
  readonly avatarUrl: string | null;
  readonly brand: string | null;
  readonly displayTitle: string;
  readonly domain: string;
  readonly logoUrl: string | null;
  readonly pageUrl: string | null;
  readonly seed: string;
  readonly subHandle: string;
}) => (
  <div className="flex items-center justify-between gap-2">
    <div className="flex min-w-0 items-center gap-2">
      <AuthorAvatar avatarUrl={avatarUrl} name={authorName} seed={seed} />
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
        host={domain}
        logoUrl={logoUrl}
        pageUrl={pageUrl}
        title={displayTitle}
      />
      <span>{brand ?? "Post"}</span>
    </span>
  </div>
);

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
  size,
  tags,
  toneColor,
}: CardVariantViewProps) => {
  const authorName = rich?.authorName ?? site.brand ?? site.domain;
  const subHandle = [rich?.authorHandle, site.domain]
    .filter(Boolean)
    .join(" · ");
  const postBody = rich?.text ?? excerpt ?? displayTitle;

  if (size === "compact") {
    return (
      <SocialCompactView
        displayTitle={displayTitle}
        logoUrl={logoUrl}
        meta={meta}
        postBody={postBody}
        rich={rich}
        row={row}
        site={site}
        toneColor={toneColor}
      />
    );
  }

  const isQuoteScale =
    cover === null &&
    (rich?.mediaImages.length ?? 0) === 0 &&
    postBody.length <= SHORT_TEXT_CUTOFF;
  return (
    <div className="flex flex-col px-3.5 py-3">
      <SocialHeader
        authorName={authorName}
        avatarUrl={rich?.authorAvatar ?? null}
        brand={site.brand}
        displayTitle={displayTitle}
        domain={site.domain}
        logoUrl={logoUrl}
        pageUrl={row.url}
        seed={rich?.authorHandle ?? site.domain}
        subHandle={subHandle}
      />
      <p
        className={`text-ink mt-2 line-clamp-4 ${
          isQuoteScale
            ? "font-display text-[14.5px] leading-[1.36] font-medium tracking-[-0.01em]"
            : "text-[13px] leading-[1.42]"
        }`}
      >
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
  if (!hasRichCodeStats(rich) || rich === null) {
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
  size,
  tags,
  toneColor,
}: CardVariantViewProps) => {
  if (size === "compact") {
    return (
      <div className="card-code-surface flex flex-col px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-ink flex min-w-0 items-center gap-1.5 font-mono text-[11.5px] font-semibold">
            <Favicon
              host={site.domain}
              logoUrl={logoUrl}
              pageUrl={row.url}
              title={displayTitle}
            />
            <span className="truncate">{site.repoPath ?? site.domain}</span>
          </div>
          {rich?.stars === null || rich?.stars === undefined ? (
            <span className="bg-sunk text-ink-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium">
              {site.brand ?? "Code"}
            </span>
          ) : (
            <span className="text-ink-faint shrink-0 text-[10.5px] font-medium">
              ★ {formatCompactCount(rich.stars)}
            </span>
          )}
        </div>
        <CardMeta compact label={meta} tone={toneColor} />
      </div>
    );
  }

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
        {site.variant === "code" ? <CodeStatsRow rich={rich} /> : null}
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
  size,
  tags,
  toneColor,
}: CardVariantViewProps) => {
  if (size === "compact") {
    return (
      <div className="flex flex-col px-3 py-2.5">
        <BrandRow
          brand={site.brand}
          domain={site.domain}
          logoUrl={logoUrl}
          pageUrl={row.url}
          title={displayTitle}
        />
        <p className="font-display text-ink mt-1 line-clamp-2 text-[13.5px] leading-[1.3] font-semibold tracking-[-0.01em]">
          {displayTitle}
        </p>
        <CardMeta compact label={meta} tone={toneColor} />
        <CardTags compact onTagClick={onTagClick} tags={tags} variant="plain" />
      </div>
    );
  }

  const isExpressiveQuote =
    excerpt === null && displayTitle.length <= SHORT_TEXT_CUTOFF;
  return (
    <div className="card-note-surface flex h-full flex-col px-3.5 py-3">
      <BrandRow
        brand={site.brand}
        domain={site.domain}
        logoUrl={logoUrl}
        pageUrl={row.url}
        title={displayTitle}
      />
      <p
        className={`font-display text-ink mt-2 tracking-[-0.01em] ${
          isExpressiveQuote
            ? "line-clamp-4 text-[16px] leading-[1.34] font-semibold"
            : "line-clamp-2 text-[15px] leading-[1.3] font-semibold"
        }`}
      >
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
};

const buildSharedCardProps = (
  input: SaveCardProps,
  spec: CardSpec,
  displayTitle: string,
  excerpt: string | null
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
  const pill =
    cover === null
      ? null
      : contextPillOf({
          brand: site.brand,
          description: metadata?.description ?? null,
          mode: spec.mode,
          rich,
          title: displayTitle,
          variant: site.variant,
        });
  return {
    chrome: spec.chrome,
    cover,
    coverRatio: spec.coverRatio,
    displayTitle,
    excerpt,
    logoUrl: metadata?.logo ?? null,
    meta: [collectionName, savedLabel].filter(Boolean).join(" · "),
    onTagClick,
    pill,
    rich,
    row,
    site,
    size: spec.size,
    tags,
    toneColor,
  };
};

const renderCardVariant = (
  spec: CardSpec,
  cover: ResolvedCover | null,
  shared: CardVariantViewProps
) => {
  if (cover !== null) {
    if (spec.mode === "full-bleed") {
      return <FullBleedView {...shared} cover={cover} />;
    }
    if (spec.mode === "inset-square") {
      return <InsetSquareView {...shared} cover={cover} />;
    }
    if (spec.mode === "split") {
      return <SplitView {...shared} cover={cover} />;
    }
  }
  if (spec.mode === "social") {
    return <SocialView {...shared} />;
  }
  if (spec.mode === "code") {
    return <CodeView {...shared} />;
  }
  return <PlainView {...shared} />;
};

export const SaveCard = (props: SaveCardProps) => {
  const { cover, metadata = null, row, site, sizeOverride } = props;
  const rich = metadata?.rich ?? null;
  const displayTitle = displayTitleOf(
    row.title,
    site.domain,
    site.brand,
    metadata
  );
  const excerpt = excerptOf(displayTitle, metadata);
  const bodyText = rich?.text ?? displayTitle;
  const effectiveSizeOverride = sizeOverride ?? normalizeCardSize(row.cardSize);
  const spec = resolveCardSpec({
    aspect: row.aspect,
    coverSource: cover?.source ?? null,
    dims: {
      height: cover?.height ?? row.coverHeight ?? null,
      width: cover?.width ?? row.coverWidth ?? null,
    },
    hasCover: cover !== null,
    hasExcerpt: (rich?.text ?? excerpt) !== null,
    hasRichMedia: (rich?.mediaImages.length ?? 0) > 0,
    hasRichStats: hasRichCodeStats(rich),
    repoPath: site.repoPath,
    sizeOverride: effectiveSizeOverride,
    titleLength: bodyText.length,
    variant: site.variant,
  });
  const shared = buildSharedCardProps(props, spec, displayTitle, excerpt);
  return renderCardVariant(spec, cover, shared);
};
