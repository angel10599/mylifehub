import { memo, useMemo, type CSSProperties } from "react";
import { MAX_STICKERS, STICKERS_BY_ID, type StickerAsset } from "../../data/stickers";
import { useAppState } from "../../data/store";

/**
 * One fixed spot in the background. Coordinates are percentages of `.decor-stage`
 * (the main content backdrop, right of the sidebar when present), so every page keeps
 * the exact same balanced composition.
 */
interface DecorSlot {
  /** Desktop x/y (%) */
  x: number;
  y: number;
  /** Tablet x/y (%) */
  tx: number;
  ty: number;
  /** Mobile x/y (%) */
  mx: number;
  my: number;
  /** Desktop base size in px */
  size: number;
  rot: number;
  opacity: number;
  /** Gentle drift distance in px, and cycle duration in seconds */
  fx: number;
  fy: number;
  dur: number;
  hideMobile?: boolean;
}

// 10 evenly staggered slots spanning upper, upper-middle, center, lower-middle, bottom,
// left, and right regions. Ordered so any subset of 1–6 selected stickers forms a balanced,
// non-clustered composition and repeated placements sit far apart across the viewport.
const DECOR_SLOTS: DecorSlot[] = [
  // 0: Upper-left
  { x: 10, y: 14, tx: 12, ty: 14, mx: 16, my: 14, size: 152, rot: -9, opacity: 0.27, fx: 6, fy: -8, dur: 25 },
  // 1: Lower-mid-right
  { x: 91, y: 63, tx: 89, ty: 62, mx: 84, my: 59, size: 158, rot: 8, opacity: 0.25, fx: -7, fy: -9, dur: 29 },
  // 2: Bottom-left
  { x: 28, y: 87, tx: 22, ty: 86, mx: 20, my: 81, size: 156, rot: -7, opacity: 0.25, fx: 8, fy: -8, dur: 31 },
  // 3: Lower-mid-left
  { x: 9, y: 64, tx: 10, ty: 61, mx: 15, my: 59, size: 150, rot: -10, opacity: 0.25, fx: 7, fy: -10, dur: 28 },
  // 4: Center anchor (softest opacity so foreground cards remain crisp)
  { x: 50, y: 53, tx: 50, ty: 52, mx: 50, my: 48, size: 175, rot: -4, opacity: 0.17, fx: 5, fy: -11, dur: 34 },
  // 5: Upper-mid-right (desktop/tablet) / Upper-right (mobile)
  { x: 75, y: 38, tx: 76, ty: 38, mx: 84, my: 15, size: 145, rot: 7, opacity: 0.22, fx: -6, fy: -9, dur: 27 },
  // 6: Bottom-right
  { x: 72, y: 87, tx: 78, ty: 86, mx: 80, my: 81, size: 158, rot: 9, opacity: 0.25, fx: -8, fy: -8, dur: 30 },
  // 7: Upper-mid-left
  { x: 25, y: 37, tx: 24, ty: 37, mx: 17, my: 36, size: 144, rot: -6, opacity: 0.22, fx: 6, fy: -9, dur: 26 },
  // 8: Upper-right (desktop/tablet) / Upper-mid-right (mobile)
  { x: 90, y: 14, tx: 88, ty: 15, mx: 83, my: 37, size: 152, rot: 10, opacity: 0.27, fx: -6, fy: -8, dur: 24 },
  // 9: Upper-middle gap (desktop/tablet only; mobile stays 9-slot zigzag without crowding)
  { x: 50, y: 14, tx: 50, ty: 15, mx: 50, my: 18, size: 142, rot: 5, opacity: 0.26, fx: -5, fy: -7, dur: 28, hideMobile: true },
];

/**
 * Picks how many balanced background slots to populate for `uniqueCount` (1–6)
 * so the screen feels evenly decorated without excessive duplication.
 */
function targetSlotCount(uniqueCount: number): number {
  if (uniqueCount <= 0) return 0;
  if (uniqueCount === 1) return 3;
  if (uniqueCount <= 3) return 6;
  if (uniqueCount === 4) return 8;
  return DECOR_SLOTS.length; // 5 or 6 selected -> full 10-zone coverage
}

interface PlacedSticker {
  key: string;
  sticker: StickerAsset;
  hideMobile?: boolean;
  style: CSSProperties;
}

function placeStickers(selectedIds: string[]): PlacedSticker[] {
  const chosen = selectedIds
    .slice(0, MAX_STICKERS)
    .map((id) => STICKERS_BY_ID.get(id))
    .filter((s): s is StickerAsset => Boolean(s));

  const count = targetSlotCount(chosen.length);
  if (count === 0) return [];

  const placed: PlacedSticker[] = [];
  for (let i = 0; i < count; i++) {
    const sticker = chosen[i % chosen.length];
    const slot = DECOR_SLOTS[i];
    placed.push({
      key: `${sticker.id}-${i}`,
      sticker,
      hideMobile: slot.hideMobile,
      style: {
        ["--x" as string]: `${slot.x}%`,
        ["--y" as string]: `${slot.y}%`,
        ["--tx" as string]: `${slot.tx}%`,
        ["--ty" as string]: `${slot.ty}%`,
        ["--mx" as string]: `${slot.mx}%`,
        ["--my" as string]: `${slot.my}%`,
        ["--size" as string]: `clamp(${Math.round(slot.size * 0.6)}px, ${(slot.size / 9.2).toFixed(1)}vmin, ${Math.round(slot.size * 1.18)}px)`,
        ["--tsize" as string]: `clamp(${Math.round(slot.size * 0.56)}px, ${(slot.size / 8.8).toFixed(1)}vmin, ${Math.round(slot.size * 0.88)}px)`,
        ["--msize" as string]: `clamp(66px, ${(slot.size * 0.115).toFixed(1)}vw, 94px)`,
        ["--r0" as string]: `${slot.rot}deg`,
        ["--o" as string]: String(slot.opacity),
        ["--fx" as string]: `${slot.fx}px`,
        ["--fy" as string]: `${slot.fy}px`,
        ["--d" as string]: `${slot.dur}s`,
        ["--delay" as string]: `${-(i * 3.1)}s`,
        ["--anim" as string]: "decor-drift",
      } as CSSProperties,
    });
  }
  return placed;
}

export const Ambient = memo(function Ambient() {
  const selected = useAppState().settings.stickerDecor.selected;
  const pieces = useMemo(() => placeStickers(selected), [selected]);

  return (
    <div className="ambient" aria-hidden>
      <div className="ambient-blob b1" />
      <div className="ambient-blob b2" />
      <div className="ambient-blob b3" />
      <div className="ambient-grain" />
      {pieces.length > 0 && (
        <div className="decor-stage">
          {pieces.map((p) => (
            <div
              key={p.key}
              className="decor-piece decor-sticker"
              data-hide-mobile={p.hideMobile ? "true" : undefined}
              style={p.style}
            >
              <img
                src={p.sticker.src}
                alt=""
                draggable={false}
                className="size-full object-contain select-none drop-shadow-[0_8px_18px_color-mix(in_srgb,var(--shadow-color)_16%,transparent)]"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
