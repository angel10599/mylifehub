import { addDays, diffDays, fromISO, toISO, type ISODate } from "../lib/date";
import type { Recurrence, RepeatRule, Task } from "./types";

/**
 * Task lifecycle rules: when a recurring task repeats, how long a completed task stays in
 * Completed History, and what counts toward today's progress. Pure functions so the store,
 * the screens and the tests all share one definition.
 */

/** Completed tasks are kept in Completed History for this many days after completion. */
export const COMPLETED_TASK_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;
const RETENTION_MS = COMPLETED_TASK_RETENTION_DAYS * DAY_MS;

const pad = (n: number) => String(n).padStart(2, "0");

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/** Calendar day the task was completed on, in local time. */
export function completedOnDay(t: Pick<Task, "completedAt">): ISODate | undefined {
  if (!t.completedAt) return undefined;
  const ms = Date.parse(t.completedAt);
  return Number.isFinite(ms) ? toISO(new Date(ms)) : undefined;
}

/**
 * When the 30-day retention of a completed task started: its completion time, or, for
 * completed tasks saved without one, the time this version first saw them (`retainFrom`).
 */
export function retentionStartMs(t: Pick<Task, "completedAt" | "retainFrom">): number | null {
  const done = Date.parse(t.completedAt ?? "");
  if (Number.isFinite(done)) return done;
  const seen = Date.parse(t.retainFrom ?? "");
  return Number.isFinite(seen) ? seen : null;
}

/** Whole days left before a completed task is removed (at least 0). */
export function retentionDaysLeft(t: Pick<Task, "completedAt" | "retainFrom">, nowMs = Date.now()): number {
  const start = retentionStartMs(t) ?? nowMs;
  return Math.max(0, Math.ceil((start + RETENTION_MS - nowMs) / DAY_MS));
}

/**
 * Removes completed tasks whose 30 days have passed, and starts the 30 days now for
 * completed tasks that have no recorded completion time. Returns the same array when
 * nothing changed, so callers can skip a store update.
 */
export function applyTaskRetention(tasks: Task[], nowMs = Date.now()): Task[] {
  let changed = false;
  const nowIso = new Date(nowMs).toISOString();
  const out: Task[] = [];
  for (const t of tasks) {
    if (!t.completed) {
      out.push(t);
      continue;
    }
    let task = t;
    let start = retentionStartMs(t);
    if (start === null) {
      task = { ...t, retainFrom: nowIso };
      start = nowMs;
      changed = true;
    }
    if (nowMs - start >= RETENTION_MS) {
      changed = true;
      continue;
    }
    out.push(task);
  }
  return changed ? out : tasks;
}

/**
 * Day of the month a monthly or yearly task repeats on. A task first due on the 31st keeps
 * the 31st through shorter months (Jan 31 → Feb 28 → Mar 31). The stored anchor is used only
 * while the due date still matches it, so moving a task to another day re-anchors it there.
 */
export function taskAnchorDay(t: Pick<Task, "dueDate" | "anchorDay">): number | undefined {
  if (!t.dueDate) return undefined;
  const [y, m, d] = t.dueDate.split("-").map(Number);
  if (!y || !m || !d) return undefined;
  const a = t.anchorDay;
  if (typeof a === "number" && Number.isInteger(a) && a >= 1 && a <= 31 && Math.min(a, daysInMonth(y, m - 1)) === d) {
    return a;
  }
  return d;
}

