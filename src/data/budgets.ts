import type { AppState, Settings } from "./types";

/**
 * Per-month budgets. Each calendar month ("YYYY-MM") keeps its own budget in
 * `settings.monthlyBudgets`; `settings.monthlyBudget` mirrors the current month's value.
 *
 * - A new month starts with the previous month's budget (carried forward), and stays editable.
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
 * The budget for a month: its own entry, else the closest earlier month's (carried forward).
 * Months before the first recorded month have no budget (0). Before per-month budgets exist
 * at all, the single `monthlyBudget` applies to every month.
 */
export function budgetForMonth(settings: Pick<Settings, "monthlyBudget" | "monthlyBudgets">, monthKey: string): number {
  const map = settings.monthlyBudgets;
  const keys = map ? Object.keys(map) : [];
  if (!map || keys.length === 0) return isBudgetValue(settings.monthlyBudget) ? settings.monthlyBudget : 0;
  const own = map[monthKey];
  if (isBudgetValue(own)) return own;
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
    // Carry the latest budget forward through any months the app wasn't opened in.
    let latest: string | null = null;
    for (const k of Object.keys(map)) if (k <= current && (latest === null || k > latest)) latest = k;
    if (latest === null) {
      map[current] = base;
    } else {
      const value = map[latest];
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
 * Sets one month's budget. Setting the current month also updates `monthlyBudget`, which the
 * following months carry forward.
 */
export function withMonthBudget(settings: Settings, monthKey: string, value: number, today: string): Settings {
  const map = { ...cleanMonthlyBudgets(settings.monthlyBudgets), [monthKey]: value };
  const isCurrent = monthKey === monthKeyOf(today);
  return { ...settings, monthlyBudgets: map, monthlyBudget: isCurrent ? value : settings.monthlyBudget };
}
