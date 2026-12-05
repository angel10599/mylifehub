/**
 * Date helpers. All calendar dates are stored as local "YYYY-MM-DD" strings
 * so they never drift across time zones. Times are "HH:MM" strings.
 */

export type ISODate = string;

const pad = (n: number) => String(n).padStart(2, "0");

export function toISO(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromISO(iso: ISODate): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function todayISO(): ISODate {
  return toISO(new Date());
}

export function addDays(iso: ISODate, days: number): ISODate {
  const d = fromISO(iso);
  d.setDate(d.getDate() + days);
  return toISO(d);
}

export function addMonths(iso: ISODate, months: number): ISODate {
  const d = fromISO(iso);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISO(d);
}

export function addYears(iso: ISODate, years: number): ISODate {
  return addMonths(iso, years * 12);
}

/** Whole days from `a` to `b` (b - a). */
export function diffDays(a: ISODate, b: ISODate): number {
  const ms = fromISO(b).getTime() - fromISO(a).getTime();
  return Math.round(ms / 86_400_000);
}

export function daysUntil(iso: ISODate, from: ISODate = todayISO()): number {
  return diffDays(from, iso);
}

export function isSameMonth(a: ISODate, b: ISODate): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

export function startOfMonth(iso: ISODate): ISODate {
  return iso.slice(0, 8) + "01";
}

export function endOfMonth(iso: ISODate): ISODate {
  const d = fromISO(iso);
  return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** Week starts on Sunday by default; pass 1 for Monday. */
export function startOfWeek(iso: ISODate, weekStart = 0): ISODate {
  const d = fromISO(iso);
  const diff = (d.getDay() - weekStart + 7) % 7;
  d.setDate(d.getDate() - diff);
  return toISO(d);
}

export function monthMatrix(iso: ISODate, weekStart = 0): ISODate[][] {
  const first = startOfWeek(startOfMonth(iso), weekStart);
  const weeks: ISODate[][] = [];
  let cur = first;
  for (let w = 0; w < 6; w++) {
    const week: ISODate[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(cur);
      cur = addDays(cur, 1);
    }
    weeks.push(week);
  }
  // Drop a trailing week that belongs fully to the next month
  const month = iso.slice(0, 7);
  if (weeks[5].every((d) => d.slice(0, 7) !== month)) weeks.pop();
  return weeks;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(opts: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(opts);
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(undefined, opts);
    fmtCache.set(key, f);
  }
  return f;
}

export function formatDate(iso: ISODate, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) {
  return fmt(opts).format(fromISO(iso));
}

export function formatLong(iso: ISODate) {
  return formatDate(iso, { weekday: "long", month: "long", day: "numeric" });
}

export function formatFull(iso: ISODate) {
  return formatDate(iso, { month: "short", day: "numeric", year: "numeric" });
}

export function weekdayShort(iso: ISODate) {
  return formatDate(iso, { weekday: "short" });
}

export function monthLabel(iso: ISODate) {
  return formatDate(iso, { month: "long", year: "numeric" });
}

/** Clock times are always shown in 12-hour form with AM/PM, whatever the device's locale. */
export const TIME_FORMAT: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", hour12: true };

/** "13:05" → "1:05 PM". Times are stored as 24-hour "HH:MM"; only the display changes. */
export function formatTime(t?: string) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return fmt(TIME_FORMAT).format(d);
}

/** A moment's clock time in 12-hour form ("7:30 AM"). */
export function formatClock(d: Date | number) {
  return fmt(TIME_FORMAT).format(d);
}

/** Friendly relative label: Today, Tomorrow, In 3 days, 2 days ago… */
export function relativeDay(iso: ISODate, from: ISODate = todayISO()): string {
  const n = diffDays(from, iso);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n > 1 && n < 7) return `In ${n} days`;
  if (n >= 7 && n < 14) return "Next week";
  if (n < -1 && n > -7) return `${-n} days ago`;
  if (n >= 14 && n < 60) return `In ${Math.round(n / 7)} weeks`;
  if (n >= 60) return `In ${Math.round(n / 30)} months`;
  return formatFull(iso);
}

export function timeOfDay(d = new Date()): "morning" | "afternoon" | "evening" | "night" {
  const h = d.getHours();
  if (h >= 6 && h < 12) return "morning";
  if (h >= 12 && h < 18) return "afternoon";
  if (h >= 18 && h < 21) return "evening";
  return "night";
}

/** Sun hours: 6:00 AM to 5:59 PM; Moon hours: 6:00 PM to 5:59 AM. */
export function isDaytimeHour(d = new Date()): boolean {
  const h = d.getHours();
  return h >= 6 && h < 18;
}

/**
 * Chronological deadline comparator:
 * overdue dates < today < nearest upcoming dates < later dates < no deadline ("9999-12-31"),
 * breaking same-day ties by local "HH:MM" time when present.
 */
export function compareDeadlines(
  a?: { date?: string; time?: string },
  b?: { date?: string; time?: string },
): number {
  const da = a?.date || "9999-12-31";
  const db = b?.date || "9999-12-31";
  if (da !== db) return da < db ? -1 : 1;
  const ta = a?.time || "99:99";
  const tb = b?.time || "99:99";
  return ta === tb ? 0 : ta < tb ? -1 : 1;
}

export function dayOfYear(d = new Date()) {
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.floor((d.getTime() - start.getTime()) / 86_400_000);
}

export function isValidISO(v: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(fromISO(v).getTime());
}
