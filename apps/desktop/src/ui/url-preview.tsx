// UrlPreview — the sheet's browser-chrome preview block, mirroring the Doop
// `UrlPreview` (cvgf71m7bz). Visuals in the Doop-port CSS in index.css.
import type { ReactElement, ReactNode } from "react";

import { InboxGlyph } from "./glyphs";

interface UrlPreviewProps {
  readonly loading: boolean;
  readonly media?: ReactNode;
  readonly url: string;
}

const TRAFFIC_COLORS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;

const NoMedia = (): ReactElement => (
  <div className="umedia-empty">
    <InboxGlyph />
    <span>No preview captured</span>
  </div>
);

const mediaBodyOf = (loading: boolean, media: ReactNode | undefined) => {
  if (loading) {
    return <div className="umedia" />;
  }
  if (media === undefined || media === null) {
    return <NoMedia />;
  }
  return <div className="umedia">{media}</div>;
};

export const UrlPreview = ({ loading, media, url }: UrlPreviewProps) => (
  <div className="upv" data-variant={loading ? "loading" : "ready"}>
    <div className="uchrome">
      <div className="udots">
        {TRAFFIC_COLORS.map((color) => (
          <i key={color} style={{ background: color }} />
        ))}
      </div>
      <div className="upill">
        <svg
          aria-hidden
          className="upv-lock"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
        >
          <rect height="11" rx="2" width="18" x="3" y="11" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        <span>{url}</span>
      </div>
    </div>
    {mediaBodyOf(loading, media)}
  </div>
);

UrlPreview.displayName = "UrlPreview";
