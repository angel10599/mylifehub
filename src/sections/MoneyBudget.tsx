import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { MoneyInput, Segmented, SwitchRow, parseMoney } from "../components/ui/Controls";
import { useToast } from "../components/ui/Feedback";
import { Tag } from "../components/ui/Misc";
import { ProgressBar } from "../components/ui/Progress";
import { EXPENSE_CATS } from "../data/meta";
import { financeSummary, spendingSeriesForMonth, type SpendingTrendPoint } from "../data/selectors";
import { budgetForMonth, shiftMonthKey } from "../data/budgets";
import { setMonthBudget, updateSettings, useAppState } from "../data/store";
import { tooMuchMoney, tooMuchMoneyMessage } from "../data/limits";
import { addDays, addMonths, formatDate, fromISO, monthLabel, startOfMonth, todayISO, type ISODate } from "../lib/date";
import { cx, money } from "../lib/format";
import { SpendingTrendChart } from "./MoneyCharts";
import { CardHead, Cell, Strip } from "./MoneyParts";

const WARN = "#e9a312";
const whole = (n: number) => money(n, { decimals: false });

/**
 * Today's date, kept current while the page stays open: it moves on just after midnight, and is
 * checked again when the app comes back to the screen (a sleeping laptop misses the timer).
 */
function useToday(): ISODate {
  const [today, setToday] = useState<ISODate>(todayISO);
  useEffect(() => {
    let timer = 0;
    const sync = () => setToday(todayISO());
    const schedule = () => {
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
      timer = window.setTimeout(() => (sync(), schedule()), next.getTime() - now.getTime());
    };
    schedule();
    const onVisible = () => document.visibilityState === "visible" && sync();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", sync);
    };
  }, []);
  return today;
}

/** Previous / next month. One month ahead can be opened (to see the budget it starts with). */
export function MonthSwitcher({ month, onChange, today = todayISO() }: { month: ISODate; onChange: (m: ISODate) => void; today?: ISODate }) {
  const nextMonth = addMonths(startOfMonth(today), 1);
  return (
    <>
      <button type="button" className="money-month-btn" aria-label="Previous month" onClick={() => onChange(addMonths(month, -1))}>
        <ChevronLeft size={18} />
      </button>
      <span className="money-month-label" aria-live="polite">
        {monthLabel(month)}
      </span>
      <button type="button" className="money-month-btn" aria-label="Next month" onClick={() => onChange(addMonths(month, 1))} disabled={month >= nextMonth}>
        <ChevronRight size={18} />
      </button>
    </>
  );
}

/**
 * The month's budget form (opened from Edit budget / Set budget in the month row). Changes only this
 * month. For this month and next, it also has "Repeat my budget every month" (a setting for all
 * new months, saved with the budget).
 */
function BudgetForm({ monthKey, monthName, isPast, budget, repeat, onClose }: { monthKey: string; monthName: string; isPast: boolean; budget: number; repeat: boolean; onClose: () => void }) {
  const toast = useToast();
  const [value, setValue] = useState(budget > 0 ? String(budget) : "");
  const [repeatOn, setRepeatOn] = useState(repeat);
  useEffect(() => setValue(budget > 0 ? String(budget) : ""), [monthKey, budget]);
  // Ready to type in as soon as it opens
  useEffect(() => {
    const input = document.getElementById("budget");
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);

  return (
    <form
      className="grid max-w-[560px] gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const v = parseMoney(value);
        if (v === null || v <= 0) return toast({ title: "Enter a budget above zero", tone: "error" });
        if (tooMuchMoney(v)) return toast({ title: tooMuchMoneyMessage("The budget"), tone: "error" });
        setMonthBudget(monthKey, v);
        if (!isPast && repeatOn !== repeat) updateSettings({ budgetRepeat: repeatOn });
        toast({ title: `Budget for ${monthName} saved`, body: !isPast && repeatOn ? `${money(v)} · repeats every month` : money(v) });
        onClose();
      }}
    >
      <label className="field-label !mb-0" htmlFor="budget">
        Budget for {monthName}
      </label>
      <div className="flex gap-2">
        <div className="money-budget-input min-w-0 flex-1">
          <MoneyInput id="budget" value={value} onChange={setValue} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={parseMoney(value) === budget && repeatOn === repeat}>
          Save
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
      {isPast ? (
        <p className="text-soft text-small">Changes only {monthName}. Other months keep their own budgets.</p>
      ) : (
        <SwitchRow
          checked={repeatOn}
          onChange={setRepeatOn}
          label="Repeat my budget every month"
          hint={
            repeatOn
              ? "Each new month starts with the latest budget. You can still change any month."
              : "Each new month starts without a budget, so you can set a new one. Past months keep theirs."
          }
        />
      )}
    </form>
  );
}


