// Favicon <img> with a deterministic letter-tile fallback: if the favicon
// service is unreachable or has no icon for the host, the tile renders from
// the hostname-derived hue so cards stay presentable offline. Transient 429s
// from the favicon CDN are retried twice before falling back.
import { useEffect, useState } from "react";

import { faviconUrlFor, hueOf } from "../../../lib/site-detect";

const MAX_FAVICON_ATTEMPTS = 2;
const FAVICON_RETRY_DELAY_MS = 1500;

interface LetterTileProps {
  readonly host: string;
  readonly title: string;
}

const LetterTile = ({
  className,
  host,
  title,
}: LetterTileProps & { readonly className?: string }) => {
  const hue = hueOf(host === "" ? title : host);
  const letter = (title.trim()[0] ?? host[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden
      className={`flex items-center justify-center rounded-[4px] text-[8px] font-bold text-white ${className ?? "size-4 shrink-0"}`}
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${String(hue)} 70% 55%), hsl(${String((hue + 40) % 360)} 70% 42%))`,
      }}
    >
      {letter}
    </span>
  );
};

interface FaviconProps {
  readonly className?: string;
  readonly host: string;
  /** Extracted page logo (page-metadata IPC); preferred over the DDG icon. */
  readonly logoUrl?: string | null;
  readonly title: string;
}

export const Favicon = ({
  className,
  host,
  logoUrl = null,
  title,
}: FaviconProps) => {
  const [attempt, setAttempt] = useState(0);
  const [hardFailed, setHardFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setHardFailed(false);
    setLoaded(false);
  }, [host, logoUrl]);

  const boxClass = className ?? "size-4 shrink-0";
  if (host === "" || hardFailed) {
    return <LetterTile className={boxClass} host={host} title={title} />;
  }
  return (
    <span
      aria-hidden
      className={`relative inline-flex overflow-hidden rounded-[4px] ${boxClass}`}
    >
      <LetterTile
        className="absolute inset-0 size-full"
        host={host}
        title={title}
      />
      <img
        alt=""
        className={`absolute inset-0 size-full object-contain transition-opacity duration-200 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
        key={`${logoUrl ?? faviconUrlFor(host)}#${String(attempt)}`}
        loading="lazy"
        onLoad={() => {
          setLoaded(true);
        }}
        onError={() => {
          if (attempt < MAX_FAVICON_ATTEMPTS) {
            window.setTimeout(
              () => {
                setAttempt(attempt + 1);
              },
              FAVICON_RETRY_DELAY_MS * (attempt + 1)
            );
          } else {
            setHardFailed(true);
          }
        }}
        src={logoUrl ?? faviconUrlFor(host)}
      />
    </span>
  );
};
