import { memo, useMemo, type CSSProperties } from "react";
import { MAX_STICKERS, STICKERS_BY_ID, type StickerAsset } from "../../data/stickers";
import { useAppState } from "../../data/store";

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SectorAnchor {
  x: [number, number];
  y: [number, number];
}

// Six distinct, well-separated spatial sectors across the viewport so moon-sized
// stickers (~176-214 px desktop, scaled proportionally on smaller screens) frame the page evenly
// without clustering or overflowing visible edges.
const SCATTER_SECTORS: SectorAnchor[] = [
  // Top-left / upper strip above hero & header gap
  { x: [18, 28], y: [1.5, 5] },
  // Top-right / upper-right outer zone
  { x: [73, 81.5], y: [2, 8] },
  // Left-lower open pocket beside/below sidebar navigation
  { x: [1.5, 6.5], y: [46, 68] },
  // Center horizontal gutter / mid-page air
  { x: [47, 57], y: [34, 46] },
  // Right outer margin / mid-lower right edge
  { x: [79, 82], y: [42, 66] },
  // Bottom-center / lower margin open zone
  { x: [26, 40], y: [66, 71] },
];

interface ScatteredPiece {
  sticker: StickerAsset;
  size: number;
  style: CSSProperties;
}

/**
 * Generates up to 6 fixed, evenly distributed moon-scaled sticker placements
 * (1 per selected sticker, max 6) with gentle scrapbook tilts and 25%-40% opacity.
 */
function scatterStickers(selectedIds: string[], seed: number): ScatteredPiece[] {
  if (!selectedIds.length) return [];
  const pool = selectedIds
    .slice(0, MAX_STICKERS)
    .map((id) => STICKERS_BY_ID.get(id))
    .filter((s): s is StickerAsset => Boolean(s));
  if (!pool.length) return [];

  const r = mulberry32(seed * 97 + pool.length * 17 + 19);

  const shuffle = <T,>(arr: T[]) => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  const orderedSectors = shuffle(SCATTER_SECTORS);
  const shuffledPool = shuffle(pool);
  const pieces: ScatteredPiece[] = [];

  for (let i = 0; i < shuffledPool.length; i++) {
    const z = orderedSectors[i % orderedSectors.length];
    const left = Math.min(82, Math.max(1.2, z.x[0] + r() * (z.x[1] - z.x[0])));
    const top = Math.min(71, Math.max(1.5, z.y[0] + r() * (z.y[1] - z.y[0])));
    // Match moon sticker scale (~188-214px desktop, proportional on narrower screens)
    const size = Math.round(176 + r() * 38);
    const rot = ((r() - 0.5) * 34).toFixed(1);
    const opacity = (0.25 + r() * 0.14).toFixed(2);
    const floatDur = (18 + r() * 12).toFixed(1);
    const delay = (-r() * 18).toFixed(1);
    const fx = ((r() - 0.5) * 16).toFixed(1);
    const fy = (-6 - r() * 10).toFixed(1);

    pieces.push({
      sticker: shuffledPool[i],
      size,
      style: {
        left: `${left.toFixed(2)}%`,
        top: `${top.toFixed(2)}%`,
        width: `min(${size}px, 28vw)`,
        height: `min(${size}px, 28vw)`,
        ["--d" as string]: `${floatDur}s`,
        ["--delay" as string]: `${delay}s`,
        ["--fx" as string]: `${fx}px`,
        ["--fy" as string]: `${fy}px`,
        ["--r0" as string]: `${rot}deg`,
        ["--o" as string]: opacity,
      } as CSSProperties,
    });
  }

  return pieces;
}

export const Ambient = memo(function Ambient() {
  const sd = useAppState().settings.stickerDecor;
  const pieces = useMemo(
    () => (sd.scattered ? scatterStickers(sd.selected, sd.seed) : []),
    [sd.scattered, sd.selected, sd.seed],
  );

  return (
    <div className="ambient" aria-hidden>
      <div className="ambient-blob b1" />
      <div className="ambient-blob b2" />
      <div className="ambient-blob b3" />
      <div className="ambient-grain" />
      {pieces.map((p, i) => (
        <div key={`${p.sticker.id}-${sd.seed}-${i}`} className="decor-piece" style={p.style}>
          <img
            src={p.sticker.src}
            alt=""
            draggable={false}
            className="size-full object-contain select-none drop-shadow-[0_6px_12px_color-mix(in_srgb,var(--shadow-color)_18%,transparent)]"
          />
        </div>
      ))}
    </div>
  );
});
