import type { AppState, Settings } from "./types";

/**
 * Per-month budgets. Each calendar month ("YYYY-MM") keeps its own budget in
 * `settings.monthlyBudgets`; `settings.monthlyBudget` mirrors the current month's value.
 *
 * - Each new month gets its own entry the first time the app runs in it (at opening, or at midnight
 *   while it's open). It starts with no budget (0) unless the user turned on "Repeat my budget
 *   every month" (`settings.budgetRepeat`), then it starts with the previous month's budget.
 *   Either way it stays editable, and the entry is written once: later runs never change it.
 * - Changing one month never changes another month that already started.
 * - The first time this runs, every month that already has spending, bill payments or savings
 *   gets the single budget the user had then, so past months keep the budget they were tracked
 *   against.
 * - A budget of 0 means "not set" for that month.
 */

const MONTH_KEY = /^\d{4}-\d{2}$/;
/** How far back the first run fills in months (10 years). */
const MAX_BACKFILL_MONTHS = 120;
/** Safety cap on months filled in one pass. */
const MAX_FILL_MONTHS = 240;

export const monthKeyOf = (isoDate: string) => isoDate.slice(0, 7);

/** "YYYY-MM" shifted by `n` months. */
export function shiftMonthKey(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number);
  const index = y * 12 + (m - 1) + n;
  const ny = Math.floor(index / 12);
  const nm = index - ny * 12;
  return `${ny}-${String(nm + 1).padStart(2, "0")}`;
}

function isBudgetValue(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

/** Valid month entries only (keys "YYYY-MM", values ≥ 0). */
export function cleanMonthlyBudgets(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (MONTH_KEY.test(k) && isBudgetValue(v)) out[k] = v;
  }
  return out;
}

/**
 * The budget for a month: its own entry. A month without one (a month that hasn't started yet)
 * has no budget, unless the budget repeats every month: then the closest earlier month's.
 * Months before the first recorded month have no budget (0). Before per-month budgets exist
 * at all, the single `monthlyBudget` applies to every month.
 */
export function budgetForMonth(settings: Pick<Settings, "monthlyBudget" | "monthlyBudgets" | "budgetRepeat">, monthKey: string): number {
  const map = settings.monthlyBudgets;
  const keys = map ? Object.keys(map) : [];
  if (!map || keys.length === 0) return isBudgetValue(settings.monthlyBudget) ? settings.monthlyBudget : 0;
  const own = map[monthKey];
  if (isBudgetValue(own)) return own;
  if (settings.budgetRepeat !== true) return 0;
  let best: string | null = null;
  for (const k of keys) if (k < monthKey && (best === null || k > best)) best = k;
  return best !== null && isBudgetValue(map[best]) ? map[best] : 0;
}

/** Earliest month (≤ the current one) with spending, a bill payment or a savings entry. */
function earliestActivityMonth(s: Pick<AppState, "expenses" | "bills" | "savings">, current: string): string {
  let first = current;
  const see = (date: unknown) => {
    if (typeof date !== "string") return;
    const k = date.slice(0, 7);
    if (MONTH_KEY.test(k) && k < first) first = k;
  };
  s.expenses.forEach((e) => see(e.date));
  s.bills.forEach((b) => b.history?.forEach((h) => see(h.paidOn)));
  s.savings.forEach((g) => g.history?.forEach((h) => see(h.date)));
  const oldest = shiftMonthKey(current, -MAX_BACKFILL_MONTHS);
  return first < oldest ? oldest : first;
}

/**
 * Makes sure every month up to the current one has its own budget entry, so later edits to
 * one month can't change another. Returns the same settings object when nothing changed.
 */
