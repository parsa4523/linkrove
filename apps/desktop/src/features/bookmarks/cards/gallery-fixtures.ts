// Curated offline fixtures for the dev Card Gallery: covers every SiteVariant
// and CardSize tier with crisp data-URI SVG artwork and rich page metadata.
import type { PageMetadata } from "@linkrove/extension-protocol";

import type { ResolvedCover } from "../../../lib/bridge";
import type { CardRow } from "./card-spec";

export interface GalleryFixture {
  readonly collectionName: string;
  readonly cover: ResolvedCover | null;
  readonly id: string;
  readonly metadata: PageMetadata | null;
  readonly row: CardRow;
  readonly toneColor: string;
}

const svgDataUri = (svg: string): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

const NOW = Date.now();
const minsAgo = (m: number): Date => new Date(NOW - m * 60_000);
const hoursAgo = (h: number): Date => new Date(NOW - h * 3_600_000);
const daysAgo = (d: number): Date => new Date(NOW - d * 86_400_000);

const COVER_PORTRAIT_ART = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f97316"/><stop offset="50%" stop-color="#e11d48"/><stop offset="100%" stop-color="#312e81"/></linearGradient></defs><rect width="300" height="400" fill="url(#g)"/><circle cx="215" cy="115" r="78" fill="#fde047" opacity="0.28"/><path d="M0 285 Q80 230 165 270 T300 245 L300 400 L0 400 Z" fill="#0f172a" opacity="0.45"/><path d="M0 325 Q110 295 200 320 T300 305 L300 400 L0 400 Z" fill="#020617" opacity="0.55"/></svg>`
);

const COVER_YT = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e293b"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><rect x="24" y="28" width="160" height="12" rx="6" fill="#38bdf8" opacity="0.3"/><rect x="24" y="50" width="110" height="10" rx="5" fill="#94a3b8" opacity="0.25"/><circle cx="240" cy="95" r="44" fill="#6366f1" opacity="0.25"/></svg>`
);

const COVER_MUSIC = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#065f46"/><stop offset="50%" stop-color="#0f766e"/><stop offset="100%" stop-color="#1e1b4b"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="128" r="76" fill="none" stroke="#34d399" stroke-width="1.5" opacity="0.45"/><circle cx="150" cy="128" r="52" fill="none" stroke="#6ee7b7" stroke-width="2" opacity="0.55"/><circle cx="150" cy="128" r="24" fill="#10b981" opacity="0.7"/></svg>`
);

const COVER_DOCS = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#0f172a"/><path d="M12 34 L20 14 L26 34 L34 14" stroke="#38bdf8" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`
);

const COVER_SHOP = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 180"><rect width="240" height="180" fill="#e2e8f0"/><rect x="75" y="34" width="90" height="112" rx="10" fill="#1e293b"/><circle cx="120" cy="88" r="22" fill="#f59e0b"/></svg>`
);

const COVER_SHOP_SQ = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#f1f5f9"/><rect x="14" y="10" width="20" height="28" rx="4" fill="#334155"/><circle cx="24" cy="22" r="5" fill="#f59e0b"/></svg>`
);

const COVER_VIMEO = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#312e81"/><circle cx="230" cy="60" r="65" fill="#8b5cf6" opacity="0.42"/></svg>`
);

const COVER_ARTICLE_OG = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 168"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#312e81"/><stop offset="100%" stop-color="#1e1b4b"/></linearGradient></defs><rect width="320" height="168" fill="url(#g)"/><circle cx="240" cy="70" r="60" fill="#818cf8" opacity="0.35"/><rect x="28" y="42" width="130" height="12" rx="6" fill="#c7d2fe" opacity="0.6"/></svg>`
);

const COVER_GITHUB_OG = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#0d1117"/><rect x="22" y="34" width="130" height="14" rx="7" fill="#58a6ff" opacity="0.8"/><rect x="22" y="60" width="210" height="10" rx="5" fill="#8b949e" opacity="0.5"/><rect x="22" y="78" width="170" height="10" rx="5" fill="#8b949e" opacity="0.35"/><circle cx="268" cy="126" r="32" fill="#238636" opacity="0.5"/></svg>`
);

