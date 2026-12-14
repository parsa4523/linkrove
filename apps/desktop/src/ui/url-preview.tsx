import { Globe, Inbox, Lock } from "lucide-react";
// UrlPreview — the sheet's browser-chrome preview block, mirroring the Doop
// `UrlPreview` (cvgf71m7bz).
import type { ReactElement, ReactNode } from "react";
import { tv } from "tailwind-variants";

const urlPreviewVariants = tv({
  slots: {
    chrome: "border-line bg-sunk flex h-8 items-center gap-2 border-b px-3",
    dot: "size-2.5 rounded-full",
    dots: "flex gap-1.25",
    empty:
      "bg-sunk text-ink-3 flex h-24 flex-col items-center justify-center gap-2 font-sans text-xs leading-normal [&>svg]:size-5 [&>svg]:opacity-85",
    lock: "text-ink-3 size-2.75 flex-none",
    media:
      "bg-sunk relative flex max-h-62 min-h-30 items-center justify-center overflow-hidden [&>img]:block [&>img]:h-auto [&>img]:max-h-62 [&>img]:w-auto [&>img]:max-w-full [&>img]:object-contain",
    pill: "border-line bg-surface text-ink-2 flex h-5.5 min-w-0 flex-1 items-center gap-1.5 rounded-full border px-2.5 font-sans text-xs leading-none",
    pillText: "truncate",
    root: "border-line mt-4 shrink-0 overflow-hidden rounded-md border",
    summary: "bg-sunk flex flex-col gap-1 px-3.5 py-3",
  },
  variants: {
    loading: {
      false: {},
      true: {
        media: "upv-loading-sheen",
      },
    },
  },
});

interface UrlPreviewProps {
  readonly description?: string | null;
  readonly emptyLabel?: string;
  readonly favicon?: ReactNode;
  readonly isSecure?: boolean;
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
  const styles = urlPreviewVariants();
  const hasSummary =
    (title !== undefined && title !== null && title.trim() !== "") ||
    (description !== undefined &&
      description !== null &&
      description.trim() !== "");
  if (hasSummary) {
    return (
      <div className={styles.summary()}>
        <div className="text-ink-3 flex min-w-0 items-center gap-1.5 text-xs">
          {favicon}
          <span className="truncate font-medium">
            {siteName ?? "Page preview"}
          </span>
        </div>
        {title !== undefined && title !== null && title.trim() !== "" ? (
          <p className="text-ink line-clamp-1 text-sm font-semibold">{title}</p>
        ) : null}
        {description !== undefined &&
        description !== null &&
        description.trim() !== "" ? (
          <p className="text-ink-2 line-clamp-2 text-xs leading-snug">
            {description}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className={styles.empty()}>
      <Inbox />
      <span>{emptyLabel ?? "No preview captured"}</span>
    </div>
  );
};

const mediaBodyOf = (
  props: UrlPreviewProps,
  styles: ReturnType<typeof urlPreviewVariants>
) => {
  if (props.loading) {
    return <div className={styles.media()} />;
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
  return <div className={styles.media()}>{props.media}</div>;
};

export const UrlPreview = (props: UrlPreviewProps) => {
  const styles = urlPreviewVariants({ loading: props.loading });
  const isSecure =
    props.isSecure ??
    (props.url !== "No URL yet" && props.url.startsWith("https://"));
  return (
    <div className={styles.root()}>
      <div className={styles.chrome()}>
        <div className={styles.dots()}>
          {TRAFFIC_COLORS.map((color) => (
            <i
              className={styles.dot()}
              key={color}
              style={{ background: color }}
            />
          ))}
        </div>
        <div className={styles.pill()}>
          {isSecure ? (
            <Lock className={styles.lock()} />
          ) : (
            <Globe className={styles.lock()} />
          )}
          <span className={styles.pillText()}>{props.url}</span>
        </div>
      </div>
      {mediaBodyOf(props, styles)}
    </div>
  );
};

UrlPreview.displayName = "UrlPreview";
