import { Sparkle, Star } from "../illustrations/Shapes";
import { WISH_CATS } from "../../data/meta";
import { daysUntil, todayISO } from "../../lib/date";
import { cx } from "../../lib/format";

export function Countdown({ date, today = todayISO(), paid }: { date: string; today?: string; paid?: boolean }) {
  const n = daysUntil(date, today);
  const label = n < 0 ? `${-n}d late` : n === 0 ? "Today" : n === 1 ? "1 day" : `${n} days`;
  const color = paid ? "var(--c-success)" : n < 0 ? "var(--c-danger)" : n <= 2 ? "#ee7a4c" : n <= 7 ? "var(--c-primary)" : "#9a93b0";
  return (
    <span className="tag num flex-none tabular-nums" style={{ ["--tag" as string]: color }}>
      {label}
    </span>
  );
}

export function WishArt({ category, className }: { category: keyof typeof WISH_CATS; className?: string }) {
  const m = WISH_CATS[category];
  return (
    <div className={cx("relative grid place-items-center overflow-hidden", className)} style={{ background: `radial-gradient(120% 90% at 30% 20%, color-mix(in srgb, ${m.color} 30%, var(--c-glass)), color-mix(in srgb, ${m.color} 12%, var(--c-bg2)))` }}>
      <m.icon size={34} strokeWidth={1.6} style={{ color: `color-mix(in srgb, ${m.color} 75%, var(--c-text))` }} />
      <Sparkle size={12} className="absolute top-3 right-4 opacity-80" color={m.color} />
      <Star size={10} className="absolute bottom-4 left-4 opacity-60" color="var(--c-secondary)" />
    </div>
  );
}

