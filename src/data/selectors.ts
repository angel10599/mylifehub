import { addDays, daysUntil, formatDate, formatTime, relativeDay, startOfMonth, todayISO, type ISODate } from "../lib/date";
import { money } from "../lib/format";
import { budgetForMonth } from "./budgets";
import { savedAmount } from "./store";
import type { AppNotification, AppState, Bill, Goal, Reminder, SavingsGoal } from "./types";

export type BillStatus = "paid" | "overdue" | "due-soon" | "upcoming";

export function billStatus(b: Bill, today: ISODate, dueSoonDays: number): BillStatus {
  if (b.paidAt) return "paid";
  const n = daysUntil(b.dueDate, today);
  if (n < 0) return "overdue";
  if (n <= dueSoonDays) return "due-soon";
  return "upcoming";
}

export const BILL_STATUS_LABEL: Record<BillStatus, string> = {
  paid: "Paid",
  overdue: "Overdue",
  "due-soon": "Due soon",
  upcoming: "Upcoming",
};

export function reminderTriggers(r: Reminder): ISODate[] {
  const set = new Set<ISODate>();
  r.offsets.forEach((o) => set.add(addDays(r.date, -o)));
  r.customDates.forEach((d) => set.add(d));
  return [...set].sort();
}

export function nextTrigger(r: Reminder, today: ISODate): ISODate | undefined {
  return reminderTriggers(r).find((d) => d >= today && d <= r.date);
}

export function offsetLabel(o: number) {
  if (o === 0) return "On the day";
  if (o === 1) return "1 day before";
  if (o === 7) return "1 week before";
  if (o === 14) return "2 weeks before";
  return `${o} days before`;
}

export function goalProgress(g: Goal) {
  if (g.status === "done") return 100;
  if (!g.milestones.length) return g.manualProgress;
  return Math.round((g.milestones.filter((m) => m.done).length / g.milestones.length) * 100);
}

export function savingsProgress(g: SavingsGoal) {
  if (g.target <= 0) return 0;
  return Math.min(100, (savedAmount(g) / g.target) * 100);
}

export interface Activity {
  id: string;
  kind: "expense" | "saving" | "withdrawal" | "bill";
  title: string;
  amount: number;
  date: ISODate;
}

export function financeSummary(s: AppState, today = todayISO()) {
  const month = today.slice(0, 7);
  const totalSaved = s.savings.reduce((a, g) => a + savedAmount(g), 0);
  const savedThisMonth = s.savings.reduce(
    (a, g) => a + g.history.filter((e) => e.date.slice(0, 7) === month).reduce((x, e) => x + e.amount, 0),
    0,
  );
  const expensesThisMonth = s.expenses.filter((e) => e.date.slice(0, 7) === month);
  const billPaymentsThisMonth = s.bills.flatMap((b) => b.history.filter((h) => h.paidOn.slice(0, 7) === month).map((h) => ({ ...h, name: b.name })));
  const spentExpenses = expensesThisMonth.reduce((a, e) => a + e.amount, 0);
  const spentBills = billPaymentsThisMonth.reduce((a, h) => a + h.amount, 0);
  const spent = spentExpenses + spentBills;
  const budget = budgetForMonth(s.settings, month);
  const upcomingBills = s.bills.filter((b) => !b.paidAt && daysUntil(b.dueDate, today) <= 30);
  const upcomingTotal = upcomingBills.reduce((a, b) => a + b.amount, 0);
  const byCategory: Record<string, number> = {};
  expensesThisMonth.forEach((e) => (byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amount));
  if (spentBills) byCategory.bills = spentBills;

  const activity: Activity[] = [
    ...s.expenses.map((e) => ({ id: e.id, kind: "expense" as const, title: e.title, amount: -e.amount, date: e.date })),
    ...s.bills.flatMap((b) => b.history.map((h) => ({ id: h.id, kind: "bill" as const, title: b.name, amount: -h.amount, date: h.paidOn }))),
    ...s.savings.flatMap((g) =>
      g.history.map((e) => ({
        id: e.id,
        kind: e.amount >= 0 ? ("saving" as const) : ("withdrawal" as const),
        title: e.amount >= 0 ? `Saved for ${g.name}` : `Took from ${g.name}`,
        amount: e.amount,
        date: e.date,
      })),
    ),
  ]
    .filter((a) => a.date <= today)
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  // Monthly savings for the last 6 months (for the sparkline)
  const months: { key: string; total: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const total = s.savings.reduce((a, g) => a + g.history.filter((e) => e.date.slice(0, 7) === key && e.amount > 0).reduce((x, e) => x + e.amount, 0), 0);
    months.push({ key, total });
  }

  return {
    totalSaved,
    savedThisMonth,
    spent,
    spentExpenses,
    spentBills,
    budget,
    remaining: budget - spent,
    upcomingBills,
    upcomingTotal,
    byCategory,
    activity,
    months,
    monthStart: startOfMonth(today),
  };
}