/**
 * The pace bar: how much of the budget is used, with a line at today's place in the month. The
 * Today label sits under the line, moving inside the edges and onto its own line when it would
 * run into the "% used" label.
 */
function PaceBar({ usedPct, monthPct, color, current, todayLabel }: { usedPct: number; monthPct: number; color: string; current: boolean; todayLabel: string }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const usedRef = useRef<HTMLSpanElement>(null);
  const todayRef = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<{ x: number; stacked: boolean } | null>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || !current) return;
    const measure = () => {
      const w = row.clientWidth;
      const usedW = usedRef.current?.offsetWidth ?? 0;
      const todayW = todayRef.current?.offsetWidth ?? 0;
      if (!w || !todayW) return;
      const x = Math.min(Math.max((monthPct / 100) * w - todayW / 2, 0), w - todayW);
      setPlace({ x, stacked: x < usedW + 12 });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    return () => ro.disconnect();
  }, [monthPct, usedPct, current]);

  // Far over budget the exact % says little and is hard to read ("400015%"), so it's capped
  const used = Math.round(usedPct);
  const usedText = used > 999 ? "Over 999%" : `${used}%`;
  const passed = Math.round(monthPct);
  return (
    <div className="money-pace" role="img" aria-label={current ? `${usedText} of budget used, ${passed}% of the month passed (${todayLabel})` : `${usedText} of budget used; the month has ended`}>
      <div className="money-pace-bar" aria-hidden="true">
        <span className="money-pace-fill" style={{ width: `${Math.min(usedPct, 100)}%`, background: color }} />
        {current && <i className="money-pace-today" style={{ left: `${monthPct}%` }} />}
      </div>
      <div ref={rowRef} className={cx("money-pace-labels", place?.stacked && "is-stacked")} aria-hidden="true">
        <span ref={usedRef}>{usedText} of budget used</span>
        {current ? (
          <span ref={todayRef} className="money-pace-today-lbl" style={place ? { left: place.x } : { left: `${monthPct}%`, transform: "translateX(-50%)" }}>
            Today, {todayLabel} · {passed}% of month
          </span>
        ) : (
          <span className="money-pace-end">Month ended</span>
        )}
      </div>
    </div>
  );
}

/** "Dec 13–16" → "between Dec 13 and 16"; "Dec 5" → "on Dec 5". */
function whenText(rangeLabel: string) {
  const [from, to] = rangeLabel.split("–");
  return to ? `between ${from} and ${to}` : `on ${from}`;
}

/** A summary of the chart for screen readers. */
function chartSummary(points: SpendingTrendPoint[], monthName: string, spent: number) {
  const used = points.filter((p) => p.amount > 0);
  if (used.length === 0) return `Spending in ${monthName}: nothing spent.`;
  if (used.length === 1) return `Spending in ${monthName}: ${whole(used[0].amount)} ${whenText(used[0].rangeLabel)}, nothing on other days.`;
  const peak = used.reduce((best, p) => (p.amount > best.amount ? p : best), used[0]);
  return `Spending in ${monthName}: ${whole(spent)} in total; the most, ${whole(peak.amount)}, ${whenText(peak.rangeLabel)}.`;
}

/** Spending by category, largest first: each with its amount, share of the month's spending and a bar. */
function CategoryList({ byCategory, spent }: { byCategory: Record<string, number>; spent: number }) {
  const cats = Object.entries(byCategory)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...cats.map(([, v]) => v));
  return (
    <ul className="money-cats" aria-label="Spending by category">
      {cats.map(([k, v]) => {
        const m = EXPENSE_CATS[k as keyof typeof EXPENSE_CATS];
        const exact = spent > 0 ? (v / spent) * 100 : 0;
        const share = exact > 0 && exact < 0.5 ? "<1" : String(Math.round(exact));
        return (
          <li key={k}>
            <div className="mb-1.5 flex items-center justify-between gap-3 text-body-sm">
              <span className="flex min-w-0 items-center gap-2 font-medium">
                <m.icon size={15} className="flex-none" style={{ color: m.color }} aria-hidden="true" />
                <span className="truncate">{m.label}</span>
              </span>
              <span className="num flex-none">
                <span className="font-semibold">{whole(v)}</span> <span className="text-soft text-caption">{share}%</span>
              </span>
            </div>
            <ProgressBar value={(v / max) * 100} color={m.color} thin label={`${m.label}: ${whole(v)}, ${share}% of spending`} />
          </li>
        );
      })}
    </ul>
  );
}