export function ensureMonthlyBudgets(
  settings: Settings,
  s: Pick<AppState, "expenses" | "bills" | "savings">,
  today: string,
): Settings {
  const current = monthKeyOf(today);
  const existing = cleanMonthlyBudgets(settings.monthlyBudgets);
  const map: Record<string, number> = { ...existing };
  const base = isBudgetValue(settings.monthlyBudget) ? settings.monthlyBudget : 0;

  if (Object.keys(map).length === 0) {
    // First run: months already tracked keep the budget the user had then.
    let k = earliestActivityMonth(s, current);
    for (let i = 0; k <= current && i < MAX_FILL_MONTHS; i++, k = shiftMonthKey(k, 1)) map[k] = base;
  } else {
    // Each month since the latest recorded one (months the app wasn't opened in too) gets its own
    // entry: the latest budget when it repeats every month, otherwise none (0) until one is set.
    let latest: string | null = null;
    for (const k of Object.keys(map)) if (k <= current && (latest === null || k > latest)) latest = k;
    if (latest === null) {
      map[current] = settings.budgetRepeat === true ? base : 0;
    } else {
      const value = settings.budgetRepeat === true ? map[latest] : 0;
      let k = shiftMonthKey(latest, 1);
      for (let i = 0; k <= current && i < MAX_FILL_MONTHS; i++, k = shiftMonthKey(k, 1)) map[k] = value;
    }
  }

  const currentBudget = map[current] ?? base;
  const sameMap =
    settings.monthlyBudgets !== undefined &&
    Object.keys(map).length === Object.keys(settings.monthlyBudgets).length &&
    Object.entries(map).every(([k, v]) => settings.monthlyBudgets![k] === v);
  if (sameMap && settings.monthlyBudget === currentBudget) return settings;
  return { ...settings, monthlyBudgets: map, monthlyBudget: currentBudget };
}

/**
 * Sets one month's budget. Setting the current month also updates `monthlyBudget` (its mirror; a
 * budget that repeats every month carries it into the following months).
 */
export function withMonthBudget(settings: Settings, monthKey: string, value: number, today: string): Settings {
  const map = { ...cleanMonthlyBudgets(settings.monthlyBudgets), [monthKey]: value };
  const isCurrent = monthKey === monthKeyOf(today);
  return { ...settings, monthlyBudgets: map, monthlyBudget: isCurrent ? value : settings.monthlyBudget };
}

/** Whole cents, so ₱0.10 + ₱0.20 compares equal to ₱0.30. */
const cents = (n: number) => Math.round(n * 100);

/** What a month has used of its budget: expenses plus bill payments, as Money › Budget counts it. */
export function monthSpending(s: Pick<AppState, "expenses" | "bills">, monthKey: string, skipExpenseId?: string): number {
  const expenses = s.expenses.filter((e) => e.id !== skipExpenseId && e.date.slice(0, 7) === monthKey).reduce((a, e) => a + e.amount, 0);
  const bills = s.bills.reduce((a, b) => a + (b.history ?? []).filter((h) => h.paidOn.slice(0, 7) === monthKey).reduce((x, h) => x + h.amount, 0), 0);
  return expenses + bills;
}

export type ExpenseBudgetCheck =
  | { ok: true }
  | { ok: false; month: string; budget: number; spent: number; left: number };

/**
 * Whether an expense can be saved without taking its month over that month's budget.
 * - No budget set for the month (0): always allowed.
 * - Spending up to exactly the budget is allowed.
 * - Editing an expense is always allowed when it doesn't add spending to its month (same month,
 *   same or lower amount), so a mistake can be corrected even in a month already over budget.
 * `spent` is the month's spending without this expense; `left` what remains of the budget (never below 0).
 */
export function checkExpenseBudget(
  s: Pick<AppState, "settings" | "expenses" | "bills">,
  next: { id: string; amount: number; date: string },
): ExpenseBudgetCheck {
  const month = next.date.slice(0, 7);
  const budget = budgetForMonth(s.settings, month);
  if (!(budget > 0)) return { ok: true };
  const previous = s.expenses.find((e) => e.id === next.id);
  if (previous && previous.date.slice(0, 7) === month && cents(next.amount) <= cents(previous.amount)) return { ok: true };
  const spent = monthSpending(s, month, next.id);
  if (cents(spent) + cents(next.amount) <= cents(budget)) return { ok: true };
  return { ok: false, month, budget, spent, left: Math.max(0, budget - spent) };
}