/** `months` calendar months after `date`, on `anchorDay` (or the month's last day if shorter). */
function shiftMonthsAnchored(date: ISODate, months: number, anchorDay: number): ISODate {
  const [y, m] = date.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const ny = Math.floor(index / 12);
  const nm = index - ny * 12;
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(anchorDay, daysInMonth(ny, nm)))}`;
}

/** 0 = Sunday … 6 = Saturday. */
const weekdayOf = (d: ISODate) => fromISO(d).getDay();
/** The Sunday that starts the week of `d`. */
const weekStartOf = (d: ISODate) => addDays(d, -weekdayOf(d));
const isWeekday = (d: ISODate) => {
  const w = weekdayOf(d);
  return w >= 1 && w <= 5;
};

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const MAX_REPEAT_EVERY = 99;

/** A custom rule with safe values: whole `every` from 1 to 99, known weekdays (sorted, no repeats), a valid end date. */
export function normalizeRepeatRule(rule: Partial<RepeatRule> | undefined): RepeatRule {
  const every = Math.min(MAX_REPEAT_EVERY, Math.max(1, Math.round(Number(rule?.every) || 1)));
  const unit = rule?.unit === "week" ? "week" : "day";
  const out: RepeatRule = { every, unit };
  if (unit === "week") {
    const days = [...new Set((rule?.days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
    if (days.length) out.days = days;
  }
  if (rule?.until && /^\d{4}-\d{2}-\d{2}$/.test(rule.until)) out.until = rule.until;
  return out;
}

/**
 * The first date on or after `date` that fits the pattern: the next weekday for "weekdays", the
 * next chosen weekday for a weekly custom rule, otherwise `date` itself. A new or edited task
 * starts there, and the rule's weeks are counted from it.
 */
export function firstOccurrenceFrom(date: ISODate, rec: Recurrence, rule?: RepeatRule): ISODate {
  if (rec === "weekdays") {
    let d = date;
    while (!isWeekday(d)) d = addDays(d, 1);
    return d;
  }
  if (rec === "custom") {
    const r = normalizeRepeatRule(rule);
    if (r.unit === "week" && r.days?.length) {
      let d = date;
      for (let i = 0; i < 7 && !r.days.includes(weekdayOf(d)); i++) d = addDays(d, 1);
      return d;
    }
  }
  return date;
}

/**
 * The next due date of a recurring task: the first date in its pattern that comes after both
 * its current due date and today. Occurrences missed while the task was overdue are skipped,
 * never created, so the next copy is never already in the past. Undefined when a custom repeat
 * has reached its end date (the series is finished).
 */
export function nextTaskDueDate(due: ISODate, rec: Recurrence, today: ISODate, anchorDay?: number, rule?: RepeatRule): ISODate | undefined {
  if (rec === "none") return due;
  const floor = due > today ? due : today;
  if (rec === "daily") return addDays(floor, 1);
  if (rec === "weekly") {
    const weeks = Math.floor(diffDays(due, floor) / 7) + 1;
    return addDays(due, weeks * 7);
  }
  if (rec === "weekdays") {
    let d = addDays(floor, 1);
    while (!isWeekday(d)) d = addDays(d, 1);
    return d;
  }
  if (rec === "custom") {
    const r = normalizeRepeatRule(rule);
    let next: ISODate | undefined;
    if (r.unit === "day") {
      const steps = Math.floor(diffDays(due, floor) / r.every) + 1;
      next = addDays(due, steps * r.every);
    } else {
      // Weeks are counted from the week of the current due date, so the rhythm stays the same.
      const days = r.days?.length ? r.days : [weekdayOf(due)];
      const startWeek = weekStartOf(due);
      for (let d = addDays(floor, 1), i = 0; i <= 7 * (r.every + 1); d = addDays(d, 1), i++) {
        const weeksApart = Math.round(diffDays(startWeek, weekStartOf(d)) / 7);
        if (weeksApart % r.every === 0 && days.includes(weekdayOf(d))) {
          next = d;
          break;
        }
      }
    }
    return next && r.until && next > r.until ? undefined : next;
  }
  const step = rec === "monthly" ? 1 : 12;
  const anchor = anchorDay ?? Number(due.slice(8, 10));
  // Jump close to `floor` first, then walk forward (at most a couple of steps).
  const [fy, fm] = floor.split("-").map(Number);
  const [dy, dm] = due.split("-").map(Number);
  const monthsApart = (fy - dy) * 12 + (fm - dm);
  let k = Math.max(1, Math.floor(monthsApart / step));
  let next = shiftMonthsAnchored(due, k * step, anchor);
  while (next <= floor) {
    k += 1;
    next = shiftMonthsAnchored(due, k * step, anchor);
  }
  // Walk back if the jump overshot by a whole step (keeps the earliest valid date).
  while (k > 1) {
    const prev = shiftMonthsAnchored(due, (k - 1) * step, anchor);
    if (prev > floor) {
      k -= 1;
      next = prev;
    } else break;
  }
  return next;
}

/**
 * The copy a recurring task gets when it is completed (before ids and timestamps are set).
 * `dueDate` is undefined when the series has ended: then no copy is made.
 */
export function nextOccurrenceTemplate(task: Task, today: ISODate): Pick<Task, "dueDate" | "anchorDay"> {
  const anchor = taskAnchorDay(task);
  const keepsAnchor = task.recurring === "monthly" || task.recurring === "yearly";
  return {
    dueDate: task.dueDate ? nextTaskDueDate(task.dueDate, task.recurring, today, anchor, task.repeatRule) : undefined,
    anchorDay: keepsAnchor ? anchor : undefined,
  };
}

const REPEAT_TEXT: Record<Exclude<Recurrence, "custom">, string> = {
  none: "",
  daily: "Every day",
  weekly: "Every week",
  weekdays: "Weekdays",
  monthly: "Every month",
  yearly: "Every year",
};

/** How a task repeats, in words: "Every 2 weeks on Mon, Wed until Dec 31". Empty when it doesn't. */
export function describeRepeat(task: Pick<Task, "recurring" | "repeatRule">, formatEnd?: (d: ISODate) => string): string {
  if (task.recurring !== "custom") return REPEAT_TEXT[task.recurring] ?? "";
  const r = normalizeRepeatRule(task.repeatRule);
  let text: string;
  if (r.unit === "day") text = r.every === 1 ? "Every day" : `Every ${r.every} days`;
  else {
    text = r.every === 1 ? "Every week" : `Every ${r.every} weeks`;
    if (r.days?.length) text += ` on ${r.days.length === 5 && r.days.every((d) => d >= 1 && d <= 5) ? "weekdays" : r.days.map((d) => WEEKDAY_SHORT[d]).join(", ")}`;
  }
  if (r.until) text += ` until ${formatEnd ? formatEnd(r.until) : r.until}`;
  return text;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Whether `next` is still exactly the copy that completing `task` created: not completed, and
 * not edited since (same fields and the due date it was given). Reopening `task` removes such a
 * copy; a copy the user changed or finished is kept.
 */
export function isUntouchedNextOccurrence(task: Task, next: Task): boolean {
  if (next.completed || !task.completedAt || next.createdAt !== task.completedAt) return false;
  const completedDay = completedOnDay(task);
  if (!completedDay) return false;
  const expected = nextOccurrenceTemplate(task, completedDay);
  return (
    next.dueDate === expected.dueDate &&
    next.title === task.title &&
    (next.description ?? "") === (task.description ?? "") &&
    next.priority === task.priority &&
    (next.dueTime ?? "") === (task.dueTime ?? "") &&
    next.category === task.category &&
    next.recurring === task.recurring &&
    sameJson(next.repeatRule, task.repeatRule) &&
    sameJson(next.reminder, task.reminder)
  );
}

/**
 * Today's progress: open tasks due today or earlier, plus tasks completed today (or due
 * today and already completed). Completed tasks are counted, not listed.
 */
export function todayTaskProgress(tasks: Task[], today: ISODate) {
  const open = tasks.filter((t) => !t.completed && !!t.dueDate && t.dueDate <= today);
  const done = tasks.filter(
    (t) => t.completed && !!t.dueDate && t.dueDate <= today && (t.dueDate === today || completedOnDay(t) === today),
  ).length;
  return { open, done, total: open.length + done };
}