export interface SpendingTrendPoint {
  label: string;
  rangeLabel: string;
  amount: number;
}

/**
 * Returns chronological spending buckets across a given YYYY-MM month
 * using real logged expenses and paid bill transactions.
 */
export function spendingSeriesForMonth(s: AppState, monthKey: string): SpendingTrendPoint[] {
  const [yStr, mStr] = monthKey.split("-");
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const daysInMonth = new Date(y, m, 0).getDate();
  const shortMonth = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short" });

  const daily = new Float64Array(daysInMonth + 1);
  s.expenses.forEach((e) => {
    if (e.date.slice(0, 7) !== monthKey) return;
    const day = Number(e.date.slice(8, 10));
    if (day >= 1 && day <= daysInMonth) daily[day] += e.amount;
  });
  s.bills.forEach((b) =>
    b.history.forEach((h) => {
      if (h.paidOn.slice(0, 7) !== monthKey) return;
      const day = Number(h.paidOn.slice(8, 10));
      if (day >= 1 && day <= daysInMonth) daily[day] += h.amount;
    }),
  );

  const bounds: [number, number][] = [
    [1, 4],
    [5, 8],
    [9, 12],
    [13, 16],
    [17, 20],
    [21, 24],
    [25, daysInMonth],
  ];

  return bounds.map(([start, end], i) => {
    let amount = 0;
    for (let d = start; d <= end; d++) amount += daily[d];
    const axisLabel =
      i === 0
        ? `${shortMonth} 1`
        : i === bounds.length - 1
          ? `${shortMonth} ${daysInMonth}`
          : i % 2 === 1
            ? ""
            : `${shortMonth} ${start}`;
    return {
      label: axisLabel,
      rangeLabel: start === end ? `${shortMonth} ${start}` : `${shortMonth} ${start}–${end}`,
      amount,
    };
  });
}

export type UpcomingKind = "bill" | "event" | "reminder" | "task" | "wish" | "savings";
export interface UpcomingItem {
  id: string;
  refId: string;
  kind: UpcomingKind;
  title: string;
  date: ISODate;
  time?: string;
  detail?: string;
  link: string;
  category: string;
  urgent?: boolean;
}

export function upcomingItems(s: AppState, today = todayISO(), days = 30): UpcomingItem[] {
  const end = addDays(today, days);
  const inRange = (d?: ISODate) => !!d && d >= today && d <= end;
  const items: UpcomingItem[] = [];
  s.bills.forEach((b) => {
    if (b.paidAt) return;
    const overdue = b.dueDate < today;
    if (overdue || inRange(b.dueDate))
      items.push({ id: "b" + b.id, refId: b.id, kind: "bill", title: b.name, date: b.dueDate, detail: money(b.amount), link: "/money?tab=bills", category: b.category, urgent: overdue || daysUntil(b.dueDate, today) <= s.settings.dueSoonDays });
  });
  s.events.forEach((e) => {
    if (inRange(e.date))
      items.push({ id: "e" + e.id, refId: e.id, kind: "event", title: e.title, date: e.date, time: e.allDay ? undefined : e.startTime, detail: e.location, link: `/tasks?type=events&focus=${e.id}`, category: e.category });
  });
  s.reminders.forEach((r) => {
    if (!r.done && inRange(r.date))
      items.push({ id: "r" + r.id, refId: r.id, kind: "reminder", title: r.title, date: r.date, time: r.time, link: "/tasks?type=tasks&tab=upcoming", category: r.category });
  });
  s.tasks.forEach((t) => {
    if (!t.completed && t.dueDate && t.dueDate > today && t.priority === "high" && inRange(t.dueDate))
      items.push({ id: "t" + t.id, refId: t.id, kind: "task", title: t.title, date: t.dueDate, detail: "Deadline", link: "/tasks", category: t.category });
  });
  s.wishlist.forEach((w) => {
    if (!w.purchased && inRange(w.plannedDate))
      items.push({ id: "w" + w.id, refId: w.id, kind: "wish", title: `Buy ${w.name.charAt(0).toLowerCase()}${w.name.slice(1)}`, date: w.plannedDate!, detail: money(w.price), link: "/plans?tab=wishlist", category: w.category });
  });
  s.savings.forEach((g) => {
    if (!g.achieved && inRange(g.targetDate))
      items.push({ id: "s" + g.id, refId: g.id, kind: "savings", title: `${g.name} target date`, date: g.targetDate!, detail: `${money(g.target - savedAmount(g))} to go`, link: "/plans?tab=savings", category: "savings" });
  });
  return items.sort((a, b) => (a.date === b.date ? (a.time ?? "99").localeCompare(b.time ?? "99") : a.date < b.date ? -1 : 1));
}

