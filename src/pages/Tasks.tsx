import {
  AlarmClock,
  ArrowRight,
  CalendarArrowUp,
  CalendarDays,
  Check,
  Copy,
  Ellipsis,
  LayoutList,
  ListChecks,
  MapPin,
  Pencil,
  PiggyBank,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
  Trash,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { useWishPurchase } from "../components/forms/useWishPurchase";
import { Flower } from "../components/illustrations/Shapes";
import { Checkbox } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { deleteQuestion, markUnpaidQuestion } from "../components/ui/confirmations";
import { EmptyState, ExpandableText, IconBadge, PageHeader, Tag } from "../components/ui/Misc";
import { Menu, Select } from "../components/ui/Overlay";
import { PageTabs, TabPanel } from "../components/ui/PageTabs";
import { ProgressBar, ProgressRing } from "../components/ui/Progress";
import { formatShortOffset, resolveEventReminder, resolveTaskReminder } from "../data/alarms";
import { BILL_CATS, EVENT_CATS, HUE, TASK_CATS, WISH_CATS } from "../data/meta";
import { ACTION_LABEL, ALL_LABEL, LIST_STATUS_LABEL, SORT_ICON, SORT_LABEL, completionLabel, metaOptions, withAll, withCounts } from "../data/options";
import { getState, patch, payBill, remove, reopenBill, savedAmount, setState, setTaskCompleted, toggleTask, upsert, useAppState } from "../data/store";
import { COMPLETED_TASK_RETENTION_DAYS, completedOnDay, describeRepeat, retentionDaysLeft, todayTaskProgress } from "../data/taskLifecycle";
import type { BillCategory, CalendarEvent, EventCategory, Task, TaskCategory, WishCategory } from "../data/types";
import { addDays, compareDeadlines, formatDate, formatLong, formatTime, fromISO, relativeDay, todayISO } from "../lib/date";
import { cx, money, uid } from "../lib/format";

/** What the page lists (?type=): tasks and events together, or one of them. */
const TYPES = ["all", "tasks", "events"] as const;
type ShowType = (typeof TYPES)[number];

/** Task statuses (?tab= when tasks are shown). */
const VIEWS = ["today", "upcoming", "all", "completed"] as const;
type View = (typeof VIEWS)[number];

/** Event ranges (?tab= on the Events tab). "Upcoming" starts today, so an event never hides behind a status. */
const EVENT_VIEWS = ["upcoming", "past", "all"] as const;
type EventView = (typeof EVENT_VIEWS)[number];

type Sort = "due" | "newest" | "alpha";
type EventSort = "date" | "alpha";

/** How many upcoming events the All tab shows above the tasks; the Events tab lists them all. */
const ALL_TAB_EVENTS = 3;

const REC_LABEL = { none: "", daily: "Daily", weekly: "Weekly", weekdays: "Weekdays", monthly: "Monthly", yearly: "Yearly" };

const BILL_FREQ_LABEL: Record<string, string> = { once: "", weekly: "Weekly", monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly" };

/** The task category an event counts under when the All tab filters by category. */
const EVENT_TO_TASK_CAT: Record<EventCategory, TaskCategory> = {
  personal: "personal",
  work: "work",
  school: "school",
  appointment: "health",
  family: "personal",
  financial: "errands",
  shopping: "errands",
  other: "other",
};
const BILL_TO_TASK_CAT: Record<BillCategory, TaskCategory> = {
  electricity: "home",
  water: "home",
  internet: "home",
  phone: "personal",
  rent: "home",
  tuition: "school",
  subscription: "personal",
  installment: "errands",
  other: "other",
};
const WISH_TO_TASK_CAT: Record<WishCategory, TaskCategory> = {
  electronics: "errands",
  clothing: "personal",
  beauty: "personal",
  home: "home",
  school: "school",
  hobbies: "personal",
  gifts: "personal",
  other: "errands",
};

/** Things to do: tasks, plus the other dated to-dos (bills to pay, planned purchases, savings target dates). */
type EntryKind = "task" | "bill" | "wish" | "savings";

interface UnifiedEntry {
  id: string;
  refId: string;
  kind: EntryKind;
  title: string;
  description?: string;
  date?: string;
  time?: string;
  category: TaskCategory;
  completed: boolean;
  completedSortKey: string;
  createdAt: string;
  color: string;
  icon: LucideIcon;
  badgeLabel: string;
  repeatLabel?: string;
  task?: Task;
  alarmBadge?: string;
}

interface EventEntry {
  ev: CalendarEvent;
  /** before today; an event later today still counts as upcoming */
  past: boolean;
  alarmBadge?: string;
  search: string;
}

const alarmText = (minutesBefore: number[]) => (minutesBefore.length ? `Alarm · ${minutesBefore.slice(0, 2).map(formatShortOffset).join(", ")}` : "Alarm at time");

/** An event's place in time: its day, then all-day events before timed ones, then start time. */
const eventChrono = (a: CalendarEvent, b: CalendarEvent) =>
  a.date.localeCompare(b.date) || Number(!a.allDay) - Number(!b.allDay) || (a.allDay ? "" : a.startTime || "99:99").localeCompare(b.allDay ? "" : b.startTime || "99:99");

const byTitle = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

function UnifiedTaskRow({ e, today, focused }: { e: UnifiedEntry; today: string; focused: boolean }) {
  const edit = useEditor();
  const nav = useNavigate();
  const s = useAppState();
  const toast = useToast();
  const confirm = useConfirm();
  const { togglePurchased } = useWishPurchase();
  const overdue = !e.completed && !!e.date && e.date < today;

  const openEditor = () => {
    if (e.kind === "task" && e.task) edit("task", { item: e.task });
    else if (e.kind === "bill") {
      const bl = s.bills.find((x) => x.id === e.refId);
      if (bl) edit("bill", { item: bl });
    } else if (e.kind === "wish") {
      const ws = s.wishlist.find((x) => x.id === e.refId);
      if (ws) edit("wish", { item: ws });
    } else {
      nav(`/plans?tab=savings&focus=${e.refId}`);
    }
  };

  const toggleCompletion = async () => {
    if (e.kind === "task") {
      const r = toggleTask(e.refId);
      if (r.completed) {
        toast({
          title: r.next?.dueDate ? "Done — next one scheduled" : "Task completed",
          body: r.next?.dueDate ? `${e.title} · ${formatDate(r.next.dueDate)}` : `${e.title} moved to Completed.`,
          action: { label: "Undo", onClick: () => setTaskCompleted(e.refId, false) },
        });
      } else {
        toast({ title: "Task reopened", body: e.title, tone: "info" });
      }
    } else if (e.kind === "bill") {
      if (e.completed) {
        if (!(await confirm(markUnpaidQuestion(getState().bills.find((b) => b.id === e.refId))))) return;
        reopenBill(e.refId);
        toast({ title: `${e.title} marked unpaid`, tone: "info" });
      } else {
        payBill(e.refId);
        toast({ title: `${e.title} paid`, action: { label: "Undo", onClick: () => reopenBill(e.refId) } });
      }
    } else if (e.kind === "wish") {
      togglePurchased(e.refId);
    }
  };

  const canComplete = e.kind === "task" || e.kind === "bill" || e.kind === "wish";
  const storeName = ({ task: "tasks", bill: "bills", wish: "wishlist", savings: "savings" } as const)[e.kind];

  return (
    <li id={`entry-${e.refId}`} className={cx("list-row row-enter group flex scroll-mt-28 items-start gap-3 rounded-[var(--r-sm)] px-3 py-2.5", focused && "halo")}>
      <div className="pt-0.5">
        {canComplete ? (
          <Checkbox
            checked={e.completed}
            color={e.color}
            label={`Mark "${e.title}" ${e.completed ? "not done" : "done"}`}
            onChange={toggleCompletion}
          />
        ) : (
          <IconBadge icon={e.icon} color={e.color} size={24} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <button className="block w-full text-left" onClick={openEditor}>
          <span className={cx("block break-words text-[0.95rem] leading-snug font-medium", e.completed && "done-text font-normal")}>{e.title}</span>
        </button>
        {e.description && (
          <ExpandableText text={e.description} lines={2} className="text-soft mt-0.5 text-[0.82rem] leading-relaxed" />
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {e.date && (
            <Tag color={overdue ? "#d9574f" : e.date === today ? "var(--c-primary)" : "#9a93b0"}>
              {overdue ? `Overdue · ${formatDate(e.date)}` : relativeDay(e.date, today)}
              {e.time ? ` · ${formatTime(e.time)}` : ""}
            </Tag>
          )}
          {e.kind === "task" && e.completed && e.task && (
            <Tag color="#22a876" icon={Check}>
              {completedOnDay(e.task) ? `Done ${formatDate(completedOnDay(e.task)!)} · ` : ""}
              {retentionDaysLeft(e.task) <= 1 ? "clears within a day" : `clears in ${retentionDaysLeft(e.task)} days`}
            </Tag>
          )}
          {e.alarmBadge && !e.completed && (
            <Tag color="var(--c-secondary)" icon={AlarmClock}>
              {e.alarmBadge}
            </Tag>
          )}
          <Tag color={e.color} icon={e.icon}>
            {e.badgeLabel}
          </Tag>
          {e.repeatLabel && (
            <Tag color="#9a93b0" icon={Repeat}>
              {e.repeatLabel}
            </Tag>
          )}
        </div>
      </div>
      <Menu
        label={`Actions for ${e.title}`}
        trigger={(p) => (
          <button {...p} className="btn btn-ghost btn-icon btn-sm flex-none opacity-60 group-hover:opacity-100">
            <Ellipsis size={16} />
          </button>
        )}
        items={[
          { label: ACTION_LABEL.edit, icon: Pencil, onSelect: openEditor },
          {
            label: completionLabel(e.kind, e.completed),
            icon: e.completed ? RotateCcw : Check,
            hidden: !canComplete,
            onSelect: toggleCompletion,
          },
          {
            label: "Move to tomorrow",
            icon: CalendarArrowUp,
            hidden: e.kind !== "task" || e.completed,
            onSelect: () => {
              patch("tasks", e.refId, { dueDate: addDays(today, 1) });
              toast({ title: "Moved to tomorrow", body: e.title });
            },
          },
          {
            label: "Duplicate",
            icon: Copy,
            hidden: e.kind !== "task" || !e.task,
            onSelect: () => {
              if (!e.task) return;
              upsert("tasks", { ...e.task, id: uid("t_"), completed: false, completedAt: undefined, retainFrom: undefined, spawnedId: undefined, title: `${e.task.title} (copy)`, createdAt: new Date().toISOString() });
              toast({ title: "Task duplicated" });
            },
          },
          {
            label: ACTION_LABEL.delete,
            icon: Trash,
            danger: true,
            onSelect: async () => {
              if (await confirm(deleteQuestion(e.kind === "wish" ? "wish" : e.kind, e.title))) {
                remove(storeName, e.refId);
                toast({ title: "Item deleted", tone: "info" });
              }
            },
          },
        ]}
      />
    </li>
  );
}

/** An event: a date block in its category's color, then title, day and time, place, notes and tags. Clicking it opens the event. */
function EventRow({ e, today, focused }: { e: EventEntry; today: string; focused: boolean }) {
  const edit = useEditor();
  const toast = useToast();
  const confirm = useConfirm();
  const ev = e.ev;
  const m = EVENT_CATS[ev.category];
  const day = fromISO(ev.date);
  const time = ev.allDay ? "All day" : ev.startTime ? `${formatTime(ev.startTime)}${ev.endTime ? `–${formatTime(ev.endTime)}` : ""}` : "";
  // Always the saved copy, so the form never opens on an outdated version
  const open = () => edit("event", { item: getState().events.find((x) => x.id === ev.id) ?? ev });

  return (
    <li
      id={`entry-${ev.id}`}
      data-event-id={ev.id}
      className={cx("event-row list-row row-enter group flex scroll-mt-28 items-start gap-3 rounded-[var(--r-sm)] px-3 py-2.5", e.past && "is-past", focused && "halo")}
    >
      <div className="event-date" style={{ ["--tag" as string]: m.color }} aria-hidden="true">
        <span className="event-date-mon">{day.toLocaleDateString(undefined, { month: "short" })}</span>
        <span className="event-date-day num">{day.getDate()}</span>
      </div>
      <div className="min-w-0 flex-1">
        <button className="block w-full text-left" onClick={open}>
          <span className="block break-words text-[0.95rem] leading-snug font-medium">{ev.title}</span>
        </button>
        <p className="text-soft mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[0.82rem]">
          <span className={cx(ev.date === today && "font-semibold text-[color-mix(in_srgb,var(--c-primary)_60%,var(--c-text))]")}>{relativeDay(ev.date, today)}</span>
          {time && <span aria-hidden="true">·</span>}
          {time && <span>{time}</span>}
          {ev.location && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <span aria-hidden="true">·</span>
              <MapPin size={13} aria-hidden="true" className="flex-none" />
              <span className="break-words">{ev.location}</span>
            </span>
          )}
        </p>
        {ev.notes && <ExpandableText text={ev.notes} lines={2} className="text-soft mt-0.5 text-[0.82rem] leading-relaxed" />}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {e.past && <Tag color="#9a93b0">Past</Tag>}
          {e.alarmBadge && !e.past && (
            <Tag color="var(--c-secondary)" icon={AlarmClock}>
              {e.alarmBadge}
            </Tag>
          )}
          <Tag color={m.color} icon={m.icon}>
            {m.label}
          </Tag>
        </div>
      </div>
      <Menu
        label={`Actions for ${ev.title}`}
        trigger={(p) => (
          <button {...p} className="btn btn-ghost btn-icon btn-sm flex-none opacity-60 group-hover:opacity-100">
            <Ellipsis size={16} />
          </button>
        )}
        items={[
          { label: ACTION_LABEL.edit, icon: Pencil, onSelect: open },
          {
            label: ACTION_LABEL.delete,
            icon: Trash,
            danger: true,
            onSelect: async () => {
              if (await confirm(deleteQuestion("event", ev.title))) {
                remove("events", ev.id);
                toast({ title: "Event deleted", tone: "info" });
              }
            },
          },
        ]}
      />
    </li>
  );
}

/** Day headings for a list of events: Today, Tomorrow, then the full date. */
function eventDayLabel(date: string, today: string) {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  return formatLong(date);
}

export default function Tasks() {
  const s = useAppState();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const today = todayISO();

  const rawType = params.get("type") as ShowType | null;
  const type: ShowType = rawType && TYPES.includes(rawType) ? rawType : "all";
  const rawTab = params.get("tab");
  const view: View = type !== "events" && rawTab && VIEWS.includes(rawTab as View) ? (rawTab as View) : "today";
  const evView: EventView = type === "events" && rawTab && EVENT_VIEWS.includes(rawTab as EventView) ? (rawTab as EventView) : "upcoming";
  const focus = params.get("focus");

  /** Moves to a tab/status; anything item-specific (?focus=, ?event=) is dropped unless given again. */
  const setNav = (next: { type?: ShowType; tab?: string; focus?: string }, replace = true) =>
    setParams(
      () => {
        const n = new URLSearchParams();
        const t = next.type ?? type;
        if (t !== "all") n.set("type", t);
        if (next.tab) n.set("tab", next.tab);
        if (next.focus) n.set("focus", next.focus);
        return n;
      },
      { replace },
    );
  const setType = (t: ShowType) => setNav({ type: t }, false);
  const setView = (v: View) => setNav({ tab: v });
  const setEvView = (v: EventView) => setNav({ tab: v });

  const [cat, setCat] = useState<TaskCategory | "all">("all");
  const [evCat, setEvCat] = useState<EventCategory | "all">("all");
  const [sort, setSort] = useState<Sort>("due");
  const [evSort, setEvSort] = useState<EventSort>("date");
  const [q, setQ] = useState("");

  // Things to do: tasks plus the other dated to-dos (bills, planned purchases, savings targets)
  const unified = useMemo<UnifiedEntry[]>(() => {
    const out: UnifiedEntry[] = [];

    s.tasks.forEach((t) => {
      const m = TASK_CATS[t.category];
      const rem = resolveTaskReminder(t, s.settings.alarms);
      out.push({
        id: "t_" + t.id,
        refId: t.id,
        kind: "task",
        title: t.title,
        description: t.description,
        date: t.dueDate,
        time: t.dueTime,
        category: t.category,
        completed: t.completed,
        completedSortKey: t.completedAt ?? t.dueDate ?? "",
        createdAt: t.createdAt,
        color: m.color,
        icon: m.icon,
        badgeLabel: m.label,
        repeatLabel: t.recurring === "custom" ? describeRepeat(t, (d) => formatDate(d)) : t.recurring !== "none" ? REC_LABEL[t.recurring] : undefined,
        task: t,
        alarmBadge: t.dueTime && rem.enabled ? alarmText(rem.minutesBefore) : undefined,
      });
    });

    s.bills.forEach((b) => {
      const m = BILL_CATS[b.category];
      out.push({
        id: "b_" + b.id,
        refId: b.id,
        kind: "bill",
        title: `Pay ${b.name}`,
        description: `${money(b.amount)}${b.notes ? ` · ${b.notes}` : ""}`,
        date: b.dueDate,
        time: b.dueTime,
        category: BILL_TO_TASK_CAT[b.category],
        completed: Boolean(b.paidAt),
        completedSortKey: b.paidAt ?? b.dueDate,
        createdAt: `${b.dueDate}T00:00:00.000Z`,
        color: m.color,
        icon: m.icon,
        badgeLabel: "Bill",
        repeatLabel: BILL_FREQ_LABEL[b.frequency] || undefined,
      });
    });

    s.wishlist.forEach((w) => {
      if (!w.plannedDate) return;
      const m = WISH_CATS[w.category];
      out.push({
        id: "w_" + w.id,
        refId: w.id,
        kind: "wish",
        title: `Buy ${w.name.charAt(0).toLowerCase()}${w.name.slice(1)}`,
        description: money(w.price),
        date: w.plannedDate,
        category: WISH_TO_TASK_CAT[w.category],
        completed: w.purchased,
        completedSortKey: w.plannedDate,
        createdAt: w.createdAt,
        color: m.color,
        icon: m.icon,
        badgeLabel: "Planned purchase",
      });
    });

    s.savings.forEach((g) => {
      if (!g.targetDate) return;
      out.push({
        id: "s_" + g.id,
        refId: g.id,
        kind: "savings",
        title: `${g.name} target date`,
        description: g.achieved ? money(g.target) : `${money(Math.max(0, g.target - savedAmount(g)))} to go`,
        date: g.targetDate,
        category: "other",
        completed: g.achieved,
        completedSortKey: g.targetDate,
        createdAt: g.createdAt,
        color: HUE.green,
        icon: PiggyBank,
        badgeLabel: "Savings target",
      });
    });

    return out;
  }, [s.tasks, s.bills, s.wishlist, s.savings, s.settings.alarms]);

  // Events, straight from the saved events: never filtered by a task status
  const events = useMemo<EventEntry[]>(
    () =>
      s.events.map((ev) => {
        const rem = resolveEventReminder(ev, s.settings.alarms);
        return {
          ev,
          past: ev.date < today,
          alarmBadge: !ev.allDay && ev.startTime && rem.enabled ? alarmText(rem.minutesBefore) : undefined,
          search: `${ev.title} ${ev.location ?? ""} ${ev.notes ?? ""} ${EVENT_CATS[ev.category].label} event`.toLowerCase(),
        };
      }),
    [s.events, s.settings.alarms, today],
  );

  const counts = useMemo(
    () => ({
      today: unified.filter((e) => !e.completed && !!e.date && e.date <= today).length,
      upcoming: unified.filter((e) => !e.completed && !!e.date && e.date > today).length,
      events: events.filter((e) => !e.past).length,
    }),
    [unified, events, today],
  );

  const qq = q.trim().toLowerCase();

  // Tasks: one rule per filter, shared by the list and the dropdown counts so the two always agree.
  // A completed task leaves the active views at once and is listed only under Completed.
  const inView = (e: UnifiedEntry, v: View) => {
    if (v === "today") return !!e.date && e.date <= today && !e.completed;
    if (v === "upcoming") return !e.completed && !!e.date && e.date > today;
    if (v === "completed") return e.completed;
    if (e.kind === "task") return !e.completed;
    return true;
  };
  const inCat = (e: UnifiedEntry, c: TaskCategory | "all") => c === "all" || e.category === c;
  const inSearch = (e: UnifiedEntry) => !qq || `${e.title} ${e.description ?? ""} ${e.badgeLabel}`.toLowerCase().includes(qq);

  // Events: their own range, category and search
  const inRange = (e: EventEntry, v: EventView) => (v === "upcoming" ? !e.past : v === "past" ? e.past : true);
  const inEvCat = (e: EventEntry, c: EventCategory | "all") => c === "all" || e.ev.category === c;
  const inEvSearch = (e: EventEntry) => !qq || e.search.includes(qq);
  // On the All tab the task category filter applies to events too, through the category they count under
  const inAllTabEvents = (e: EventEntry, c: TaskCategory | "all") => !e.past && (c === "all" || EVENT_TO_TASK_CAT[e.ev.category] === c) && inEvSearch(e);

  const viewCount = (v: View) => unified.filter((e) => inView(e, v) && inCat(e, cat) && inSearch(e)).length;
  const catCount = (c: TaskCategory | "all") =>
    unified.filter((e) => inView(e, view) && inCat(e, c) && inSearch(e)).length + (type === "all" ? events.filter((e) => inAllTabEvents(e, c)).length : 0);
  const rangeCount = (v: EventView) => events.filter((e) => inRange(e, v) && inEvCat(e, evCat) && inEvSearch(e)).length;
  const evCatCount = (c: EventCategory | "all") => events.filter((e) => inRange(e, evView) && inEvCat(e, c) && inEvSearch(e)).length;

  const filtered = useMemo(() => {
    const list = unified.filter((e) => inView(e, view) && inCat(e, cat) && inSearch(e));
    const byDue = (a: UnifiedEntry, b: UnifiedEntry) => compareDeadlines({ date: a.date, time: a.time }, { date: b.date, time: b.time });
    list.sort((a, b) => {
      if (view !== "completed" && a.completed !== b.completed) return Number(a.completed) - Number(b.completed);
      if (view === "completed") return b.completedSortKey.localeCompare(a.completedSortKey);
      if (sort === "newest") return b.createdAt.localeCompare(a.createdAt) || byDue(a, b);
      if (sort === "alpha") return byTitle(a.title, b.title) || byDue(a, b);
      return byDue(a, b) || byTitle(a.title, b.title);
    });
    return list;
  }, [unified, view, cat, qq, sort, today]);

  // Separate active due-date groups cleanly from a dedicated Completed section
  const groups = useMemo(() => {
    if (view === "completed") return [["", filtered]] as [string, UnifiedEntry[]][];
    if (sort !== "due") {
      const open = filtered.filter((e) => !e.completed);
      const done = filtered.filter((e) => e.completed);
      const out: [string, UnifiedEntry[]][] = [];
      if (open.length) out.push(["", open]);
      if (done.length) out.push([`Completed · ${done.length}`, done]);
      return out;
    }
    const m = new Map<string, UnifiedEntry[]>();
    filtered.forEach((e) => {
      const k = e.completed
        ? "Completed"
        : !e.date
          ? "No deadline"
          : e.date < today
            ? "Overdue"
            : e.date === today
              ? "Today"
              : formatLong(e.date);
      m.set(k, [...(m.get(k) ?? []), e]);
    });
    return [...m.entries()];
  }, [filtered, view, sort, today]);

  // Events tab: upcoming soonest first, past most recent first (upcoming before past under "All events")
  const eventList = useMemo(() => {
    const list = events.filter((e) => inRange(e, evView) && inEvCat(e, evCat) && inEvSearch(e));
    list.sort((a, b) => {
      if (evSort === "alpha") return byTitle(a.ev.title, b.ev.title) || eventChrono(a.ev, b.ev);
      if (a.past !== b.past) return Number(a.past) - Number(b.past);
      return a.past ? eventChrono(b.ev, a.ev) : eventChrono(a.ev, b.ev);
    });
    return list;
  }, [events, evView, evCat, qq, evSort]);

  const eventGroups = useMemo(() => {
    if (evSort !== "date") return [["", eventList]] as [string, EventEntry[]][];
    const m = new Map<string, EventEntry[]>();
    eventList.forEach((e) => {
      const k = eventDayLabel(e.ev.date, today);
      m.set(k, [...(m.get(k) ?? []), e]);
    });
    return [...m.entries()];
  }, [eventList, evSort, today]);

  // All tab: the next few events above the tasks
  const allTabEvents = useMemo(
    () => events.filter((e) => inAllTabEvents(e, cat)).sort((a, b) => eventChrono(a.ev, b.ev)),
    [events, cat, qq],
  );

  // A notification (or any link) can open one event: /tasks?type=events&event=<id>
  const openEventId = params.get("event");
  useEffect(() => {
    if (!openEventId) return;
    const ev = getState().events.find((x) => x.id === openEventId);
    setNav({ type: "events", tab: ev && ev.date < today ? "past" : undefined, focus: ev?.id });
    if (ev) edit("event", { item: ev });
    else toast({ title: "That event isn't here anymore", body: "It may have been deleted.", tone: "info" });
    // Runs once per link; setNav drops ?event= from the address
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openEventId]);

  // A just-created or linked item is scrolled into view and highlighted
  useEffect(() => {
    if (!focus) return;
    const t = window.setTimeout(() => document.getElementById(`entry-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 250);
    return () => window.clearTimeout(t);
  }, [focus, type]);

  /** After a new task is saved: show it — on a tab and status that list it, with no filter hiding it. */
  const revealTask = (t: Task) => {
    const fits = (v: View) => (v === "all" ? true : v === "today" ? !!t.dueDate && t.dueDate <= today : v === "upcoming" ? !!t.dueDate && t.dueDate > today : false);
    const tab: View = type !== "events" && fits(view) ? view : !t.dueDate ? "all" : t.dueDate <= today ? "today" : "upcoming";
    setQ("");
    setCat("all");
    setNav({ type: type === "events" ? "tasks" : type, tab, focus: t.id }, type !== "events");
  };
  /** After a new event is saved: open the Events tab where it is listed, and highlight it. */
  const revealEvent = (ev: CalendarEvent) => {
    setQ("");
    setEvCat("all");
    setNav({ type: "events", tab: ev.date < today ? "past" : undefined, focus: ev.id }, type === "events");
  };
  const newTask = () => edit("task", { defaults: { dueDate: type !== "events" && view === "upcoming" ? addDays(today, 1) : today }, onSaved: revealTask });
  const newEvent = () => edit("event", { defaults: { date: type !== "events" && view === "upcoming" ? addDays(today, 1) : today }, onSaved: revealEvent });

  const progress = todayTaskProgress(s.tasks, today);
  const doneToday = progress.done;
  const todaysTotal = progress.total;
  const completedTaskCount = s.tasks.filter((t) => t.completed).length;
  const byCat = (Object.keys(TASK_CATS) as TaskCategory[])
    .map((c) => ({ c, open: s.tasks.filter((t) => t.category === c && !t.completed).length, total: s.tasks.filter((t) => t.category === c).length }))
    .filter((x) => x.total > 0);

  const eventsNote = counts.events ? `${counts.events} upcoming event${counts.events === 1 ? "" : "s"}` : "";
  const subtitle = [counts.today ? `${counts.today} for today · ${counts.upcoming} coming up` : "Nothing pressing today.", eventsNote].filter(Boolean).join(" · ");

  const taskFiltered = !!q || cat !== "all";
  const tasksBlock =
    filtered.length === 0 ? (
      <EmptyState
        compact={type === "all"}
        art={view === "completed" ? "target" : "note"}
        title={taskFiltered ? "No tasks match" : view === "today" ? "Nothing due today" : view === "upcoming" ? "Nothing scheduled ahead" : view === "completed" ? "No finished tasks yet" : "No tasks yet"}
        body={taskFiltered ? "Try a different search or filter combination." : view === "completed" ? `Ticked tasks collect here for ${COMPLETED_TASK_RETENTION_DAYS} days.` : "Add a task when something comes to mind."}
        action={
          taskFiltered ? (
            <button className="btn btn-tint btn-sm" onClick={() => (setQ(""), setCat("all"))}>
              Clear filters
            </button>
          ) : view !== "completed" ? (
            <button className="btn btn-tint btn-sm" onClick={newTask}>
              <Plus size={14} /> Add a task
            </button>
          ) : undefined
        }
      />
    ) : (
      <div className="grid gap-5">
        {view === "completed" && (
          <p className="text-soft -mb-2 px-3 text-[0.8rem]">
            Completed tasks stay here for {COMPLETED_TASK_RETENTION_DAYS} days after you finish them, then clear automatically. Reopen one to bring it back.
          </p>
        )}
        {groups.map(([label, list]) => (
          <div key={label || "list"}>
            {label && <p className={cx("mb-2 px-3 text-[0.82rem] font-semibold", label === "Overdue" ? "text-[#d0475a]" : "text-soft")}>{label}</p>}
            <ul className="-mx-1 grid gap-1">
              {list.map((e) => (
                <UnifiedTaskRow key={e.id} e={e} today={today} focused={focus === e.refId} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    );

  const evFiltered = !!q || evCat !== "all";
  const eventsBlock =
    eventList.length === 0 ? (
      <EmptyState
        art="calendar"
        title={evFiltered ? "No events match" : evView === "past" ? "No past events" : evView === "upcoming" ? "No upcoming events" : "No events yet"}
        body={evFiltered ? "Try a different search or filter combination." : evView === "past" ? "Events move here once their day has gone by." : "Add something with a date, like a class, a check-up or a birthday."}
        action={
          evFiltered ? (
            <button className="btn btn-tint btn-sm" onClick={() => (setQ(""), setEvCat("all"))}>
              Clear filters
            </button>
          ) : evView !== "past" ? (
            <button className="btn btn-tint btn-sm" onClick={newEvent}>
              <Plus size={14} /> Add an event
            </button>
          ) : undefined
        }
      />
    ) : (
      <div className="grid gap-5">
        {eventGroups.map(([label, list]) => (
          <div key={label || "list"}>
            {label && <p className="text-soft mb-2 px-3 text-[0.82rem] font-semibold">{label}</p>}
            <ul className="-mx-1 grid gap-1">
              {list.map((e) => (
                <EventRow key={e.ev.id} e={e} today={today} focused={focus === e.ev.id} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    );

  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle={subtitle}
        actions={
          <>
            <button className="btn" onClick={newEvent}>
              <CalendarDays size={16} /> New event
            </button>
            <button className="btn btn-primary" onClick={newTask}>
              <Plus size={17} /> New task
            </button>
          </>
        }
      />

      <PageTabs
        label="Show"
        className="mb-5"
        equalGrid
        value={type}
        onChange={setType}
        tabs={[
          { value: "all", label: "All", icon: LayoutList },
          { value: "tasks", label: "Tasks", icon: ListChecks, count: counts.today },
          { value: "events", label: "Events", icon: CalendarDays, count: counts.events },
        ]}
      />

      <TabPanel id={type}>
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="glass panel-pad min-h-[440px]">
            {/* One filter row for the list shown: search, status (or date range), category, sort */}
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <div className="relative min-w-[200px] flex-1">
                <Search size={16} className="text-soft absolute top-1/2 left-3 -translate-y-1/2" />
                <input
                  className="input !min-h-[40px] !py-1 !pl-9 text-sm"
                  placeholder={type === "events" ? "Search events" : type === "tasks" ? "Search tasks" : "Search tasks and events"}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  aria-label={type === "events" ? "Search events" : type === "tasks" ? "Search tasks" : "Search tasks and events"}
                />
              </div>
              {type === "events" ? (
                <>
                  <div className="filter-select">
                    <Select<EventView>
                      compact
                      value={evView}
                      onChange={setEvView}
                      ariaLabel="When"
                      options={withCounts<EventView>(
                        [
                          { value: "upcoming", label: LIST_STATUS_LABEL.upcoming },
                          { value: "past", label: "Past" },
                          { value: "all", label: "All events" },
                        ],
                        rangeCount,
                      )}
                    />
                  </div>
                  <div className="filter-select">
                    <Select<EventCategory | "all">
                      compact
                      value={evCat}
                      onChange={setEvCat}
                      ariaLabel="Category"
                      options={withCounts(withAll(ALL_LABEL.categories, metaOptions(EVENT_CATS)), evCatCount)}
                    />
                  </div>
                  <div className="filter-select">
                    <Select<EventSort>
                      compact
                      icon={SORT_ICON}
                      value={evSort}
                      onChange={setEvSort}
                      ariaLabel="Sort by"
                      options={[
                        { value: "date", label: SORT_LABEL.date },
                        { value: "alpha", label: SORT_LABEL.alpha },
                      ]}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="filter-select">
                    <Select<View>
                      compact
                      value={view}
                      onChange={setView}
                      ariaLabel="Status"
                      options={withCounts<View>(
                        [
                          { value: "all", label: ALL_LABEL.statuses },
                          { value: "today", label: LIST_STATUS_LABEL.today },
                          { value: "upcoming", label: LIST_STATUS_LABEL.upcoming },
                          { value: "completed", label: LIST_STATUS_LABEL.completed },
                        ],
                        viewCount,
                      )}
                    />
                  </div>
                  <div className="filter-select">
                    <Select<TaskCategory | "all">
                      compact
                      value={cat}
                      onChange={setCat}
                      ariaLabel="Category"
                      options={withCounts(withAll(ALL_LABEL.categories, metaOptions(TASK_CATS)), catCount)}
                    />
                  </div>
                  <div className="filter-select">
                    <Select<Sort>
                      compact
                      icon={SORT_ICON}
                      value={sort}
                      onChange={setSort}
                      ariaLabel="Sort by"
                      options={[
                        { value: "due", label: SORT_LABEL.due },
                        { value: "newest", label: SORT_LABEL.newest },
                        { value: "alpha", label: SORT_LABEL.alpha },
                      ]}
                    />
                  </div>
                </>
              )}
            </div>

            {type === "events" ? (
              eventsBlock
            ) : type === "tasks" ? (
              tasksBlock
            ) : (
              <div className="grid gap-7">
                <section aria-labelledby="tasks-events-heading">
                  <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 px-3">
                    <CalendarDays size={17} aria-hidden="true" className="text-primary" />
                    <h2 id="tasks-events-heading" className="h-card">
                      Upcoming events
                    </h2>
                    {allTabEvents.length > 0 && <span className="text-soft num text-[0.82rem]">{allTabEvents.length}</span>}
                    <button type="button" className="btn btn-ghost btn-sm text-soft group -mr-1.5 ml-auto" onClick={() => setType("events")}>
                      See all events <ArrowRight size={14} aria-hidden="true" className="transition-transform duration-200 group-hover:translate-x-0.5" />
                    </button>
                  </div>
                  {allTabEvents.length === 0 ? (
                    <p className="text-soft px-3 text-[0.86rem]">{q || cat !== "all" ? "No upcoming events match." : "No upcoming events. Use New event to add one."}</p>
                  ) : (
                    <ul className="-mx-1 grid gap-1">
                      {allTabEvents.slice(0, ALL_TAB_EVENTS).map((e) => (
                        <EventRow key={e.ev.id} e={e} today={today} focused={focus === e.ev.id} />
                      ))}
                    </ul>
                  )}
                  {allTabEvents.length > ALL_TAB_EVENTS && (
                    <p className="text-soft mt-1 px-3 text-[0.8rem]">
                      {allTabEvents.length - ALL_TAB_EVENTS} more in Events
                    </p>
                  )}
                </section>
                <section aria-labelledby="tasks-tasks-heading">
                  <div className="mb-2 flex items-center gap-2 px-3">
                    <ListChecks size={17} aria-hidden="true" className="text-primary" />
                    <h2 id="tasks-tasks-heading" className="h-card">
                      Tasks
                    </h2>
                  </div>
                  {tasksBlock}
                </section>
              </div>
            )}
          </section>

          <aside className="grid gap-5 max-lg:grid-cols-2 max-sm:grid-cols-1">
            <section className="glass panel-pad relative overflow-hidden">
              <Flower size={44} className="absolute -top-2 -right-2 opacity-50" />
              <p className="h-card mb-3">Today's progress</p>
              <div className="flex items-center gap-4">
                <ProgressRing value={todaysTotal ? (doneToday / todaysTotal) * 100 : 0} size={86} stroke={9}>
                  <span className="num text-xl font-semibold">{todaysTotal ? Math.round((doneToday / todaysTotal) * 100) : 0}%</span>
                </ProgressRing>
                <div className="text-sm">
                  <p>
                    <span className="num text-lg font-semibold">{doneToday}</span> <span className="text-soft">of {todaysTotal} done</span>
                  </p>
                  <p className="text-soft mt-0.5">{todaysTotal - doneToday === 0 ? (todaysTotal ? "Everything's ticked off." : "Nothing due today.") : "Keep a gentle pace."}</p>
                </div>
              </div>
            </section>
            <section className="glass panel-pad">
              <p className="h-card mb-3">By category</p>
              {byCat.length === 0 ? (
                <p className="text-soft text-sm">Categories appear as you add tasks.</p>
              ) : (
                <ul className="grid gap-2.5">
                  {byCat.map(({ c, open, total }) => (
                    <li key={c}>
                      <button className="w-full text-left" onClick={() => (setCat(c), setNav({ type: "tasks", tab: "all" }, false))}>
                        <span className="mb-1 flex items-center justify-between text-[0.85rem]">
                          <span className="flex items-center gap-1.5">
                            <span className="dot" style={{ ["--tag" as string]: TASK_CATS[c].color }} />
                            {TASK_CATS[c].label}
                          </span>
                          <span className="text-soft num">
                            {total - open}/{total} done
                          </span>
                        </span>
                        <ProgressBar value={((total - open) / total) * 100} color={TASK_CATS[c].color} thin label={`${TASK_CATS[c].label} progress`} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {completedTaskCount > 0 && (
                <button
                  className="btn btn-ghost btn-sm mt-4 w-full"
                  onClick={async () => {
                    if (await confirm({ title: "Are you sure you want to remove all completed tasks?", body: `${completedTaskCount} completed task${completedTaskCount === 1 ? "" : "s"} will be removed from your list. Open tasks stay.`, confirmLabel: "Remove Completed Tasks" })) {
                      setState((st) => ({ ...st, tasks: st.tasks.filter((t) => !t.completed) }));
                      toast({ title: "Completed tasks cleared", tone: "info" });
                    }
                  }}
                >
                  <Sparkles size={14} /> Clear completed
                </button>
              )}
            </section>
          </aside>
        </div>
      </TabPanel>
    </div>
  );
}
