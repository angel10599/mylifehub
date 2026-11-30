import { ArrowRight, HandCoins, Lightbulb, Minus, ReceiptText, Sparkles, Star, TrendingUp, Wallet } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { Sparkle } from "../components/illustrations/Shapes";
import { EmptyState, IconBadge } from "../components/ui/Misc";
import { Select } from "../components/ui/Overlay";
import { ProgressBar, useAnimatedValue } from "../components/ui/Progress";
import { BILL_CATS, EXPENSE_CATS, HUE } from "../data/meta";
import { monthOptions as toMonthOptions } from "../data/options";
import { availableFinanceMonths, financeSummary, spendingSeriesForMonth, type SpendingTrendPoint } from "../data/selectors";
import { useAppState } from "../data/store";
import { addDays, addMonths, formatDate, fromISO, todayISO } from "../lib/date";
import { clamp, cx, money } from "../lib/format";

type GoTab = (t: "bills" | "spending" | "history") => void;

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
      <ProgressBar value={pct} color={over ? "#e5687e" : pct > 80 ? "#e9a312" : "var(--c-primary)"} thin={compact} label="Budget used" />
      <p className={cx("mt-1.5 flex items-center gap-1.5 text-[0.8rem]", over ? "font-medium text-[#c0444b]" : "text-soft")}>
        {!hasBudget
          ? `${money(spent, { decimals: false })} spent this month · set a budget anytime`
          : over
            ? `${money(spent - budget, { decimals: false })} over budget`
            : `${money(budget - spent, { decimals: false })} left to spend`}
      </p>
    </div>
  );
}

