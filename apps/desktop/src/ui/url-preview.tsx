import { Globe, Inbox, Lock } from "lucide-react";
// UrlPreview — the sheet's browser-chrome preview block, mirroring the Doop
// `UrlPreview` (cvgf71m7bz). Visuals in the Doop-port CSS in index.css.
import type { ReactElement, ReactNode } from "react";

interface UrlPreviewProps {
  readonly description?: string | null;
  readonly emptyLabel?: string;
  readonly favicon?: ReactNode;
  readonly loading: boolean;
  readonly media?: ReactNode;
  readonly siteName?: string | null;
  readonly title?: string | null;
  readonly url: string;
}

const TRAFFIC_COLORS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;

const NoMedia = ({
  description,
  emptyLabel,
  favicon,
  siteName,
  title,
}: {
  readonly description?: string | null;
  readonly emptyLabel?: string;
  readonly favicon?: ReactNode;
  readonly siteName?: string | null;
  readonly title?: string | null;
}): ReactElement => {
  const hasSummary =
    (title !== undefined && title !== null && title.trim() !== "") ||
    (description !== undefined &&
      description !== null &&
      description.trim() !== "");
  if (hasSummary) {
    return (
      <div className="umedia-summary">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--color-ink-3)]">
          {favicon}
          <span className="truncate font-medium">
            {siteName ?? "Page preview"}
          </span>
        </div>
        {title !== undefined && title !== null && title.trim() !== "" ? (
          <p className="text-ink line-clamp-1 text-[13px] font-semibold">
            {title}
          </p>
        ) : null}
        {description !== undefined &&
        description !== null &&
        description.trim() !== "" ? (
          <p className="text-ink-2 line-clamp-2 text-[11.5px] leading-snug">
            {description}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="umedia-empty">
      <Inbox />
      <span>{emptyLabel ?? "No preview captured"}</span>
    </div>
  );
};

const mediaBodyOf = (props: UrlPreviewProps) => {
  if (props.loading) {
    return <div className="umedia" />;
  }
  if (props.media === undefined || props.media === null) {
    return (
      <NoMedia
        description={props.description}
        emptyLabel={props.emptyLabel}
        favicon={props.favicon}
        siteName={props.siteName}
        title={props.title}
      />
    );
  }
  return <div className="umedia">{props.media}</div>;
};

export const UrlPreview = (props: UrlPreviewProps) => {
  const isSecure =
    props.url !== "No URL yet" && !props.url.startsWith("http://");
  return (
    <div className="upv" data-variant={props.loading ? "loading" : "ready"}>
      <div className="uchrome">
        <div className="udots">
          {TRAFFIC_COLORS.map((color) => (
            <i key={color} style={{ background: color }} />
          ))}
        </div>
        <div className="upill">
          {isSecure ? (
            <Lock className="upv-lock" />
          ) : (
            <Globe className="upv-lock" />
          )}
          <span>{props.url}</span>
        </div>
      </div>
      {mediaBodyOf(props)}
    </div>
  );
};

UrlPreview.displayName = "UrlPreview";
