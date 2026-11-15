// UrlPreview — the sheet's browser-chrome preview block, mirroring the Doop
// `UrlPreview` (cvgf71m7bz). Visuals in the Doop-port CSS in index.css.
import type { ReactNode } from "react";

interface UrlPreviewProps {
  readonly loading: boolean;
  readonly media?: ReactNode;
  readonly url: string;
}

const TRAFFIC_COLORS = ["#FF5F57", "#FEBC2E", "#28C840"] as const;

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
    <div className="umedia">{loading ? null : media}</div>
  </div>
);

UrlPreview.displayName = "UrlPreview";
