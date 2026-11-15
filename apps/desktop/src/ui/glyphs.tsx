// Shared 26px stroke glyphs for empty states (Doop: gray ?color=%23949BA6
// icons). EmptyState sizes .emedia svg; color via currentColor.
import type { ReactElement } from "react";

const GLYPH_PROPS = {
  "aria-hidden": true,
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  strokeWidth: 1.8,
  viewBox: "0 0 24 24",
} as const;

export const InboxGlyph = (): ReactElement => (
  <svg {...GLYPH_PROPS}>
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z" />
  </svg>
);

export const FolderGlyph = (): ReactElement => (
  <svg {...GLYPH_PROPS}>
    <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.6a1.5 1.5 0 0 1 1.06.44l1.4 1.4a.5.5 0 0 0 .35.16H19A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z" />
  </svg>
);

export const SearchGlyph = (): ReactElement => (
  <svg {...GLYPH_PROPS}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

export const ArchiveGlyph = (): ReactElement => (
  <svg {...GLYPH_PROPS}>
    <rect height="4" rx="1" width="18" x="3" y="3" />
    <path d="M5 7v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7M10 12h4" />
  </svg>
);

export const StarGlyph = (): ReactElement => (
  <svg {...GLYPH_PROPS}>
    <path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2-5.6-3.1-5.6 3.1 1.2-6.2L3 9.5l6.3-.8L12 3Z" />
  </svg>
);
