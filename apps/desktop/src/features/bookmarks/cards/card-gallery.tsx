// Dev-only Card Gallery: renders all CardSpec variants and dynamic sizes in
// both a live flow-masonry wall and a Variant × Size comparison matrix, using
// CardFaceView + offline fixtures with zero Evolu or Electron IPC dependency.
import { ArrowLeft, Moon, Sun } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { detectSite } from "../../../lib/site-detect";
import { useCardHeights, useContainerWidth } from "../use-card-heights";
import { WALL_GAP, layoutWall } from "../wall-layout";
import { CardFaceView } from "./bookmark-card-face";
import {
  displayTitleOf,
  estimateCardHeight,
  excerptOf,
  hasRichCodeStats,
  resolveCardSpec,
} from "./card-spec";
import type { CardRow, CardSize, CardSpec } from "./card-spec";
import { GALLERY_WALL_FIXTURES, MATRIX_GROUPS } from "./gallery-fixtures";
import type { GalleryFixture } from "./gallery-fixtures";

type GalleryTab = "masonry" | "matrix";
type CardStatePreset = "fresh" | "normal" | "selected" | "trashed";

const WIDTH_PRESETS = [240, 280, 320] as const;
const SIZE_TIERS: readonly CardSize[] = ["compact", "standard", "tall"];

// oxlint-disable-next-line no-empty-function -- gallery preview handlers are intentional no-ops
const noop = (): void => {};

const specOfFixture = (
  fixture: GalleryFixture,
  sizeOverride?: CardSize | null
): CardSpec => {
  const { cover, metadata, row } = fixture;
  const site = detectSite(row.url ?? "");
  const rich = metadata?.rich ?? null;
  const displayTitle = displayTitleOf(
    row.title,
    site.domain,
    site.brand,
    metadata
  );
  const excerpt = excerptOf(displayTitle, metadata);
  return resolveCardSpec({
    aspect: row.aspect,
    coverSource: cover?.source ?? null,
    dims: {
      height: cover?.height ?? row.coverHeight ?? null,
      width: cover?.width ?? row.coverWidth ?? null,
    },
    hasCover: cover !== null,
    hasExcerpt: (rich?.text ?? excerpt) !== null,
    hasRichMedia: (rich?.mediaImages.length ?? 0) > 0,
    hasRichStats: hasRichCodeStats(rich),
    repoPath: site.repoPath,
    sizeOverride,
    titleLength: (rich?.text ?? displayTitle).length,
    variant: site.variant,
  });
};

const applyStatePreset = (
  row: CardRow,
  preset: CardStatePreset
): { readonly row: CardRow; readonly selected: boolean } => {
  if (preset === "selected") {
    return { row, selected: true };
  }
  if (preset === "trashed") {
    return { row: { ...row, deletedAt: new Date() }, selected: false };
  }
  if (preset === "fresh") {
    return { row: { ...row, lastSeenAt: new Date() }, selected: false };
  }
  return { row, selected: false };
};

const SIZE_DOT_COLOR: Readonly<Record<CardSize, string>> = {
  compact: "var(--color-warn)",
  standard: "var(--color-accent)",
  tall: "var(--color-fresh)",
};

const SpecBar = ({
  show,
  spec,
  variant,
}: {
  readonly show: boolean;
  readonly spec: CardSpec;
  readonly variant: string;
}) => {
  if (!show) {
    return null;
  }
  return (
    <div className="text-ink-faint mb-1.5 flex items-center justify-between px-1 font-mono text-[10px]">
      <span className="inline-flex items-center gap-1.5">
        <span
          className="inline-block size-1.5 rounded-full"
          style={{ backgroundColor: SIZE_DOT_COLOR[spec.size] }}
        />
        <span>
          {variant} · {spec.size}
          {spec.chrome === "quiet" ? " (quiet)" : ""}
        </span>
      </span>
      <span>{spec.mode}</span>
    </div>
  );
};

interface CardGalleryProps {
  readonly onBack?: () => void;
}

