// Browser source telemetry helpers and compact popover list used by
// SidebarFooter's merged Sync + Sources control.
import { sourceClientIdOf } from "../../lib/library";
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

export interface ResolvedSource {
  readonly connected: boolean;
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

const statusLabelOf = (
  at: Date | null,
  connected: boolean,
  enabled: boolean
): string => {
  if (!enabled) {
    return connected ? "paused" : "paused · offline";
  }
  if (connected) {
    return "connected";
  }
  if (at === null) {
    return "offline";
  }
  const diff = Date.now() - at.getTime();
  if (diff < MIN) {
    return "offline · just now";
  }
  if (diff < HOUR) {
    return `offline · ${String(Math.floor(diff / MIN))}m ago`;
  }
  if (diff < DAY) {
    return `offline · ${String(Math.floor(diff / HOUR))}h ago`;
  }
  return `offline · ${String(Math.floor(diff / DAY))}d ago`;
};

export const resolveBrowserSources = (
  rows: readonly SourceView[],
  connectedClientIds: ReadonlySet<string>
): ResolvedSource[] =>
  rows.map((row) => {
    const connected = connectedClientIds.has(sourceClientIdOf(row));
    const live = connected && row.enabled && row.error === null;
    const prefix = browserPrefixOf(row.id);
    return {
      connected,
      icon: BRAND_ICONS[prefix] ?? chromeIcon,
      id: row.id,
      live,
      name: browserNameOf(row.id),
      shortCode: shortCodeOf(row.id),
      when: statusLabelOf(row.lastIngestAt, connected, row.enabled),
    };
  });

export const BrandIcon = ({
  className = "size-[14px]",
  src,
}: {
  readonly className?: string;
  readonly src: string;
}) => {
  const maskUrl = `url(${JSON.stringify(src)})`;
  return (
    <span
      aria-hidden
      className={`bg-ink-2 inline-block shrink-0 ${className}`}
      style={{
        WebkitMaskImage: maskUrl,
        WebkitMaskPosition: "center",
        WebkitMaskRepeat: "no-repeat",
        WebkitMaskSize: "100% 100%",
        maskImage: maskUrl,
        maskPosition: "center",
        maskRepeat: "no-repeat",
        maskSize: "100% 100%",
      }}
    />
  );
};

export const SourceStatusDot = ({ live }: { readonly live: boolean }) => (
  <span
    className={`size-[7px] shrink-0 rounded-full ${
      live
        ? "dot-pulse bg-[var(--color-fresh)]"
        : "border-ink-faint border-[1.5px] bg-transparent"
    }`}
  />
);
