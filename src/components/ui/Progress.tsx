import { useEffect, useId, useState } from "react";
import { clamp, cx, money } from "../../lib/format";

/** Returns the value only after first paint, so bars and rings animate in. */
export function useAnimatedValue(value: number) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const r = requestAnimationFrame(() => setV(value));
    return () => cancelAnimationFrame(r);
  }, [value]);
  return v;
}

export function ProgressBar({ value, color, thin, label, className }: { value: number; color?: string; thin?: boolean; label?: string; className?: string }) {
  const v = useAnimatedValue(clamp(value, 0, 100));
  return (
    <div
      className={cx("bar", thin && "bar-thin", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      aria-label={label}
      style={{ ["--bar" as string]: color }}
    >
      <span style={{ ["--v" as string]: `${v}%` }} />
    </div>
  );
}

export function ProgressRing({
  value,
  size = 64,
  stroke = 7,
  color = "var(--c-primary)",
  children,
  label,
}: {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  children?: React.ReactNode;
  label?: string;
}) {
  const v = useAnimatedValue(clamp(value, 0, 100));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gid = useId().replace(/:/g, "");
  return (
    <div className="relative grid flex-none place-items-center" style={{ width: size, height: size }} role="img" aria-label={label ?? `${Math.round(value)}%`}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id={`rg${gid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.65" />
            <stop offset="1" stopColor={color} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="color-mix(in srgb, var(--c-text) 8%, transparent)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#rg${gid})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (v / 100) * c}
          style={{ transition: "stroke-dashoffset 1s var(--ease-out)" }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  );
}

/**
 * The signature element: a glass jar whose liquid level is the savings
 * progress. Waves drift and bubbles rise; it refills smoothly on change.
 */
export function Jar({ value, color, size = 120, label }: { value: number; color: string; size?: number; label?: string }) {
  const pct = useAnimatedValue(clamp(value, 0, 100));
  const id = useId().replace(/:/g, "");
  const top = 30;
  const bottom = 142;
  const level = bottom - ((bottom - top) * pct) / 100 - (pct > 0 ? 4 : -6);
  const wave = "M0 8 Q15 0 30 8 T60 8 T90 8 T120 8 T150 8 T180 8 T210 8 T240 8 V160 H0 Z";
  const body = "M34 30 h52 v6 c12 6 20 18 20 32 v58 c0 9-7 16-16 16 H30 c-9 0-16-7-16-16 V68 c0-14 8-26 20-32 Z";
  return (
    <svg width={size} height={size * 1.27} viewBox="0 0 120 152" role="img" aria-label={label ?? `${Math.round(value)}% saved`} className="overflow-visible">
      <defs>
        <clipPath id={`jc${id}`}>
          <path d={body} />
        </clipPath>
        <linearGradient id={`jl${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.85" />
          <stop offset="1" stopColor={color} />
        </linearGradient>
        <linearGradient id={`jg${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="white" stopOpacity="0.5" />
          <stop offset="0.35" stopColor="white" stopOpacity="0.08" />
          <stop offset="1" stopColor="white" stopOpacity="0.25" />
        </linearGradient>
      </defs>
      {/* glow under the jar */}
      <ellipse cx="60" cy="146" rx="40" ry="5" fill={color} opacity="0.25" />
      {/* glass body */}
      <path d={body} fill="color-mix(in srgb, var(--c-glass) 45%, transparent)" />
      <g clipPath={`url(#jc${id})`}>
        <g className="jar-liquid" style={{ transform: `translateY(${level}px)` }}>
          <path d={wave} fill={color} className="jar-wave back" style={{ transformBox: "fill-box" }} opacity="0.5" />
          <g transform="translate(0 3)">
            <path d={wave} fill={`url(#jl${id})`} className="jar-wave" style={{ transformBox: "fill-box" }} />
          </g>
        </g>
        {pct > 6 &&
          [28, 52, 76, 92].map((x, i) => (
            <circle key={x} cx={x} cy={136} r={i % 2 ? 2 : 3} fill="white" opacity="0.7" className="jar-bubble" style={{ ["--d" as string]: `${3 + i}s`, ["--delay" as string]: `${i * 0.9}s` }} />
          ))}
      </g>
      {/* glass outline + reflection */}
      <path d={body} fill={`url(#jg${id})`} stroke="color-mix(in srgb, var(--c-border) 85%, transparent)" strokeWidth="2.5" />
      <path d="M24 72 c0-10 4-18 10-23" stroke="white" strokeOpacity="0.75" strokeWidth="4" strokeLinecap="round" fill="none" />
      <path d="M22 84 v18" stroke="white" strokeOpacity="0.5" strokeWidth="4" strokeLinecap="round" />
      {/* lid with a little bow */}
      <rect x="30" y="16" width="60" height="15" rx="6" fill={color} />
      <rect x="30" y="16" width="60" height="6" rx="3" fill="white" opacity="0.3" />
      <path d="M60 18c-6-8-15-8-15-2s9 6 15 2Zm0 0c6-8 15-8 15-2s-9 6-15 2Z" fill="color-mix(in srgb, var(--c-secondary) 80%, white)" stroke="white" strokeOpacity="0.6" />
      <circle cx="60" cy="18" r="3" fill="color-mix(in srgb, var(--c-secondary) 90%, white)" />
    </svg>
  );
}

/** Single-series column chart with hover values. */
export function MiniColumns({ data, height = 84, highlightLast = true }: { data: { label: string; value: number; title: string }[]; height?: number; highlightLast?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="relative">
      <div className="flex items-end gap-[6px]" style={{ height }} onMouseLeave={() => setHover(null)}>
        {data.map((d, i) => {
          const h = Math.max(3, (d.value / max) * (height - 18));
          const active = hover === i || (hover === null && highlightLast && i === data.length - 1);
          return (
            <button
              key={d.label + i}
              type="button"
              className="relative flex h-full flex-1 items-end justify-center outline-none"
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${d.title}: ${money(d.value)}`}
            >
              <span
                className="block w-full max-w-[26px] rounded-t-[4px] transition-all duration-[var(--t-med)]"
                style={{
                  height: h,
                  background: active ? "var(--c-primary)" : "color-mix(in srgb, var(--c-primary) 38%, transparent)",
                }}
              />
              {active && (
                <span className={cx("glass-strong pointer-events-none absolute -top-1 z-10 -translate-y-full rounded-[var(--r-xs)] px-2 py-1 text-[0.72rem] whitespace-nowrap", i >= data.length / 2 ? "right-0" : "left-0")}>
                  <span className="text-soft">{d.title}</span> <span className="num font-semibold">{money(d.value)}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-[6px]">
        {data.map((d, i) => (
          <span key={i} className="text-soft flex-1 text-center text-[0.7rem]">
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}