export function CategoryBars({ byCategory, limit = 6 }: { byCategory: Record<string, number>; limit?: number }) {
  const cats = Object.entries(byCategory)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
  const max = Math.max(1, ...cats.map(([, v]) => v));
  if (!cats.length) return <p className="text-soft text-sm">No spending logged this month.</p>;
  return (
    <ul className="grid gap-2">
      {cats.map(([k, v]) => {
        const m = EXPENSE_CATS[k as keyof typeof EXPENSE_CATS];
        return (
          <li key={k} className="grid grid-cols-[96px_1fr_auto] items-center gap-2 text-[0.82rem]" title={`${m.label}: ${money(v)}`}>
            <span className="flex items-center gap-1.5 truncate">
              <m.icon size={13} className="text-soft" /> {m.label}
            </span>
            <span className="bar bar-thin">
              <span style={{ ["--v" as string]: `${(v / max) * 100}%` }} />
            </span>
            <span className="num text-right font-medium">{money(v, { decimals: false })}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function monthColumns(months: { key: string; total: number }[]) {
  return months.map((m) => ({
    label: fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "short" }),
    title: fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "long" }),
    value: m.total,
  }));
}

/** Multi-segment animated budget donut chart showing category proportions and total budget used. */
export function BudgetDonutChart({
  segments,
  usedPct,
  overBudget,
  size = 136,
}: {
  segments: { label: string; value: number; color: string }[];
  usedPct: number;
  overBudget: boolean;
  size?: number;
}) {
  const stroke = 15;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const fillRatio = useAnimatedValue(clamp(usedPct / 100, 0, 1));
  const totalSeg = segments.reduce((a, x) => a + x.value, 0);

  let acc = 0;
  const arcs = totalSeg
    ? segments.map((seg) => {
        const share = seg.value / totalSeg;
        const arcLen = share * fillRatio * circ;
        const offset = acc * fillRatio * circ;
        acc += share;
        return { ...seg, arcLen, offset };
      })
    : [];

  return (
    <div className="relative grid flex-none place-items-center" style={{ width: size, height: size }} role="img" aria-label={`${Math.round(usedPct)}% of monthly budget used`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="color-mix(in srgb, var(--c-text) 9%, transparent)" strokeWidth={stroke} />
        {arcs.map((a) => (
          <circle
            key={a.label}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={a.color}
            strokeWidth={stroke}
            strokeDasharray={`${Math.max(0, a.arcLen - 1.5)} ${circ}`}
            strokeDashoffset={-a.offset}
            strokeLinecap="butt"
            style={{ transition: "stroke-dasharray 750ms var(--ease-out), stroke-dashoffset 750ms var(--ease-out)" }}
          />
        ))}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className={cx("num text-[1.45rem] leading-none font-bold", overBudget && "text-[#e5687e]")}>{Math.round(usedPct)}%</span>
        <span className="text-soft mt-1 text-[0.72rem] font-medium">{overBudget ? "Over" : "Used"}</span>
      </div>
    </div>
  );
}

/** Interactive SVG area + smooth curve chart with floating hover/focus tooltip. */
export function SpendingTrendChart({ points }: { points: SpendingTrendPoint[] }) {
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
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[224px] w-full overflow-visible" role="img" aria-label="Monthly spending trend line chart">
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
                style={{ transition: "r 160ms var(--ease-out)" }}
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

/** Money Overview dashboard: Budget Overview donut, Key Insights, Spending Trend, and Recent Transactions. */
export function MoneyOverview({
  monthKey,
  onMonthChange,
  monthOptions,
  goTab,
}: {
  monthKey?: string;
  onMonthChange?: (m: string) => void;
  monthOptions?: { value: string; label: string }[];
  goTab: GoTab;
}) {
  const s = useAppState();
  const edit = useEditor();
  const nav = useNavigate();
  const today = todayISO();

  const monthsList = useMemo(
    () =>
      monthOptions ?? toMonthOptions(availableFinanceMonths(s, today)),
    [monthOptions, s, today],
  );
  const [localMonth, setLocalMonth] = useState(today.slice(0, 7));
  const activeMonth = monthKey ?? localMonth;
  const setActiveMonth = onMonthChange ?? setLocalMonth;

  const isCurrentMonth = activeMonth === today.slice(0, 7);
  const monthRefDate = isCurrentMonth ? today : addDays(addMonths(activeMonth + "-01", 1), -1);
  const f = useMemo(() => financeSummary(s, monthRefDate), [s, monthRefDate]);
  const trendSeries = useMemo(() => spendingSeriesForMonth(s, activeMonth), [s, activeMonth]);

  const hasBudget = f.budget > 0;
  const usedPct = hasBudget ? (f.spent / f.budget) * 100 : 0;
  const overBudget = hasBudget && f.spent > f.budget;

  const sortedCats = useMemo(
    () =>
      Object.entries(f.byCategory)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => {
          const meta = EXPENSE_CATS[k as keyof typeof EXPENSE_CATS];
          return { key: k, label: meta?.label ?? k, color: meta?.color ?? HUE.violet, value: v };
        }),
    [f.byCategory],
  );

  // Build crisp 3-item legend rollup + keep full categories in donut arcs
  const legendCats = useMemo(() => {
    if (sortedCats.length <= 4) return sortedCats;
    const head = sortedCats.slice(0, 3);
    const restVal = sortedCats.slice(3).reduce((a, x) => a + x.value, 0);
    return [...head, { key: "_other", label: "Other", color: HUE.mist, value: restVal }];
  }, [sortedCats]);

  // Real calculated Key Insights
  const topCat = sortedCats[0];
  const topCatPct = topCat && f.spent > 0 ? Math.round((topCat.value / f.spent) * 100) : 0;
  const [yNum, mNum] = activeMonth.split("-").map(Number);
  const totalDays = new Date(yNum || 2026, mNum || 1, 0).getDate();
  const daysLeft = isCurrentMonth ? Math.max(1, totalDays - Number(today.slice(8, 10)) + 1) : 1;
  const dailyAllowance = f.remaining > 0 ? f.remaining / daysLeft : 0;
  const monthName = fromISO(activeMonth + "-01").toLocaleDateString(undefined, { month: "long" });

  const statusPillText = !hasBudget
    ? "Flexible budget"
    : f.spent === 0
      ? "Ready to track!"
      : overBudget
        ? "Over budget"
        : usedPct > 85
          ? "Watch pace!"
          : "You're on track!";

  // Latest real unified transactions (expenses, bill payments, savings, withdrawals)
  const recentTx = useMemo(() => {
    const items: { id: string; title: string; date: string; sub: string; amount: number; icon: typeof Wallet; color: string; open: () => void }[] = [];
    s.expenses.forEach((e) => {
      const m = EXPENSE_CATS[e.category];
      items.push({ id: e.id, title: e.title, date: e.date, sub: m.label, amount: -e.amount, icon: m.icon, color: m.color, open: () => edit("expense", { item: e }) });
    });
    s.bills.forEach((b) =>
      b.history.forEach((h) => {
        const m = BILL_CATS[b.category];
        items.push({ id: h.id, title: b.name, date: h.paidOn, sub: "Bill payment", amount: -h.amount, icon: m.icon, color: m.color, open: () => edit("bill", { item: b }) });
      }),
    );
    s.savings.forEach((g) =>
      g.history.forEach((h) =>
        items.push({
          id: h.id,
          title: g.name,
          date: h.date,
          sub: h.amount >= 0 ? "Saved" : "Withdrawn",
          amount: h.amount,
          icon: h.amount >= 0 ? HandCoins : Minus,
          color: g.color,
          open: () => nav(`/plans?tab=savings&focus=${g.id}`),
        }),
      ),
    );
    return items.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  }, [s.expenses, s.bills, s.savings, edit, nav]);

  const stairHeights = [26, 38, 52, 66, 80, 94];
  const activeBars = f.spent === 0 ? 1 : Math.min(6, Math.max(2, Math.round((clamp(usedPct, 0, 100) / 100) * 6)));

  return (
    <div className="grid gap-5">
      {/* Row 1: Budget Overview (left) + Key Insights (right) */}
      <div className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-[minmax(0,1.6fr)_360px]">
        <section className="glass panel-pad relative flex flex-col justify-between overflow-hidden">
          <div className="mb-5 flex items-center justify-between gap-2">
            <h2 className="h-card flex items-center gap-2">
              <Star size={17} className="text-primary" /> Budget Overview
            </h2>
            <span className="text-soft text-xs font-medium">{monthName}</span>
          </div>

          <div className="grid items-center gap-6 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)]">
            {/* Donut + Legend + Total/Remaining summary box */}
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center gap-5">
                <BudgetDonutChart segments={sortedCats} usedPct={usedPct} overBudget={overBudget} />
                <div className="min-w-[140px] flex-1">
                  {legendCats.length === 0 ? (
                    <p className="text-soft text-sm">No spending logged in {monthName} yet.</p>
                  ) : (
                    <ul className="grid gap-2 text-[0.86rem]">
                      {legendCats.map((c) => (
                        <li key={c.key} className="flex items-center justify-between gap-3">
                          <span className="flex min-w-0 items-center gap-2 truncate">
                            <span className="size-2.5 flex-none rounded-full" style={{ background: c.color }} />
                            <span className="truncate font-medium">{c.label}</span>
                          </span>
                          <span className="num font-semibold">{money(c.value, { decimals: false })}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="glass-soft grid grid-cols-2 divide-x divide-[var(--line)] !rounded-[var(--r-sm)] px-4 py-3">
                <div className="flex items-center gap-2.5 pr-3">
                  <IconBadge icon={Wallet} color="var(--c-primary)" size={32} />
                  <div className="min-w-0">
                    <p className="text-soft text-[0.72rem]">Total Budget</p>
                    <p className="num truncate text-[1.05rem] font-semibold">
                      {hasBudget ? money(f.budget, { decimals: false }) : "Not set"}
                    </p>
                  </div>
                </div>
                <div className="pl-3.5">
                  <p className="text-soft text-[0.72rem]">
                    {!hasBudget ? "Status" : overBudget ? "Over Budget" : "Remaining"}
                  </p>
                  <p className={cx("num truncate text-[1.05rem] font-semibold", overBudget ? "text-[#e5687e]" : "text-[color-mix(in_srgb,#1d8a62_85%,var(--c-text))]")}>
                    {hasBudget ? money(Math.abs(f.remaining), { decimals: false }) : "No limit set"}
                  </p>
                </div>
              </div>
            </div>

            {/* Right mini financial staircase visualization */}
            <div className="glass-soft relative flex flex-col justify-between overflow-hidden !rounded-[var(--r-md)] p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="glass-strong inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.74rem] font-semibold text-primary">
                  <Sparkles size={12} /> {statusPillText}
                </span>
                <Sparkle size={14} color="var(--c-secondary)" />
              </div>

              <div className="relative mt-2 flex h-[96px] items-end gap-2 px-1 pt-4">
                {stairHeights.map((h, i) => {
                  const lit = i < activeBars;
                  return (
                    <div
                      key={h}
                      className="flex-1 rounded-t-md transition-all duration-500"
                      style={{
                        height: `${h}%`,
                        background: lit
                          ? "linear-gradient(180deg, var(--c-primary), color-mix(in srgb, var(--c-primary) 45%, transparent))"
                          : "color-mix(in srgb, var(--c-text) 10%, transparent)",
                        opacity: lit ? 0.92 : 0.45,
                      }}
                    />
                  );
                })}
              </div>

              <p className="text-soft mt-2.5 text-[0.76rem]">
                {f.spent === 0 ? "Log an expense or bill to track progress." : `${money(f.spent, { decimals: false })} spent across ${sortedCats.length} ${sortedCats.length === 1 ? "category" : "categories"}`}
              </p>
            </div>
          </div>
        </section>

        {/* Key Insights Card */}
        <section className="glass panel-pad relative flex flex-col justify-between overflow-hidden">
          <div>
            <h2 className="h-card mb-4 flex items-center gap-2">
              <Sparkles size={17} className="text-primary" /> Key Insights
            </h2>
            <ul className="grid gap-4">
              <li className="flex items-start gap-3">
                <IconBadge icon={TrendingUp} color="var(--c-primary)" size={34} />
                <p className="text-[0.86rem] leading-snug">
                  {!hasBudget
                    ? `You've spent ${money(f.spent, { decimals: false })} in ${monthName}.`
                    : overBudget
                      ? `You exceeded your ${monthName} budget by ${money(Math.abs(f.remaining), { decimals: false })} (${Math.round(usedPct)}%).`
                      : `You spent ${Math.round(usedPct)}% of your budget in ${monthName}.`}
                </p>
              </li>
              <li className="flex items-start gap-3">
                <IconBadge icon={Star} color={topCat?.color ?? HUE.yellow} size={34} />
                <p className="text-[0.86rem] leading-snug">
                  {topCat ? `Your biggest expense is ${topCat.label} (${topCatPct}%).` : `No expenses recorded yet in ${monthName}.`}
                </p>
              </li>
              <li className="flex items-start gap-3">
                <IconBadge icon={Lightbulb} color={overBudget ? HUE.red : HUE.aqua} size={34} />
                <p className="text-[0.86rem] leading-snug">
                  {overBudget
                    ? "Review bills or adjust your monthly target in Spending & Budget."
                    : f.remaining > 0 && isCurrentMonth
                      ? `${money(f.remaining, { decimals: false })} left — around ${money(dailyAllowance, { decimals: false })}/day for the rest of ${monthName}.`
                      : `Saved ${money(f.savedThisMonth, { decimals: false })} into your jars during ${monthName}.`}
                </p>
              </li>
            </ul>
          </div>

          <button type="button" className="btn btn-primary mt-5 w-full" onClick={() => goTab("spending")}>
            View Details <ArrowRight size={15} />
          </button>
        </section>
      </div>

      {/* Row 2: Spending Trend (left) + Recent Transactions (right) */}
      <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-[minmax(0,1.28fr)_minmax(0,1fr)]">
        <section className="glass panel-pad flex flex-col justify-between">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="h-card flex items-center gap-2">
              <TrendingUp size={17} className="text-primary" /> Spending Trend
            </h2>
            <div className="filter-select">
              <Select
                compact
                value={activeMonth}
                onChange={setActiveMonth}
                ariaLabel="Spending trend month"
                options={monthsList}
              />
            </div>
          </div>
          <SpendingTrendChart points={trendSeries} />
        </section>

        <section className="glass panel-pad flex flex-col">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="h-card flex items-center gap-2">
              <ReceiptText size={16} className="text-primary" /> Recent Transactions
            </h2>
            <button
              type="button"
              className="btn btn-tint btn-sm !min-h-[30px] !px-2.5 text-xs"
              onClick={() => goTab("history")}
            >
              View all <ArrowRight size={13} />
            </button>
          </div>
          {recentTx.length === 0 ? (
            <EmptyState art="bag" compact title="No transactions yet" body="Expenses, bill payments, and savings transfers will show here." />
          ) : (
            <ul className="grid gap-1">
              {recentTx.map((tx) => (
                <li key={tx.id}>
                  <button
                    type="button"
                    className="list-row flex w-full items-center gap-3 rounded-[var(--r-sm)] px-2 py-2 text-left"
                    onClick={tx.open}
                  >
                    <IconBadge icon={tx.icon} color={tx.color} size={34} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.9rem] font-medium">{tx.title}</span>
                      <span className="text-soft block truncate text-[0.75rem]">
                        {formatDate(tx.date, { weekday: "short", month: "short", day: "numeric" })} · {tx.sub}
                      </span>
                    </span>
                    <span className={cx("num flex-none text-[0.92rem] font-semibold", tx.amount >= 0 && "text-[color-mix(in_srgb,#1d8a62_85%,var(--c-text))]")}>
                      {tx.amount >= 0 ? "+" : "−"}
                      {money(Math.abs(tx.amount), { decimals: !Number.isInteger(tx.amount) })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
