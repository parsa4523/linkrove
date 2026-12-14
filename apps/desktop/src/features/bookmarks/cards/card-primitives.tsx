// Shared card UI primitives: captured image/avatar loaders, monogram
// placeholders, floating context pills, brand rows, meta lines, and tag chips.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { hueOf } from "../../../lib/site-detect";
import type { ContextPill } from "./card-spec";
import { Favicon } from "./favicon";
import { useCapturedImage, useCapturedImageState } from "./use-cover";

const MAX_IMAGE_ATTEMPTS = 2;
const IMAGE_RETRY_DELAY_MS = 1500;

/** Hue-tinted monogram shown when a cover image hard-fails. */
export const CoverPlaceholder = ({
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
      <span className="text-xs text-white/60">{domain}</span>
    </div>
  );
};

/**
 * Captured-blob <img> that never stalls behind lazy intersection deferral or
 * hides already-cached local `capture://` images at opacity-0 on remount.
 */
export const ThumbImage = ({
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
  const retryTimerRef = useRef<number | null>(null);

  const clearRetryTimer = (): void => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearRetryTimer();
    setAttempt(0);
    setHardFailed(false);
    setLoaded(isLocalCapture);
    return clearRetryTimer;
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
      loading="lazy"
      onError={() => {
        if (attempt < MAX_IMAGE_ATTEMPTS) {
          clearRetryTimer();
          retryTimerRef.current = window.setTimeout(
            () => {
              retryTimerRef.current = null;
              setAttempt((previous) => previous + 1);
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

export const FloatingContextPill = ({
  favicon,
  pill,
}: {
  readonly favicon?: ReactNode;
  readonly pill: ContextPill;
}) => (
  <span className="favicon-on-dark tracking-snug text-2xs pointer-events-none absolute top-2.5 left-2.5 z-3 inline-flex max-w-4/5 items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 font-semibold text-white backdrop-blur-md">
    {favicon ??
      (pill.accent === null ? null : (
        <span
          aria-hidden
          className="text-2xs flex size-3 shrink-0 items-center justify-center rounded-full leading-none text-white"
          style={{ backgroundColor: pill.accent }}
        >
          {pill.glyph ?? ""}
        </span>
      ))}
    <span className="truncate">{pill.label}</span>
  </span>
);

export const BrandRow = ({
  badge,
  brand,
  domain,
  logoUrl,
  pageUrl,
  title,
}: {
  readonly badge?: string | null;
  readonly brand: string | null;
  readonly domain: string;
  readonly logoUrl: string | null;
  readonly pageUrl: string | null;
  readonly title: string;
}) => (
  <div className="text-ink-faint flex min-w-0 items-center justify-between gap-2 text-xs font-medium">
    <div className="flex min-w-0 items-center gap-1.5">
      <Favicon
        host={domain}
        logoUrl={logoUrl}
        pageUrl={pageUrl}
        title={title}
      />
      <span className="truncate">{brand ?? domain}</span>
    </div>
    {badge === undefined || badge === null ? null : (
      <span className="bg-sunk text-ink-2 text-2xs shrink-0 rounded-full px-1.5 py-0.5 font-semibold">
        {badge}
      </span>
    )}
  </div>
);

/** Tone dot + meta line, the design's sc-meta. */
export const CardMeta = ({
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
    className={`${compact ? "mt-1.5 " : "mt-2 "}flex min-w-0 items-center gap-1.5 text-xs leading-none ${
      light ? "text-white/75" : "text-ink-faint"
    }`}
  >
    <span
      className="inline-block size-1.75 shrink-0 rounded-full"
      style={{ backgroundColor: tone }}
    />
    <span className="truncate">{label}</span>
  </p>
);

const CHIP_CLASS_PHOTO = "bg-white/15 backdrop-blur-md text-white/90";
const CHIP_CLASS_PLAIN = "bg-sunk text-ink-2";
const MAX_TAG_CHIPS = 3;

export const CardTags = ({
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
      : `${CHIP_CLASS_PLAIN} rounded-full px-1.75 py-0.5`;
  const overflow = tags.length - MAX_TAG_CHIPS;
  return (
    <p
      className={`${
        compact ? "" : "mt-2 "
      }flex flex-wrap items-center gap-1.5 text-xs leading-none`}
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
            className={`${base} relative z-2 cursor-pointer`}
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

export const CapturedRemoteThumb = ({
  domain,
  remoteUrl,
  title,
}: {
  readonly domain: string;
  readonly remoteUrl: string;
  readonly title: string;
}) => {
  const { loading, value: captured } = useCapturedImageState(remoteUrl);
  if (captured !== null) {
    return <ThumbImage domain={domain} src={captured} title={title} />;
  }
  if (loading) {
    return (
      <div aria-hidden className="bg-surface-muted size-full animate-pulse" />
    );
  }
  return <CoverPlaceholder domain={domain} title={title} />;
};

export const AuthorAvatar = ({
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
        decoding="async"
        loading="lazy"
        src={captured}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${String(hue)} 72% 54%), hsl(${String((hue + 40) % 360)} 72% 42%))`,
      }}
    >
      {initial}
    </span>
  );
};
