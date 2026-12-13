import { useEffect, useRef, useState } from "react";
import { ProgressBar } from "../components/ui/Progress";
import type { SpendingTrendPoint } from "../data/selectors";
import { fromISO } from "../lib/date";
import { clamp, cx, money } from "../lib/format";

/** Money pieces shared by Home (budget meter) and the Money page (trend chart, month columns, a jar's months). */

export function BudgetMeter({ spent, budget, compact }: { spent: number; budget: number; compact?: boolean }) {
  const hasBudget = budget > 0;
  const pct = hasBudget ? (spent / budget) * 100 : 0;
  const over = hasBudget && spent > budget;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-sm">
        <span className="font-medium">Monthly budget</span>
        <span className="text-soft">
          {hasBudget ? (
            <>
              <span className="num font-semibold text-ink">{money(spent, { decimals: false })}</span> of {money(budget, { decimals: false })}
            </>
          ) : (
            <span className="num font-semibold text-ink">Not set yet</span>
          )}
        </span>
      </div>
      <ProgressBar value={pct} color={over ? "var(--c-danger)" : pct > 80 ? "#e9a312" : "var(--c-primary)"} thin={compact} label="Budget used" />
      <p className={cx("mt-1.5 flex items-center gap-1.5 text-small", over ? "font-medium text-danger-ink" : "text-soft")}>
        {!hasBudget
          ? `${money(spent, { decimals: false })} spent this month · set a budget anytime`
          : over
            ? `${money(spent - budget, { decimals: false })} over budget`
            : `${money(budget - spent, { decimals: false })} left to spend`}
      </p>
    </div>
  );
}

export function monthColumns(months: { key: string; total: number }[]) {
  return months.map((m) => ({
    label: fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "short" }),
    title: fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "long" }),
    value: m.total,
  }));
}

