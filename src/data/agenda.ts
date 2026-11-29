import { PiggyBank, type LucideIcon } from "lucide-react";
import { addDays, compareDeadlines, todayISO, type ISODate } from "../lib/date";
import { money } from "../lib/format";
import { BILL_CATS, EVENT_CATS, HUE, PRIORITY, REMINDER_CATS, TASK_CATS, WISH_CATS } from "./meta";
import { savedAmount } from "./store";
import type { AppState } from "./types";

export type AgendaKind = "event" | "reminder" | "bill" | "task" | "wish" | "savings";

export const AGENDA_KINDS: { kind: AgendaKind; label: string }[] = [
  { kind: "event", label: "Events" },
  { kind: "reminder", label: "Reminders" },
  { kind: "bill", label: "Bills" },
  { kind: "task", label: "Deadlines" },
  { kind: "wish", label: "Purchases" },
  { kind: "savings", label: "Savings targets" },
];

export interface AgendaItem {
  id: string;
  refId: string;
  kind: AgendaKind;
  title: string;
  date: ISODate;
  time?: string;
  endTime?: string;
  detail?: string;
  label: string;
  color: string;
  icon: LucideIcon;
  overdue?: boolean;
  done?: boolean;
  priority?: keyof typeof PRIORITY;
}

/**
 * Everything with a date in the next `days` days, plus anything overdue
 * (unpaid bills, unfinished tasks/reminders/planned purchases). Built only from the user's own data.
 */
export function agendaItems(s: AppState, days: number, today: ISODate = todayISO()): AgendaItem[] {
  const end = addDays(today, days - 1);
  const inRange = (d?: ISODate) => !!d && d >= today && d <= end;
  const out: AgendaItem[] = [];

  s.events.forEach((e) => {
    if (!inRange(e.date)) return;
    const m = EVENT_CATS[e.category];
    out.push({ id: "e" + e.id, refId: e.id, kind: "event", title: e.title, date: e.date, time: e.allDay ? undefined : e.startTime, endTime: e.allDay ? undefined : e.endTime, detail: e.location, label: m.label, color: m.color, icon: m.icon });
  });
  s.reminders.forEach((r) => {
    if (r.done) return;
    const overdue = r.date < today;
    if (!overdue && !inRange(r.date)) return;
    const m = REMINDER_CATS[r.category];
    out.push({ id: "r" + r.id, refId: r.id, kind: "reminder", title: r.title, date: r.date, time: r.time, detail: r.notes, label: m.label, color: m.color, icon: m.icon, overdue });
  });
  s.bills.forEach((b) => {
    if (b.paidAt) return;
    const overdue = b.dueDate < today;
    if (!overdue && !inRange(b.dueDate)) return;
    const m = BILL_CATS[b.category];
    out.push({ id: "b" + b.id, refId: b.id, kind: "bill", title: b.name, date: b.dueDate, time: b.dueTime, detail: money(b.amount), label: "Bill", color: m.color, icon: m.icon, overdue });
  });
  s.tasks.forEach((t) => {
    if (t.completed || !t.dueDate) return;
    const overdue = t.dueDate < today;
    if (!overdue && !inRange(t.dueDate)) return;
    const m = TASK_CATS[t.category];
    out.push({ id: "t" + t.id, refId: t.id, kind: "task", title: t.title, date: t.dueDate, time: t.dueTime, detail: m.label, label: "Task", color: m.color, icon: m.icon, overdue, priority: t.priority });
  });
  s.wishlist.forEach((w) => {
    if (w.purchased || !w.plannedDate) return;
    const overdue = w.plannedDate < today;
    if (!overdue && !inRange(w.plannedDate)) return;
    const m = WISH_CATS[w.category];
    out.push({ id: "w" + w.id, refId: w.id, kind: "wish", title: `Buy ${w.name.charAt(0).toLowerCase()}${w.name.slice(1)}`, date: w.plannedDate, detail: money(w.price), label: "Planned purchase", color: m.color, icon: m.icon, overdue });
  });
  s.savings.forEach((g) => {
    if (g.achieved || !inRange(g.targetDate)) return;
    out.push({ id: "s" + g.id, refId: g.id, kind: "savings", title: `${g.name} target date`, date: g.targetDate!, detail: `${money(Math.max(0, g.target - savedAmount(g)))} to go`, label: "Savings target", color: HUE.green, icon: PiggyBank });
  });

  return out.sort((a, b) => compareDeadlines(a, b));
}

/**
 * Past & completed dated items (past events, done reminders, paid bills, completed tasks,
 * purchased wishlist items, and achieved savings targets), newest first.
 */
export function pastAgendaItems(s: AppState, today: ISODate = todayISO()): AgendaItem[] {
  const out: AgendaItem[] = [];

  s.events.forEach((e) => {
    if (e.date >= today) return;
    const m = EVENT_CATS[e.category];
    out.push({ id: "e" + e.id, refId: e.id, kind: "event", title: e.title, date: e.date, time: e.allDay ? undefined : e.startTime, endTime: e.allDay ? undefined : e.endTime, detail: e.location, label: m.label, color: m.color, icon: m.icon, done: true });
  });
  s.reminders.forEach((r) => {
    if (!r.done && r.date >= today) return;
    const m = REMINDER_CATS[r.category];
    out.push({ id: "r" + r.id, refId: r.id, kind: "reminder", title: r.title, date: r.date, time: r.time, detail: r.done ? "Completed" : r.notes, label: m.label, color: m.color, icon: m.icon, done: r.done });
  });
  s.bills.forEach((b) => {
    if (!b.paidAt && b.dueDate >= today) return;
    const m = BILL_CATS[b.category];
    out.push({ id: "b" + b.id, refId: b.id, kind: "bill", title: b.name, date: b.paidAt ? b.paidAt.slice(0, 10) : b.dueDate, time: b.dueTime, detail: `${money(b.amount)}${b.paidAt ? " · Paid" : ""}`, label: "Bill", color: m.color, icon: m.icon, done: Boolean(b.paidAt) });
  });
  s.tasks.forEach((t) => {
    if (!t.completed || !t.dueDate) return;
    const m = TASK_CATS[t.category];
    out.push({ id: "t" + t.id, refId: t.id, kind: "task", title: t.title, date: t.dueDate, time: t.dueTime, detail: `${m.label} · Done`, label: "Task", color: m.color, icon: m.icon, priority: t.priority, done: true });
  });
  s.wishlist.forEach((w) => {
    if (!w.purchased || !w.plannedDate) return;
    const m = WISH_CATS[w.category];
    out.push({ id: "w" + w.id, refId: w.id, kind: "wish", title: `Bought ${w.name.charAt(0).toLowerCase()}${w.name.slice(1)}`, date: w.plannedDate, detail: money(w.price), label: "Planned purchase", color: m.color, icon: m.icon, done: true });
  });
  s.savings.forEach((g) => {
    if (!g.achieved || !g.targetDate) return;
    out.push({ id: "s" + g.id, refId: g.id, kind: "savings", title: `${g.name} achieved`, date: g.targetDate, detail: money(g.target), label: "Savings target", color: HUE.green, icon: PiggyBank, done: true });
  });

  return out.sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? ""));
}