/**
 * A saved notification or alarm-history link, as it should open today. Before the Events tab, event notifications and
 * alarms linked to "/tasks?tab=upcoming" (older ones to "/calendar", which loading turns into that address). A saved
 * event entry now opens its own event when its id is known, otherwise the Events tab; an old reminder entry (reminders
 * are tasks now) opens upcoming tasks. Read-time only: nothing saved is changed. Other links are returned as they are.
 */
export function currentLink(kind: string, link: string, refId?: string): string {
  if (link !== "/tasks?tab=upcoming" && !/^\/calendar/.test(link)) return link;
  if (kind === "event") return refId ? `/tasks?type=events&event=${refId}` : "/tasks?type=events";
  if (kind === "reminder" || kind === "task") return "/tasks?type=tasks&tab=upcoming";
  return link;
}

/** In-app notifications derived from the user's data. Nothing is sent outside the app. */
export function deriveNotifications(s: AppState, today = todayISO()): AppNotification[] {
  const out: AppNotification[] = [];
  const at = (d: ISODate, time = "08:00") => `${d}T${time}:00`;

  s.reminders.forEach((r) => {
    if (r.done || r.date < addDays(today, -1)) return;
    const reached = reminderTriggers(r).filter((d) => d <= today);
    if (!reached.length) return;
    const trig = reached[reached.length - 1];
    const n = daysUntil(r.date, today);
    out.push({
      id: `rem:${r.id}:${trig}`,
      kind: "reminder",
      title: r.title,
      body: n === 0 ? `Today${r.time ? ` at ${formatTime(r.time)}` : ""}` : n < 0 ? "This was yesterday" : `${relativeDay(r.date, today)} — ${formatDate(r.date, { weekday: "short", month: "short", day: "numeric" })}`,
      at: at(trig),
      link: "/tasks?type=tasks&tab=upcoming",
      urgent: n <= 1,
    });
  });

  s.bills.forEach((b) => {
    if (b.paidAt) return;
    const n = daysUntil(b.dueDate, today);
    const window = Math.max(s.settings.dueSoonDays, ...b.offsets, 0);
    if (n < 0) {
      out.push({ id: `bill:${b.id}:${b.dueDate}:o`, kind: "bill", title: `${b.name} is overdue`, body: `${money(b.amount)} was due ${formatDate(b.dueDate)}.`, at: at(b.dueDate, "09:00"), link: "/money?tab=bills", urgent: true });
    } else if (n <= window) {
      out.push({ id: `bill:${b.id}:${b.dueDate}:s`, kind: "bill", title: `${b.name} is due ${n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`}`, body: `${money(b.amount)} · ${formatDate(b.dueDate, { weekday: "short", month: "short", day: "numeric" })}`, at: at(addDays(b.dueDate, -window)), link: "/money?tab=bills", urgent: n <= 1 });
    }
  });

  const dueToday = s.tasks.filter((t) => !t.completed && t.dueDate === today);
  if (dueToday.length)
    out.push({
      id: `tasks-today:${today}`,
      kind: "task",
      title: dueToday.length === 1 ? "1 task is due today" : `${dueToday.length} tasks are due today`,
      body: dueToday.slice(0, 3).map((t) => t.title).join(", ") + (dueToday.length > 3 ? "…" : ""),
      at: at(today, "07:00"),
      link: "/tasks",
    });
  s.tasks
    .filter((t) => !t.completed && t.dueDate && t.dueDate < today)
    .forEach((t) =>
      out.push({ id: `task-over:${t.id}:${t.dueDate}`, kind: "task", title: `${t.title} is past due`, body: `It was due ${relativeDay(t.dueDate!, today).toLowerCase()}.`, at: at(t.dueDate!, "18:00"), link: "/tasks", urgent: true }),
    );

  s.events.forEach((e) => {
    const n = daysUntil(e.date, today);
    if (n === 0 || n === 1)
      out.push({
        id: `event:${e.id}:${e.date}`,
        kind: "event",
        title: `${n === 0 ? "Today" : "Tomorrow"}: ${e.title}`,
        body: e.allDay ? "All day" + (e.location ? ` · ${e.location}` : "") : `${formatTime(e.startTime)}${e.location ? ` · ${e.location}` : ""}`,
        at: at(n === 0 ? today : addDays(today, 0), "06:30"),
        // Opens this event itself (not just a list filtered to it)
        link: `/tasks?type=events&event=${e.id}`,
      });
  });

  s.wishlist.forEach((w) => {
    if (w.purchased || !w.plannedDate) return;
    const n = daysUntil(w.plannedDate, today);
    if (n >= 0 && n <= 3)
      out.push({ id: `wish:${w.id}:${w.plannedDate}`, kind: "wishlist", title: `Planned purchase: ${w.name}`, body: `${n === 0 ? "Today" : relativeDay(w.plannedDate, today)} · ${money(w.price)}`, at: at(addDays(w.plannedDate, -3)), link: "/plans?tab=wishlist" });
  });

  s.savings.forEach((g) => {
    if (g.achieved || !g.targetDate) return;
    const n = daysUntil(g.targetDate, today);
    if (n >= 0 && n <= 14)
      out.push({ id: `save-date:${g.id}:${g.targetDate}`, kind: "savings", title: `${g.name} target is ${relativeDay(g.targetDate, today).toLowerCase()}`, body: `${money(Math.max(0, g.target - savedAmount(g)))} left to reach it.`, at: at(addDays(g.targetDate, -14)), link: "/plans?tab=savings" });
  });

  const monthBudget = budgetForMonth(s.settings, today.slice(0, 7));
  if (s.settings.budgetAlerts !== false && monthBudget > 0) {
    const f = financeSummary(s, today);
    const ratio = f.spent / monthBudget;
    const monthKey = today.slice(0, 7);
    if (ratio > 1) {
      out.push({
        id: `budget-limit:${monthKey}:100`,
        kind: "bill",
        title: "Monthly budget exceeded",
        body: `You've spent ${money(f.spent, { decimals: false })} against your ${money(monthBudget, { decimals: false })} target.`,
        at: at(today, "08:30"),
        link: "/money?tab=spending",
        urgent: true,
      });
    } else if (ratio >= 0.8) {
      out.push({
        id: `budget-limit:${monthKey}:80`,
        kind: "bill",
        title: `Approaching monthly budget (${Math.round(ratio * 100)}%)`,
        body: `${money(Math.max(0, f.remaining), { decimals: false })} left for the rest of the month.`,
        at: at(today, "08:30"),
        link: "/money?tab=spending",
      });
    }
  }

  const historyNotifs: AppNotification[] = (s.alarmHistory ?? []).map((h) => ({
    id: `ah:${h.id}`,
    kind: h.kind,
    title: h.title,
    body: h.message,
    at: h.at,
    link: currentLink(h.kind, h.link, h.refId),
    urgent: h.status === "active" || h.status === "missed",
    statusTag: h.status,
    occKey: h.occKey,
  }));

  const prefs = s.settings.notifPrefs;
  const stored = s.storedNotifs.map((n) => ({ ...n, link: currentLink(n.kind, n.link, /^event:([^:]+):/.exec(n.id)?.[1]) }));
  return [...historyNotifs, ...out, ...stored]
    .filter((n) => {
      if (s.notifCleared[n.id]) return false;
      if (n.id.startsWith("budget-limit:")) return s.settings.budgetAlerts !== false;
      return prefs?.[n.kind] !== false;
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}