/** Interactive SVG area + smooth curve chart with floating hover/focus tooltip. */
export function SpendingTrendChart({ points, label = "Monthly spending trend line chart" }: { points: SpendingTrendPoint[]; label?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [wrapW, setWrapW] = useState(640);
  const maxVal = Math.max(100, ...points.map((p) => p.amount));
  const niceMax = Math.ceil((maxVal * 1.18) / 500) * 500 || 500;
  const peakIdx = points.reduce((best, p, i) => (p.amount > (points[best]?.amount ?? -1) ? i : best), 0);
  const [activeIdx, setActiveIdx] = useState(peakIdx);

  useEffect(() => {
    setActiveIdx(peakIdx);
  }, [peakIdx, points.length]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (el.clientWidth > 0) setWrapW(el.clientWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = Math.max(320, Math.round(wrapW));
  const H = 224;
  const padL = 52;
  const padR = 24;
  const padT = 44;
  const padB = 32;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const coords = points.map((p, i) => {
    const x = padL + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
    const y = padT + plotH - (p.amount / niceMax) * plotH;
    return { ...p, x, y };
  });

  // Smooth cubic spline path
  const linePath = coords.reduce((acc, pt, i) => {
    if (i === 0) return `M ${pt.x} ${pt.y}`;
    const prev = coords[i - 1];
    const cx1 = prev.x + (pt.x - prev.x) * 0.45;
    const cx2 = pt.x - (pt.x - prev.x) * 0.45;
    return `${acc} C ${cx1} ${prev.y}, ${cx2} ${pt.y}, ${pt.x} ${pt.y}`;
  }, "");
  const areaPath = coords.length
    ? `${linePath} L ${coords[coords.length - 1].x} ${padT + plotH} L ${coords[0].x} ${padT + plotH} Z`
    : "";

  const active = coords[clamp(activeIdx, 0, Math.max(0, coords.length - 1))];
  const tipW = 112;
  const tipX = active ? clamp(active.x - tipW / 2, padL, W - padR - tipW) : padL;
  const tipY = active ? Math.max(4, active.y - 42) : 4;

  const ticks = [0, 0.5, 1];

  return (
    <div ref={wrapRef} className="relative w-full pt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[224px] w-full overflow-visible" role="img" aria-label={label}>
        <defs>
          <linearGradient id="spendAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--c-primary)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--c-primary)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {ticks.map((t) => {
          const y = padT + plotH - t * plotH;
          const val = Math.round(niceMax * t);
          return (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--line)" strokeDasharray="3 4" />
              <text x={padL - 8} y={y + 3.5} textAnchor="end" className="num fill-[var(--c-muted)] text-[10px]">
                {val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : val}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#spendAreaGrad)" />}
        {linePath && <path d={linePath} fill="none" stroke="var(--c-primary)" strokeWidth="2.5" strokeLinecap="round" />}

        {active && (
          <line x1={active.x} x2={active.x} y1={active.y} y2={padT + plotH} stroke="var(--c-primary)" strokeDasharray="3 3" strokeOpacity="0.45" />
        )}

        {coords.map((pt, i) => {
          const on = i === activeIdx;
          return (
            <g key={pt.rangeLabel} className="cursor-pointer" onMouseEnter={() => setActiveIdx(i)} onClick={() => setActiveIdx(i)} tabIndex={0} onFocus={() => setActiveIdx(i)} aria-label={`${pt.rangeLabel}: ${money(pt.amount)}`}>
              <circle cx={pt.x} cy={pt.y} r={16} fill="transparent" />
              {on && <circle cx={pt.x} cy={pt.y} r={9} fill="var(--c-primary)" fillOpacity="0.22" />}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={on ? 5 : 3.5}
                fill={on ? "white" : "var(--c-glass)"}
                stroke="var(--c-primary)"
                strokeWidth={on ? 2.5 : 2}
                style={{ transition: "r var(--t-fast) var(--ease-out)" }}
              />
              {pt.label && (
                <text x={pt.x} y={H - 6} textAnchor="middle" className="fill-[var(--c-muted)] text-[10.5px] font-medium">
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}

        {active && (
          <g transform={`translate(${tipX}, ${tipY})`} className="pointer-events-none">
            <rect width={tipW} height={32} rx={9} fill="var(--c-glass-strong, var(--c-glass))" stroke="color-mix(in srgb, var(--c-primary) 35%, var(--c-border))" strokeWidth="1" />
            <text x={tipW / 2} y={13} textAnchor="middle" className="num fill-[var(--c-text)] text-[11px] font-semibold">
              {money(active.amount, { decimals: false })}
            </text>
            <text x={tipW / 2} y={25} textAnchor="middle" className="fill-[var(--c-muted)] text-[9.5px]">
              {active.rangeLabel}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

/**
 * A savings jar's deposits per month, oldest to newest; the last bar is the month being viewed and
 * carries its amount. A month with nothing saved shows a thin baseline so the gap still reads.
 */
export function JarMonthsChart({ months, label }: { months: { key: string; total: number }[]; label: string }) {
  const max = Math.max(1, ...months.map((m) => m.total));
  const plot = 132;
  const last = months.length - 1;
  return (
    <div role="img" aria-label={label} className="money-bars">
      <div aria-hidden="true" className="flex items-end gap-3" style={{ height: plot + 24 }}>
        {months.map((m, i) => {
          const on = i === last;
          return (
            <div key={m.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
              {on && <span className="num text-[0.8rem] font-medium whitespace-nowrap">{money(m.total, { decimals: false })}</span>}
              <span
                className={cx("money-bar", on && "is-current", m.total <= 0 && "is-zero")}
                style={{ height: m.total > 0 ? Math.max(8, (m.total / max) * plot) : 2 }}
              />
            </div>
          );
        })}
      </div>
      <div aria-hidden="true" className="mt-2 flex gap-3">
        {months.map((m, i) => (
          <span key={m.key} className={cx("min-w-0 flex-1 truncate text-center text-[0.75rem]", i === last ? "font-medium" : "text-soft")}>
            {fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "short" })}
          </span>
        ))}
      </div>
    </div>
  );
}