export const CardGallery = ({ onBack }: CardGalleryProps) => {
  const [tab, setTab] = useState<GalleryTab>("masonry");
  const [cardWidth, setCardWidth] = useState<number>(280);
  const [statePreset, setStatePreset] = useState<CardStatePreset>("normal");
  const [showLabels, setShowLabels] = useState(true);
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("dark")
  );
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(
    () => new Set(["wall-music-tall"])
  );

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const { ref: wallRef, width: containerWidth } = useContainerWidth();
  const { heights, observe } = useCardHeights();

  const columnCount = Math.max(
    1,
    Math.floor((containerWidth + WALL_GAP) / (cardWidth + WALL_GAP))
  );
  const effectiveColumnWidth =
    containerWidth > 0
      ? Math.min(
          cardWidth,
          (containerWidth - (columnCount - 1) * WALL_GAP) / columnCount
        )
      : cardWidth;
  const totalWallWidth =
    columnCount * effectiveColumnWidth + (columnCount - 1) * WALL_GAP;

  const wallOrder = useMemo(
    () => GALLERY_WALL_FIXTURES.map((fixture) => fixture.id),
    []
  );
  const fixtureById = useMemo(
    () =>
      new Map(GALLERY_WALL_FIXTURES.map((fixture) => [fixture.id, fixture])),
    []
  );
  const estimatedHeights = useMemo(() => {
    const map = new Map<string, number>();
    for (const fixture of GALLERY_WALL_FIXTURES) {
      const spec = specOfFixture(fixture);
      map.set(
        fixture.id,
        estimateCardHeight(spec, effectiveColumnWidth) + (showLabels ? 20 : 0)
      );
    }
    return map;
  }, [effectiveColumnWidth, showLabels]);

  const wallLayout = useMemo(
    () =>
      layoutWall(
        wallOrder,
        heights,
        effectiveColumnWidth,
        WALL_GAP,
        columnCount,
        estimatedHeights
      ),
    [columnCount, effectiveColumnWidth, estimatedHeights, wallOrder, heights]
  );

  const toggleFavorite = (nodeId: string, next: boolean): void => {
    setFavorites((previous) => {
      const updated = new Set(previous);
      if (next) {
        updated.add(nodeId);
      } else {
        updated.delete(nodeId);
      }
      return updated;
    });
  };

  return (
    <div className="bg-canvas text-ink flex h-screen min-w-0 flex-col">
      <header className="border-line bg-surface flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <div className="flex items-center gap-3">
          {onBack === undefined ? null : (
            <button
              className="border-line bg-surface-muted text-ink hover:bg-sunk inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
              onClick={onBack}
              type="button"
            >
              <ArrowLeft className="size-3.5" />
              <span>Library</span>
            </button>
          )}
          <div>
            <h1 className="font-display text-ink text-[15px] font-semibold tracking-[-0.01em]">
              Card System Gallery
            </h1>
            <p className="text-ink-faint text-[11px]">
              Dynamic Variant × Size showcase
            </p>
          </div>
          <div className="bg-surface-muted ml-2 inline-flex rounded-lg p-0.5">
            {(["masonry", "matrix"] as const).map((nextTab) => (
              <button
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                  tab === nextTab
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-faint hover:text-ink"
                }`}
                key={nextTab}
                onClick={() => {
                  setTab(nextTab);
                }}
                type="button"
              >
                {nextTab === "masonry"
                  ? "Live Masonry Grid"
                  : "Variant × Size Matrix"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-surface-muted inline-flex rounded-lg p-0.5">
            {WIDTH_PRESETS.map((presetWidth) => (
              <button
                className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium ${
                  cardWidth === presetWidth
                    ? "bg-surface text-ink shadow-xs"
                    : "text-ink-faint hover:text-ink"
                }`}
                key={presetWidth}
                onClick={() => {
                  setCardWidth(presetWidth);
                }}
                type="button"
              >
                {String(presetWidth)}px
              </button>
            ))}
          </div>

          <div className="bg-surface-muted inline-flex rounded-lg p-0.5">
            {(["normal", "selected", "trashed", "fresh"] as const).map(
              (preset) => (
                <button
                  className={`rounded-md px-2 py-1 text-[11px] font-medium capitalize ${
                    statePreset === preset
                      ? "bg-surface text-ink shadow-xs"
                      : "text-ink-faint hover:text-ink"
                  }`}
                  key={preset}
                  onClick={() => {
                    setStatePreset(preset);
                  }}
                  type="button"
                >
                  {preset}
                </button>
              )
            )}
          </div>

          <button
            className={`border-line rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
              showLabels
                ? "bg-accent-soft text-accent-deep"
                : "bg-surface text-ink-faint"
            }`}
            onClick={() => {
              setShowLabels((previous) => !previous);
            }}
            type="button"
          >
            Labels
          </button>

          <button
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            className="border-line bg-surface text-ink-soft hover:text-ink inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
            onClick={() => {
              setDark((previous) => !previous);
            }}
            type="button"
          >
            {dark ? (
              <Sun className="size-3.5" />
            ) : (
              <Moon className="size-3.5" />
            )}
            <span>{dark ? "Light" : "Dark"}</span>
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-auto p-6">
        {tab === "masonry" ? (
          <div className="mx-auto w-full max-w-[1360px]" ref={wallRef}>
            <div
              className="relative mx-auto"
              style={{ height: wallLayout.wallHeight, width: totalWallWidth }}
            >
              {[...wallLayout.positions.entries()].map(([id, slot]) => {
                const fixture = fixtureById.get(id);
                if (fixture === undefined) {
                  return null;
                }
                const site = detectSite(fixture.row.url ?? "");
                const spec = specOfFixture(fixture);
                const { row, selected } = applyStatePreset(
                  {
                    ...fixture.row,
                    favoritedAt: favorites.has(fixture.id) ? new Date() : null,
                  },
                  statePreset
                );
                return (
                  <div
                    className="absolute"
                    key={id}
                    ref={observe(id)}
                    style={{
                      left: slot.x,
                      top: slot.y,
                      width: effectiveColumnWidth,
                    }}
                  >
                    <SpecBar
                      show={showLabels}
                      spec={spec}
                      variant={site.variant}
                    />
                    <CardFaceView
                      collectionName={fixture.collectionName}
                      cover={fixture.cover}
                      metadata={fixture.metadata}
                      onEdit={noop}
                      onPermanentDelete={noop}
                      onRestore={noop}
                      onTagClick={noop}
                      onToggleFavorite={toggleFavorite}
                      onToggleSelect={noop}
                      onTrash={noop}
                      row={row}
                      selected={selected}
                      selectionMode={selected}
                      toneColor={fixture.toneColor}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-[1100px] flex-col gap-8">
            {MATRIX_GROUPS.map((group) => {
              const site = detectSite(group.fixture.row.url ?? "");
              return (
                <section className="flex flex-col gap-3" key={group.label}>
                  <div className="border-line flex items-baseline justify-between border-b pb-1.5">
                    <h2 className="font-display text-ink text-sm font-semibold">
                      {group.label}
                    </h2>
                    <span className="text-ink-faint font-mono text-[11px]">
                      SiteVariant: {site.variant}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-start gap-4">
                    {SIZE_TIERS.map((size) => {
                      const spec = specOfFixture(group.fixture, size);
                      const { row, selected } = applyStatePreset(
                        {
                          ...group.fixture.row,
                          favoritedAt: favorites.has(
                            `${group.fixture.id}:${size}`
                          )
                            ? new Date()
                            : null,
                        },
                        statePreset
                      );
                      return (
                        <div key={size} style={{ width: cardWidth }}>
                          <SpecBar
                            show={showLabels}
                            spec={spec}
                            variant={site.variant}
                          />
                          <CardFaceView
                            collectionName={group.fixture.collectionName}
                            cover={group.fixture.cover}
                            metadata={group.fixture.metadata}
                            onEdit={noop}
                            onPermanentDelete={noop}
                            onRestore={noop}
                            onTagClick={noop}
                            onToggleFavorite={(_, next) => {
                              toggleFavorite(
                                `${group.fixture.id}:${size}`,
                                next
                              );
                            }}
                            onToggleSelect={noop}
                            onTrash={noop}
                            row={{
                              ...row,
                              id: `${group.fixture.id}:${size}`,
                            }}
                            selected={selected}
                            selectionMode={selected}
                            sizeOverride={size}
                            toneColor={group.fixture.toneColor}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