type SpendView = "cats" | "trend";
const VIEW_KEY = "mylifehub:money-spend-view";
function rememberedView(): SpendView {
  try {
    return sessionStorage.getItem(VIEW_KEY) === "trend" ? "trend" : "cats";
  } catch {
    return "cats";
  }
}

/**
 * Budget for one month: the month and its status, four key numbers, the pace bar, then where the
 * money went (by category, or over the month). Past months show how the month ended; next month
 * shows the budget it starts with.
 */
export function BudgetView({ month, onMonth, formOpen, onFormOpen }: { month: ISODate; onMonth: (m: ISODate) => void; formOpen: boolean; onFormOpen: (open: boolean) => void }) {
  const s = useAppState();
  const toast = useToast();
  const today = useToday();
  const key = month.slice(0, 7);
  const thisKey = today.slice(0, 7);
  const isCurrent = key === thisKey;
  const isFuture = key > thisKey;
  const isPast = key < thisKey;
  const lastDay = addDays(addMonths(startOfMonth(month), 1), -1);
  const f = useMemo(() => financeSummary(s, isCurrent ? today : lastDay), [s, isCurrent, today, lastDay]);
  const trend = useMemo(() => spendingSeriesForMonth(s, key), [s, key, today]);
  const expenseCount = useMemo(() => s.expenses.filter((e) => e.date.slice(0, 7) === key).length, [s.expenses, key]);

  const [view, setViewState] = useState<SpendView>(rememberedView);
  const setView = (v: SpendView) => {
    setViewState(v);
    try {
      sessionStorage.setItem(VIEW_KEY, v);
    } catch {
      /* private mode: not remembered */
    }
  };

  const monthName = monthLabel(month);
  const budget = f.budget;
  const spent = f.spent;
  const hasBudget = budget > 0;
  const left = budget - spent;
  const usedPct = hasBudget ? (spent / budget) * 100 : 0;

  // How far through the selected month today is (worked out from today's real date and that
  // month's number of days), and the days still to spend in, today included. Only the current
  // month shows it: a past month has ended, and next month hasn't started.
  const daysInMonth = fromISO(lastDay).getDate();
  const dayNo = fromISO(today).getDate();
  const daysLeft = daysInMonth - dayNo + 1;
  const monthPct = (dayNo / daysInMonth) * 100;
  const perDay = left > 0 ? Math.floor(left / daysLeft) : 0;

  const status = !hasBudget || isFuture
    ? null
    : usedPct > 100
      ? { label: "Over budget", color: "var(--c-danger)" }
      : !isCurrent
        ? { label: "Within budget", color: "var(--c-success)" }
        : usedPct <= monthPct + 5
          ? { label: "On track", color: "var(--c-success)" }
          : { label: "Spending fast", color: WARN };
  const barColor = usedPct > 100 ? "var(--c-danger)" : status?.label === "Spending fast" ? WARN : "var(--c-primary)";

  const editButton = (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() => onFormOpen(!formOpen)}
      aria-expanded={formOpen}
      aria-label={`${hasBudget ? "Change" : "Set"} the budget for ${monthName}`}
    >
      <Pencil size={14} aria-hidden="true" /> {hasBudget ? "Edit budget" : "Set budget"}
    </button>
  );
  const budgetForm = formOpen && (
    <BudgetForm monthKey={key} monthName={monthName} isPast={isPast} budget={budget} repeat={s.settings.budgetRepeat === true} onClose={() => onFormOpen(false)} />
  );

  // A month without a budget can reuse the previous month's with one tap (never automatically)
  const prevKey = shiftMonthKey(key, -1);
  const prevBudget = hasBudget ? 0 : budgetForMonth(s.settings, prevKey);
  const prevName = monthLabel(`${prevKey}-01`);
  const reuseButton = prevBudget > 0 && !formOpen && (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() => {
        setMonthBudget(key, prevBudget);
        toast({ title: `Budget for ${monthName} saved`, body: `${whole(prevBudget)}, the same as ${prevName}` });
      }}
    >
      Use {prevName}&apos;s budget ({whole(prevBudget)})
    </button>
  );

  // Savings jars that month: money put in and taken out (that month's entries, not jar balances)
  const jarMoves = useMemo(() => s.savings.flatMap((g) => g.history.filter((h) => h.date.slice(0, 7) === key).map((h) => h.amount)), [s.savings, key]);
  const jarIn = jarMoves.filter((a) => a > 0).reduce((a, b) => a + b, 0);
  const jarOut = jarMoves.filter((a) => a < 0).reduce((a, b) => a - b, 0);
  const spentHint = `${expenseCount === 1 ? "1 expense" : `${expenseCount} expenses`}${f.spentBills > 0 ? ` · ${whole(f.spentBills)} bills` : ""}`;

  let perDayCell: ReactNode;
  if (isPast) perDayCell = <Cell label="Average per day" value={whole(spent / daysInMonth)} hint={`over the ${daysInMonth} days`} valueClass="money-headline is-accent" />;
  else if (!hasBudget) perDayCell = <Cell label="Safe per day" value="—" hint="Set a budget to see this" valueClass="money-headline" />;
  else
    perDayCell = (
      <Cell
        label="Safe per day"
        value={whole(perDay)}
        hint={left > 0 ? (daysLeft === 1 ? "for today, the last day" : `for the ${daysLeft} days left`) : left < 0 ? "you're over budget" : "the budget is used up"}
        valueClass="money-headline is-accent"
      />
    );

  return (
    <section className="money-tab" aria-label="Budget">
      <div className="money-month-row">
        <MonthSwitcher month={month} onChange={onMonth} today={today} />
        <div className="ml-auto flex items-center gap-2.5">
          {status && <Tag color={status.color}>{status.label}</Tag>}
          {editButton}
        </div>
      </div>

      {isFuture ? (
        <div className="money-budget-top">
          <Strip cells={1} label={`Budget for ${monthName}`} className="is-single">
            <Cell label="Budget" value={hasBudget ? whole(budget) : "Not set"} hint={`Starts ${formatDate(startOfMonth(month))}`} />
          </Strip>
          {budgetForm || (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className="text-soft text-small">
                {s.settings.monthlyBudgets?.[key] !== undefined
                  ? `You've set ${monthName}'s budget ahead of time. Use Edit budget to change it.`
                  : hasBudget
                    ? `${monthName} will start with this budget, because your budget repeats every month. Use Edit budget to plan a different amount.`
                    : `${monthName} starts without a budget. You can set one now with Set budget, or when the month begins.`}
              </p>
              {reuseButton}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="money-budget-top">
            <Strip cells={4} label={`${monthName} in numbers`}>
              {perDayCell}
              <Cell
                label="Left to spend"
                value={!hasBudget ? "—" : left < 0 ? `−${whole(-left)}` : whole(left)}
                hint="budget minus spent"
                valueClass={cx("money-left", hasBudget && left < 0 && "is-danger")}
              />
              <Cell label="Spent" value={whole(spent)} hint={spentHint} />
              <Cell label="Budget" value={hasBudget ? whole(budget) : "Not set"} hint={hasBudget ? "your spending limit" : "use Set budget above"} />
            </Strip>

            {budgetForm}

            {hasBudget ? (
              <PaceBar usedPct={usedPct} monthPct={monthPct} color={barColor} current={isCurrent} todayLabel={formatDate(today, { month: "short", day: "numeric" })} />
            ) : (
              !formOpen && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="text-soft text-small">
                    {isPast ? `No budget was set for ${monthName}.` : `No budget for ${monthName} yet. Set one to see how much is safe to spend each day.`}
                  </p>
                  {reuseButton}
                </div>
              )
            )}

            {(jarIn > 0 || jarOut > 0) && (
              <p className="money-jar-line text-small">
                <span className="text-soft">Savings jars in {monthName}:</span> <span className="num font-semibold">{whole(jarIn)}</span> put in
                {jarOut > 0 && (
                  <>
                    {" "}· <span className="num font-semibold">{whole(jarOut)}</span> taken out
                  </>
                )}{" "}
                <Link to="/money?item=jars" className="text-primary font-medium hover:underline">
                  See jars
                </Link>
              </p>
            )}
          </div>

          <section className="money-card glass-soft" aria-labelledby="money-spend-title">
            <CardHead
              id="money-spend-title"
              title={`Where did my money go in ${monthName}?`}
              desc="Switch views to see your categories or the heavy spending days."
              aside={
                <Segmented<SpendView>
                  ariaLabel="Show spending"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "cats", label: "By category" },
                    { value: "trend", label: "Over the month" },
                  ]}
                />
              }
            />
            {view === "trend" ? (
              <SpendingTrendChart points={trend} label={chartSummary(trend, monthName, spent)} compact />
            ) : spent > 0 ? (
              <CategoryList byCategory={f.byCategory} spent={spent} />
            ) : (
              <p className="text-soft py-4 text-small">Nothing spent in {monthName} yet. Use Log expense to add what you spend.</p>
            )}
          </section>
        </>
      )}
    </section>
  );
}