const COVER_SOCIAL_1 = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect width="120" height="90" fill="#1e293b"/><circle cx="60" cy="45" r="24" fill="#38bdf8" opacity="0.6"/></svg>`
);

const COVER_SOCIAL_2 = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect width="120" height="90" fill="#1e1b4b"/><rect x="30" y="25" width="60" height="40" rx="8" fill="#818cf8" opacity="0.6"/></svg>`
);

const makeRow = (
  overrides: Partial<CardRow> & { readonly id: string; readonly title: string }
): CardRow => ({
  aspect: null,
  coverHeight: null,
  coverWidth: null,
  createdAt: hoursAgo(2),
  deletedAt: null,
  favoritedAt: null,
  kind: "bookmark",
  lastSeenAt: daysAgo(1),
  parentId: null,
  tagNames: null,
  url: "https://example.com",
  ...overrides,
});

export const GALLERY_WALL_FIXTURES: readonly GalleryFixture[] = [
  {
    collectionName: "Inspiration",
    cover: {
      height: 400,
      ref: COVER_PORTRAIT_ART,
      source: "opengraph",
      width: 300,
    },
    id: "wall-image-tall",
    metadata: null,
    row: makeRow({
      coverHeight: 400,
      coverWidth: 300,
      createdAt: hoursAgo(2),
      id: "wall-image-tall",
      tagNames: "architecture\u001Fcolor",
      title: "Brutalist Sunset Architecture Studies",
      url: "https://unsplash.com/photos/brutalist-sunset",
    }),
    toneColor: "var(--color-tone-1)",
  },
  {
    collectionName: "Design Notes",
    cover: null,
    id: "wall-quote-note",
    metadata: null,
    row: makeRow({
      createdAt: hoursAgo(5),
      id: "wall-quote-note",
      tagNames: "craft\u001Fmotion",
      title:
        "“Great interfaces don’t explain themselves—they feel inevitable under your fingers.”",
      url: "https://rauno.me/craft",
    }),
    toneColor: "var(--color-tone-3)",
  },
  {
    collectionName: "Motion",
    cover: null,
    id: "wall-social-quote",
    metadata: {
      description: null,
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: "@emilkowalski",
        authorName: "Emil Kowalski",
        duration: null,
        forks: null,
        language: null,
        mediaImages: [],
        price: null,
        stars: null,
        text: "Springs feel alive when velocity is preserved across interruptions.",
      },
      title: "Emil Kowalski on X",
    },
    row: makeRow({
      createdAt: hoursAgo(4),
      id: "wall-social-quote",
      title: "Emil Kowalski on X",
      url: "https://x.com/emilkowalski/status/123",
    }),
    toneColor: "var(--color-tone-7)",
  },
  {
    collectionName: "Frontend",
    cover: {
      height: 256,
      ref: COVER_DOCS,
      source: "opengraph",
      width: 256,
    },
    id: "wall-docs-compact",
    metadata: null,
    row: makeRow({
      coverHeight: 256,
      coverWidth: 256,
      createdAt: daysAgo(1),
      id: "wall-docs-compact",
      title: "CSS anchor positioning & inset properties",
      url: "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning",
    }),
    toneColor: "var(--color-tone-2)",
  },
  {
    collectionName: "Watch Later",
    cover: {
      height: 180,
      ref: COVER_YT,
      source: "youtube",
      width: 320,
    },
    id: "wall-youtube-std",
    metadata: {
      description: null,
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: null,
        authorName: "Juxtopposed",
        duration: "18:42",
        forks: null,
        language: null,
        mediaImages: [],
        price: null,
        stars: null,
        text: null,
      },
      title: "Designing Calm Local-First Software",
    },
    row: makeRow({
      coverHeight: 180,
      coverWidth: 320,
      createdAt: daysAgo(4),
      id: "wall-youtube-std",
      title: "Designing Calm Local-First Software",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    }),
    toneColor: "var(--color-tone-5)",
  },
  {
    collectionName: "Playlists",
    cover: {
      height: 640,
      ref: COVER_MUSIC,
      source: "spotify",
      width: 640,
    },
    id: "wall-music-tall",
    metadata: {
      description: null,
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: null,
        authorName: "M83",
        duration: "3:48",
        forks: null,
        language: null,
        mediaImages: [],
        price: null,
        stars: null,
        text: null,
      },
      title: "Midnight City (Ambient Tape)",
    },
    row: makeRow({
      coverHeight: 640,
      coverWidth: 640,
      createdAt: daysAgo(2),
      favoritedAt: hoursAgo(1),
      id: "wall-music-tall",
      title: "Midnight City (Ambient Tape)",
      url: "https://open.spotify.com/track/123",
    }),
    toneColor: "var(--color-tone-4)",
  },
  {
    collectionName: "Dev Stack",
    cover: null,
    id: "wall-code-std",
    metadata: {
      description:
        "A fully-fledged functional effect system for TypeScript with structured concurrency.",
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: null,
        authorName: null,
        duration: null,
        forks: 940,
        language: "TypeScript",
        mediaImages: [],
        price: null,
        stars: 9800,
        text: "A fully-fledged functional effect system for TypeScript with structured concurrency.",
      },
      title: "Effect 4 — Production-grade TypeScript",
    },
    row: makeRow({
      createdAt: daysAgo(3),
      id: "wall-code-std",
      tagNames: "ts\u001Fruntime",
      title: "Effect 4 — Production-grade TypeScript",
      url: "https://github.com/effect-ts/effect",
    }),
    toneColor: "var(--color-tone-1)",
  },
  {
    collectionName: "Tools",
    cover: null,
    id: "wall-code-compact",
    metadata: {
      description: null,
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: null,
        authorName: null,
        duration: null,
        forks: null,
        language: null,
        mediaImages: [],
        price: null,
        stars: 51_000,
        text: null,
      },
      title: "pmndrs/zustand",
    },
    row: makeRow({
      createdAt: minsAgo(15),
      id: "wall-code-compact",
      title: "pmndrs/zustand",
      url: "https://github.com/pmndrs/zustand",
    }),
    toneColor: "var(--color-tone-1)",
  },
  {
    collectionName: "Wishlist",
    cover: {
      height: 160,
      ref: COVER_SHOP_SQ,
      source: "opengraph",
      width: 160,
    },
    id: "wall-shop-compact",
    metadata: {
      description: null,
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: null,
        authorName: null,
        duration: null,
        forks: null,
        language: null,
        mediaImages: [],
        price: "$299",
        stars: null,
        text: null,
      },
      title: "PO-33 K.O! Pocket Sampler",
    },
    row: makeRow({
      coverHeight: 160,
      coverWidth: 160,
      createdAt: daysAgo(5),
      id: "wall-shop-compact",
      title: "PO-33 K.O! Pocket Sampler",
      url: "https://www.amazon.com/dp/B079D33M1P",
    }),
    toneColor: "var(--color-tone-6)",
  },
  {
    collectionName: "Engineering",
    cover: {
      height: 630,
      ref: COVER_ARTICLE_OG,
      source: "opengraph",
      width: 1200,
    },
    id: "wall-article-split",
    metadata: {
      description: "Notes on conflict resolution and latency budgets.",
      image: null,
      logo: null,
      title: "How We Built Local-First Sync",
    },
    row: makeRow({
      coverHeight: 630,
      coverWidth: 1200,
      createdAt: daysAgo(2),
      id: "wall-article-split",
      tagNames: "local-first\u001Fsync",
      title: "How We Built Local-First Sync",
      url: "https://stripe.dev/blog/local-first-sync",
    }),
    toneColor: "var(--color-tone-1)",
  },
  {
    collectionName: "Motion",
    cover: null,
    id: "wall-social-media",
    metadata: {
      description: null,
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: "@raunofreiberg",
        authorName: "Rauno Freiberg",
        duration: null,
        forks: null,
        language: null,
        mediaImages: [COVER_SOCIAL_1, COVER_SOCIAL_2],
        price: null,
        stars: null,
        text: "Exploring tactile drag-to-dismiss thresholds and optical alignment.",
      },
      title: "Rauno on X",
    },
    row: makeRow({
      createdAt: hoursAgo(6),
      id: "wall-social-media",
      title: "Rauno on X",
      url: "https://x.com/raunofreiberg/status/456",
    }),
    toneColor: "var(--color-tone-7)",
  },
  {
    collectionName: "Inspiration",
    cover: {
      height: 180,
      ref: COVER_VIMEO,
      source: "opengraph",
      width: 320,
    },
    id: "wall-video-split",
    metadata: {
      description: null,
      image: null,
      logo: null,
      rich: {
        authorAvatar: null,
        authorHandle: null,
        authorName: null,
        duration: "04:12",
        forks: null,
        language: null,
        mediaImages: [],
        price: null,
        stars: null,
        text: null,
      },
      title: "Typography in Motion Reel",
    },
    row: makeRow({
      coverHeight: 180,
      coverWidth: 320,
      createdAt: daysAgo(6),
      id: "wall-video-split",
      title: "Typography in Motion Reel",
      url: "https://vimeo.com/123456",
    }),
    toneColor: "var(--color-tone-7)",
  },
];

