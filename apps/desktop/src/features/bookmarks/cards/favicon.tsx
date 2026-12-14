// Favicon <img> with a deterministic letter-tile fallback and persistent
// capture:// resolution. LetterTile shows only while loading or on hard
// failure so transparent icons never reveal a colored gradient behind them.
import { useEffect, useMemo, useRef, useState } from "react";

import { faviconUrlFor, hueOf } from "../../../lib/site-detect";
import { useFaviconState } from "./use-cover";

const MAX_FAVICON_ATTEMPTS = 1;
const FAVICON_RETRY_DELAY_MS = 1200;

interface LetterTileProps {
  readonly className?: string;
  readonly host: string;
  readonly title: string;
}

const LetterTile = ({ className, host, title }: LetterTileProps) => {
  const hue = hueOf(host === "" ? title : host);
  const letter = (title.trim()[0] ?? host[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden
      className={`text-2xs flex items-center justify-center rounded-xs font-bold text-white ${className ?? "size-4 shrink-0"}`}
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
  /** Extracted page logo (page-metadata IPC); preferred fallback if capture misses. */
  readonly logoUrl?: string | null;
  readonly pageUrl?: string | null;
  readonly title: string;
}

export const Favicon = ({
  className,
  host,
  logoUrl = null,
  pageUrl = null,
  title,
}: FaviconProps) => {
  const boxClass = className ?? "size-4 shrink-0";
  const { loading: resolving, value: capturedRef } = useFaviconState(
    host === "" ? null : { host, logoUrl, pageUrl }
  );

  const candidates = useMemo<readonly string[]>(() => {
    if (host === "") {
      return [];
    }
    if (capturedRef !== null) {
      return [capturedRef];
    }
    const list: string[] = [];
    if (logoUrl !== null && logoUrl !== "") {
      list.push(logoUrl);
    }
    const ddg = faviconUrlFor(host);
    if (ddg !== "" && !list.includes(ddg)) {
      list.push(ddg);
    }
    return list;
  }, [capturedRef, host, logoUrl]);

  const isLocalCapture = capturedRef !== null;
  const [sourceIndex, setSourceIndex] = useState(0);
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
    setSourceIndex(0);
    setAttempt(0);
    setHardFailed(false);
    setLoaded(isLocalCapture);
    return clearRetryTimer;
  }, [capturedRef, host, isLocalCapture, logoUrl]);

  const src = candidates[sourceIndex] ?? null;

  if (host === "" || resolving || hardFailed || src === null) {
    return <LetterTile className={boxClass} host={host} title={title} />;
  }

  return (
    <span
      aria-hidden
      className={`relative inline-flex overflow-hidden rounded-xs ${boxClass}`}
    >
      {loaded ? null : (
        <LetterTile
          className="absolute inset-0 size-full"
          host={host}
          title={title}
        />
      )}
      <img
        alt=""
        className={`favicon-img absolute inset-0 size-full object-contain transition-opacity duration-150 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
        decoding="async"
        key={`${src}#${String(attempt)}`}
        loading="lazy"
        onError={() => {
          if (isLocalCapture) {
            setHardFailed(true);
            return;
          }
          if (sourceIndex + 1 < candidates.length) {
            setSourceIndex(sourceIndex + 1);
            setAttempt(0);
            setLoaded(false);
            return;
          }
          if (attempt < MAX_FAVICON_ATTEMPTS) {
            clearRetryTimer();
            retryTimerRef.current = window.setTimeout(
              () => {
                retryTimerRef.current = null;
                setAttempt((previous) => previous + 1);
              },
              FAVICON_RETRY_DELAY_MS * (attempt + 1)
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
    </span>
  );
};
