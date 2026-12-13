import { addDays, type ISODate } from "../lib/date";
import type { Bill } from "./types";

/*
 * When repeating bills fall due.
 *
 * A bill stores only its current due date. Moving it on a cycle at a time from that date used to
 * shorten it for good at the end of short months: due on the 31st, it became Feb 28, then Mar 28,
 * Apr 28 and so on, and a yearly bill on Feb 29 stayed on Feb 28 even in leap years.
 *
 * Nothing new is stored to fix that. Every payment already records the due date it paid
 * (`forDue`), so the bill's own day of the month is found again from those dates: they are followed
 * oldest to newest, and as long as each one is where the bill would have moved on to (the old,
 * shortening way, or on its day), the first one's day is still the bill's day. A date anywhere else
 * means the due date was changed on purpose, and that date's day is the bill's day from then on.
 * With nothing reliable to go on, the current due date's own day is kept.
 *
 * Known limitation, kept on purpose: a due date changed by hand to exactly where the old,
 * shortening rollover would also have put it looks the same as a shortened one, so it is read as
 * shortened and the bill goes back to its earlier day. That only happens right after a paid cycle
 * that fell on a short month's last day. A bill due on the 31st, paid for Jan 31 and Feb 28, then
 * changed to Mar 28, next falls due Apr 30 (and again on the 31st if changed to the 28th each
 * month); changed to the 30th right after paying Apr 30, it is back on the 31st in July. The same
 * change made after a cycle paid on the bill's full day is kept. Nothing stored tells the two apart:
 * a bill has no edit history, payments record only paidOn, amount and forDue, and the cloud copy's
 * syncedAt changes with every save (the old rollover saved the bill too). Telling them apart would
 * need a new stored field, so the limitation stays. Covered by [T] in tests/logic.test.mjs.
 */

/** Months in one cycle, for the frequencies that move by calendar months. */
const CYCLE_MONTHS: Partial<Record<Bill["frequency"], number>> = { monthly: 1, quarterly: 3, yearly: 12 };
/** Longest gap between two recorded due dates that is followed (200 years). */
const MAX_MONTHS = 2400;

const pad = (n: number) => String(n).padStart(2, "0");
const daysIn = (y: number, m0: number) => new Date(y, m0 + 1, 0).getDate();

/** Year, month (0-11) and day of a valid "YYYY-MM-DD" date, or null. */
function parts(iso: unknown): { y: number; m: number; d: number } | null {
  if (typeof iso !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  if (m < 0 || m > 11 || d < 1 || d > daysIn(y, m)) return null;
  return { y, m, d };
}

/** `months` calendar months after `date`, on `day` (or the month's last day when it is shorter). */
function shiftMonths(date: ISODate, months: number, day: number): ISODate {
  const p = parts(date)!;
  const index = p.y * 12 + p.m + months;
  const y = Math.floor(index / 12);
  const m = index - y * 12;
  return `${y}-${pad(m + 1)}-${pad(Math.min(day, daysIn(y, m)))}`;
}

/** Whether a bill due on `from` (day of the month `day`) moves on to `to` after whole cycles, on its day or the old shortening way. */
function movesOnTo(from: ISODate, to: ISODate, cycle: number, day: number): boolean {
  const a = parts(from)!;
  const b = parts(to)!;
  const months = b.y * 12 + b.m - (a.y * 12 + a.m);
  if (months <= 0 || months % cycle !== 0 || months > MAX_MONTHS) return false;
  if (shiftMonths(from, months, day) === to) return true;
  // The old way: one cycle at a time from the date itself, so each short month could shorten it.
  let d = from;
  for (let i = 0; i < months / cycle; i++) d = shiftMonths(d, cycle, parts(d)!.d);
  return d === to;
}

/**
 * The bill's own day of the month (1-31) for monthly, quarterly and yearly bills, found again from
 * the due dates its payments recorded; the current due date's day when they don't show one. Not
 * defined for weekly and one-off bills (they don't move by months) or an unreadable due date.
 */
export function billDay(bill: Pick<Bill, "dueDate" | "frequency" | "history">): number | undefined {
  const cycle = CYCLE_MONTHS[bill.frequency];
  const current = parts(bill.dueDate);
  if (!cycle || !current) return undefined;
  const recorded = Array.isArray(bill.history) ? bill.history.map((h) => h?.forDue) : [];
  // Each due date once, oldest first, and only those before the current one (a payment for the
  // current cycle, or one recorded under a later date, says nothing about how the bill got here).
  const dates = [...new Set(recorded.filter((d): d is ISODate => !!parts(d) && d < bill.dueDate))].sort();
  dates.push(bill.dueDate);
  let day = parts(dates[0])!.d;
  for (let i = 1; i < dates.length; i++) {
    if (!movesOnTo(dates[i - 1], dates[i], cycle, day)) day = parts(dates[i])!.d;
  }
  // The current date is always on the bill's day or a shorter month's last day, never later.
  return Math.max(day, current.d);
}

/** The bill's due date after the current one (one cycle on, on the bill's day). */
export function nextBillDue(bill: Pick<Bill, "dueDate" | "frequency" | "history">): ISODate {
  const cycle = CYCLE_MONTHS[bill.frequency];
  const day = billDay(bill);
  if (bill.frequency === "weekly") return addDays(bill.dueDate, 7);
  if (!cycle || day === undefined) return bill.dueDate;
  return shiftMonths(bill.dueDate, cycle, day);
}

/**
 * The first due date on or after `today`, moving whole cycles on from the current one. Each date is
 * counted from the current due date on the bill's day, so skipped cycles never shorten it.
 */
export function rolledBillDue(bill: Pick<Bill, "dueDate" | "frequency" | "history">, today: ISODate): ISODate {
  if (bill.dueDate >= today) return bill.dueDate;
  if (bill.frequency === "weekly") {
    let due = bill.dueDate;
    while (due < today) due = addDays(due, 7);
    return due;
  }
  const cycle = CYCLE_MONTHS[bill.frequency];
  const day = billDay(bill);
  if (!cycle || day === undefined) return bill.dueDate;
  let cycles = 1;
  let due = shiftMonths(bill.dueDate, cycle, day);
  while (due < today && cycles * cycle < MAX_MONTHS) {
    cycles += 1;
    due = shiftMonths(bill.dueDate, cycle * cycles, day);
  }
  return due;
}
