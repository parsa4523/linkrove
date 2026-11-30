// Browser source telemetry helpers and compact popover list used by
// SidebarFooter's merged Sync + Sources control.
import type { SourceView } from "../../lib/library";
import chromeIcon from "./icons/chrome.svg";
import firefoxIcon from "./icons/firefox.svg";
import safariIcon from "./icons/safari.svg";

const BRAND_ICONS: Record<string, string> = {
  chrome: chromeIcon,
  chromium: chromeIcon,
  firefox: firefoxIcon,
  safari: safariIcon,
};

const SHORT_CODES: Record<string, string> = {
  chrome: "Ch",
  chromium: "Ch",
  firefox: "Fx",
  safari: "Sf",
};

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LIVE_WINDOW_MS = 10 * MIN;

export interface ResolvedSource {
  readonly icon: string;
  readonly id: string;
  readonly live: boolean;
  readonly name: string;
  readonly shortCode: string;
  readonly when: string;
}

const browserPrefixOf = (sourceId: string): string =>
  sourceId.split(":")[0] ?? sourceId;

const browserNameOf = (sourceId: string): string => {
  const prefix = browserPrefixOf(sourceId);
  if (BRAND_ICONS[prefix] !== undefined) {
    return prefix.charAt(0).toUpperCase() + prefix.slice(1);
  }
  return prefix;
};

const shortCodeOf = (sourceId: string): string => {
  const prefix = browserPrefixOf(sourceId);
  return SHORT_CODES[prefix] ?? prefix.slice(0, 2).toUpperCase();
};

const lastSeenLabelOf = (at: Date | null, live: boolean): string => {
  if (live) {
    return "live";
  }
  if (at === null) {
    return "never";
  }
  const diff = Date.now() - at.getTime();
  if (diff < MIN) {
    return "just now";
  }
  if (diff < HOUR) {
    return `${String(Math.floor(diff / MIN))}m ago`;
  }
  if (diff < DAY) {
    return `${String(Math.floor(diff / HOUR))}h ago`;
  }
  return `${String(Math.floor(diff / DAY))}d ago`;
};

export const resolveBrowserSources = (
  rows: readonly SourceView[]
): ResolvedSource[] =>
  rows.map((row) => {
    const live =
      row.enabled &&
      row.error === null &&
      row.lastIngestAt !== null &&
      Date.now() - row.lastIngestAt.getTime() < LIVE_WINDOW_MS;
    const prefix = browserPrefixOf(row.id);
    return {
      icon: BRAND_ICONS[prefix] ?? chromeIcon,
      id: row.id,
      live,
      name: browserNameOf(row.id),
      shortCode: shortCodeOf(row.id),
      when: lastSeenLabelOf(row.lastIngestAt, live),
    };
  });

export const BrandIcon = ({
  className = "size-[14px]",
  src,
}: {
  readonly className?: string;
  readonly src: string;
}) => (
  <span
    aria-hidden
    className={`bg-ink-2 shrink-0 ${className}`}
    style={{
      maskImage: `url(${src})`,
      maskPosition: "center",
      maskRepeat: "no-repeat",
      maskSize: "100% 100%",
    }}
  />
);

export const SourceStatusDot = ({ live }: { readonly live: boolean }) => (
  <span
    className={`size-[7px] shrink-0 rounded-full ${
      live
        ? "dot-pulse bg-[var(--color-fresh)]"
        : "border-ink-faint border-[1.5px] bg-transparent"
    }`}
  />
);