export interface MatrixGroup {
  readonly fixture: GalleryFixture;
  readonly label: string;
}

export const MATRIX_GROUPS: readonly MatrixGroup[] = [
  {
    fixture: {
      collectionName: "Dev Stack",
      cover: {
        height: 180,
        ref: COVER_GITHUB_OG,
        source: "opengraph",
        width: 320,
      },
      id: "matrix-code",
      metadata: {
        description:
          "Production-grade functional effect system with structured concurrency.",
        image: null,
        logo: null,
        rich: {
          authorAvatar: null,
          authorHandle: null,
          authorName: null,
          duration: null,
          forks: 940,
          language: "TypeScript",
          mediaImages: [],
          price: null,
          stars: 9800,
          text: "Production-grade functional effect system with structured concurrency.",
        },
        title: "Effect 4 — TypeScript",
      },
      row: makeRow({
        coverHeight: 180,
        coverWidth: 320,
        id: "matrix-code",
        tagNames: "ts\u001Fruntime",
        title: "Effect 4 — TypeScript",
        url: "https://github.com/effect-ts/effect",
      }),
      toneColor: "var(--color-tone-1)",
    },
    label: "Code",
  },
  {
    fixture: {
      collectionName: "Playlists",
      cover: {
        height: 640,
        ref: COVER_MUSIC,
        source: "spotify",
        width: 640,
      },
      id: "matrix-music",
      metadata: {
        description: null,
        image: null,
        logo: null,
        rich: {
          authorAvatar: null,
          authorHandle: null,
          authorName: "M83",
          duration: "3:48",
          forks: null,
          language: null,
          mediaImages: [],
          price: null,
          stars: null,
          text: null,
        },
        title: "Midnight City (Ambient Tape)",
      },
      row: makeRow({
        coverHeight: 640,
        coverWidth: 640,
        id: "matrix-music",
        title: "Midnight City (Ambient Tape)",
        url: "https://open.spotify.com/track/123",
      }),
      toneColor: "var(--color-tone-4)",
    },
    label: "Music",
  },
  {
    fixture: {
      collectionName: "Motion",
      cover: {
        height: 400,
        ref: COVER_PORTRAIT_ART,
        source: "opengraph",
        width: 300,
      },
      id: "matrix-social",
      metadata: {
        description: null,
        image: null,
        logo: null,
        rich: {
          authorAvatar: null,
          authorHandle: "@emilkowalski",
          authorName: "Emil Kowalski",
          duration: null,
          forks: null,
          language: null,
          mediaImages: [COVER_SOCIAL_1, COVER_SOCIAL_2],
          price: null,
          stars: null,
          text: "Springs feel alive when velocity is preserved across interruptions.",
        },
        title: "Spring physics playground",
      },
      row: makeRow({
        coverHeight: 400,
        coverWidth: 300,
        id: "matrix-social",
        title: "Spring physics playground",
        url: "https://x.com/emilkowalski/status/99",
      }),
      toneColor: "var(--color-tone-7)",
    },
    label: "Social",
  },
  {
    fixture: {
      collectionName: "Watch Later",
      cover: {
        height: 180,
        ref: COVER_YT,
        source: "youtube",
        width: 320,
      },
      id: "matrix-youtube",
      metadata: {
        description: null,
        image: null,
        logo: null,
        rich: {
          authorAvatar: null,
          authorHandle: null,
          authorName: "Juxtopposed",
          duration: "18:42",
          forks: null,
          language: null,
          mediaImages: [],
          price: null,
          stars: null,
          text: null,
        },
        title: "Designing Calm Local-First Software",
      },
      row: makeRow({
        coverHeight: 180,
        coverWidth: 320,
        id: "matrix-youtube",
        title: "Designing Calm Local-First Software",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      }),
      toneColor: "var(--color-tone-5)",
    },
    label: "Video / YouTube",
  },
  {
    fixture: {
      collectionName: "Engineering",
      cover: {
        height: 630,
        ref: COVER_ARTICLE_OG,
        source: "opengraph",
        width: 1200,
      },
      id: "matrix-article",
      metadata: {
        description: "Notes on conflict resolution and latency budgets.",
        image: null,
        logo: null,
        title: "How We Built Local-First Sync",
      },
      row: makeRow({
        coverHeight: 630,
        coverWidth: 1200,
        id: "matrix-article",
        tagNames: "local-first\u001Fsync",
        title: "How We Built Local-First Sync",
        url: "https://stripe.dev/blog/local-first-sync",
      }),
      toneColor: "var(--color-tone-1)",
    },
    label: "Article",
  },
  {
    fixture: {
      collectionName: "Wishlist",
      cover: {
        height: 180,
        ref: COVER_SHOP,
        source: "opengraph",
        width: 240,
      },
      id: "matrix-shopping",
      metadata: {
        description: null,
        image: null,
        logo: null,
        rich: {
          authorAvatar: null,
          authorHandle: null,
          authorName: null,
          duration: null,
          forks: null,
          language: null,
          mediaImages: [],
          price: "$299",
          stars: null,
          text: null,
        },
        title: "PO-33 K.O! Pocket Sampler",
      },
      row: makeRow({
        coverHeight: 180,
        coverWidth: 240,
        id: "matrix-shopping",
        title: "PO-33 K.O! Pocket Sampler",
        url: "https://www.amazon.com/dp/B079D33M1P",
      }),
      toneColor: "var(--color-tone-6)",
    },
    label: "Shopping",
  },
  {
    fixture: {
      collectionName: "Inspiration",
      cover: {
        height: 400,
        ref: COVER_PORTRAIT_ART,
        source: "opengraph",
        width: 300,
      },
      id: "matrix-image",
      metadata: null,
      row: makeRow({
        coverHeight: 400,
        coverWidth: 300,
        id: "matrix-image",
        tagNames: "architecture\u001Fcolor",
        title: "Brutalist Sunset Architecture Studies",
        url: "https://unsplash.com/photos/brutalist-sunset",
      }),
      toneColor: "var(--color-tone-5)",
    },
    label: "Image",
  },
];
