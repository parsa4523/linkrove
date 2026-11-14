// BrowserSection: the sidebar's BROWSERS rows (design BrowserRow) — brand
// icon (mask-tinted), name, last-seen label and a live/stale status dot fed
// by the ingest source table.
import chromeIcon from "./icons/chrome.svg";
import firefoxIcon from "./icons/firefox.svg";
import safariIcon from "./icons/safari.svg";
import { SectionLabel } from "./section-label";

/** One ingest source row (browser_sources table shape). */
export interface BrowserSourceRow {
  readonly enabled: boolean;
  readonly error: string | null;
  readonly id: string;
  readonly lastIngestAt: Date | null;
  readonly path: string;
  readonly status: string;
}

interface BrowserSectionProps {
  readonly rows: readonly BrowserSourceRow[];
}

const BRAND_ICONS: Record<string, string> = {
  chrome: chromeIcon,
  chromium: chromeIcon,
  firefox: firefoxIcon,
  safari: safariIcon,
};

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LIVE_WINDOW_MS = 10 * MIN;

const browserNameOf = (sourceId: string): string => {
  const prefix = sourceId.split(":")[0] ?? sourceId;
  const known = BRAND_ICONS[prefix];
  if (known !== undefined) {
    return prefix.charAt(0).toUpperCase() + prefix.slice(1);
  }
  return prefix;
};

const iconOf = (sourceId: string): string => {
  const prefix = sourceId.split(":")[0] ?? sourceId;
  return BRAND_ICONS[prefix] ?? chromeIcon;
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

const BrandIcon = ({ src }: { readonly src: string }) => (
  <span
    aria-hidden
    className="bg-ink-2 size-[15px] shrink-0"
    style={{
      maskImage: `url(${src})`,
      maskPosition: "center",
      maskRepeat: "no-repeat",
      maskSize: "100% 100%",
    }}
  />
);

const StatusDot = ({ live }: { readonly live: boolean }) => (
  <span
    className={`size-[7px] shrink-0 rounded-full ${
      live
        ? "bg-fresh dot-pulse"
        : "border-ink-faint border-[1.5px] bg-transparent"
    }`}
  />
);

interface BrowserRowProps {
  readonly icon: string;
  readonly live: boolean;
  readonly name: string;
  readonly when: string;
}

const BrowserRow = ({ icon, live, name, when }: BrowserRowProps) => (
  <div className="text-ink-2 rounded-row flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] font-medium">
    <BrandIcon src={icon} />
    <span className="min-w-0 flex-1 truncate">{name}</span>
    <span className="text-ink-faint text-[10.5px] font-medium">{when}</span>
    <StatusDot live={live} />
  </div>
);

export const BrowserSection = ({ rows }: BrowserSectionProps) => {
  const items = rows.map((row) => {
    const live =
      row.enabled &&
      row.error === null &&
      row.lastIngestAt !== null &&
      Date.now() - row.lastIngestAt.getTime() < LIVE_WINDOW_MS;
    return (
      <BrowserRow
        icon={iconOf(row.id)}
        key={row.id}
        live={live}
        name={browserNameOf(row.id)}
        when={lastSeenLabelOf(row.lastIngestAt, live)}
      />
    );
  });
  const empty =
    rows.length === 0 ? (
      <p className="text-ink-faint px-2.5 py-1 text-[11px]">
        No browsers paired yet.
      </p>
    ) : null;
  return (
    <section aria-label="Browsers">
      <SectionLabel>Browsers</SectionLabel>
      <div className="flex flex-col gap-0.5">
        {items}
        {empty}
      </div>
    </section>
  );
};
