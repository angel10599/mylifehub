import {
  AlarmClock,
  CalendarArrowUp,
  CalendarDays,
  Check,
  Copy,
  Ellipsis,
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
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { useWishPurchase } from "../components/forms/useWishPurchase";
import { Flower } from "../components/illustrations/Shapes";
import { Checkbox } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { deleteQuestion, markUnpaidQuestion } from "../components/ui/confirmations";
import { EmptyState, ExpandableText, IconBadge, PageHeader, Tag } from "../components/ui/Misc";
import { Menu, Select } from "../components/ui/Overlay";
import { ProgressBar, ProgressRing } from "../components/ui/Progress";
import { formatShortOffset, resolveEventReminder, resolveTaskReminder } from "../data/alarms";
import { BILL_CATS, EVENT_CATS, HUE, REMINDER_CATS, TASK_CATS, WISH_CATS } from "../data/meta";
import { ACTION_LABEL, ALL_LABEL, LIST_STATUS_LABEL, SORT_ICON, SORT_LABEL, completionLabel, metaOptions, withAll, withCounts } from "../data/options";
import { getState, patch, payBill, remove, reopenBill, savedAmount, setState, setTaskCompleted, toggleTask, upsert, useAppState } from "../data/store";
import { COMPLETED_TASK_RETENTION_DAYS, completedOnDay, describeRepeat, retentionDaysLeft, todayTaskProgress } from "../data/taskLifecycle";
import type { BillCategory, EventCategory, ReminderCategory, Task, TaskCategory, WishCategory } from "../data/types";
import { addDays, compareDeadlines, formatDate, formatLong, formatTime, relativeDay, todayISO } from "../lib/date";
import { cx, money, uid } from "../lib/format";

const VIEWS = ["today", "upcoming", "all", "completed"] as const;
type View = (typeof VIEWS)[number];

type Sort = "due" | "newest" | "alpha";

const REC_LABEL = { none: "", daily: "Daily", weekly: "Weekly", weekdays: "Weekdays", monthly: "Monthly", yearly: "Yearly" };

const BILL_FREQ_LABEL: Record<string, string> = { once: "", weekly: "Weekly", monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly" };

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
const REMINDER_TO_TASK_CAT: Record<ReminderCategory, TaskCategory> = {
  bill: "home",
  birthday: "personal",
  appointment: "health",
  sale: "errands",
  purchase: "errands",
  deadline: "school",
  savings: "errands",
  important: "other",
  personal: "personal",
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

type EntryKind = "task" | "event" | "reminder" | "bill" | "wish" | "savings";

interface UnifiedEntry {
  id: string;
  refId: string;
  kind: EntryKind;
  title: string;
  description?: string;
  date?: string;
  time?: string;
  endTime?: string;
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

function UnifiedTaskRow({ e, today }: { e: UnifiedEntry; today: string }) {
  const edit = useEditor();
  const nav = useNavigate();
  const s = useAppState();
  const toast = useToast();
  const confirm = useConfirm();
  const { togglePurchased } = useWishPurchase();
  const overdue = !e.completed && !!e.date && e.date < today;

  const openEditor = () => {
    if (e.kind === "task" && e.task) edit("task", { item: e.task });
    else if (e.kind === "event") {
      const ev = s.events.find((x) => x.id === e.refId);
      if (ev) edit("event", { item: ev });
    } else if (e.kind === "reminder") {
      const rm = s.reminders.find((x) => x.id === e.refId);
      if (rm) edit("reminder", { item: rm });
    } else if (e.kind === "bill") {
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
    } else if (e.kind === "reminder") {
      patch("reminders", e.refId, { done: !e.completed });
      toast({ title: e.completed ? "Reminder reopened" : "Reminder done", body: e.title });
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

  const canComplete = e.kind === "task" || e.kind === "reminder" || e.kind === "bill" || e.kind === "wish";
  const storeName = ({ task: "tasks", event: "events", reminder: "reminders", bill: "bills", wish: "wishlist", savings: "savings" } as const)[e.kind];

  return (
    <li className="list-row row-enter group flex items-start gap-3 rounded-[var(--r-sm)] px-3 py-2.5">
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
              {e.time ? ` · ${formatTime(e.time)}${e.endTime ? `–${formatTime(e.endTime)}` : ""}` : ""}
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

export default function Tasks() {
  const s = useAppState();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const today = todayISO();

  const rawView = params.get("tab") as View | null;
  const view: View = rawView && VIEWS.includes(rawView) ? rawView : "today";
  const setView = (next: View) => {
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set("tab", next);
        return n;
      },
      { replace: true },
    );
  };

  const [cat, setCat] = useState<TaskCategory | "all">("all");
  const [sort, setSort] = useState<Sort>("due");
  const [q, setQ] = useState("");

  // Unify Tasks + dated Agenda items (events, reminders, bills, planned purchases, savings targets)
  const unified = useMemo<UnifiedEntry[]>(() => {
    const out: UnifiedEntry[] = [];

    s.tasks.forEach((t) => {
      const m = TASK_CATS[t.category];
      const rem = resolveTaskReminder(t, s.settings.alarms);
      const alarmBadge =
        t.dueTime && rem.enabled
          ? rem.minutesBefore.length
            ? `Alarm · ${rem.minutesBefore.slice(0, 2).map(formatShortOffset).join(", ")}`
            : "Alarm at time"
          : undefined;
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
        alarmBadge,
      });
    });

    s.events.forEach((e) => {
      const m = EVENT_CATS[e.category];
      const past = e.date < today;
      const rem = resolveEventReminder(e, s.settings.alarms);
      const alarmBadge =
        !e.allDay && e.startTime && rem.enabled
          ? rem.minutesBefore.length
            ? `Alarm · ${rem.minutesBefore.slice(0, 2).map(formatShortOffset).join(", ")}`
            : "Alarm at time"
          : undefined;
      out.push({
        id: "e_" + e.id,
        refId: e.id,
        kind: "event",
        title: e.title,
        description: [e.location, e.notes].filter(Boolean).join(" · ") || undefined,
        date: e.date,
        time: e.allDay ? undefined : e.startTime,
        endTime: e.allDay ? undefined : e.endTime,
        category: EVENT_TO_TASK_CAT[e.category],
        completed: past,
        completedSortKey: e.date,
        createdAt: `${e.date}T00:00:00.000Z`,
        color: m.color,
        icon: m.icon,
        badgeLabel: `Event · ${m.label}`,
        alarmBadge,
      });
    });

    s.reminders.forEach((r) => {
      const m = REMINDER_CATS[r.category];
      out.push({
        id: "r_" + r.id,
        refId: r.id,
        kind: "reminder",
        title: r.title,
        description: r.notes,
        date: r.date,
        time: r.time,
        category: REMINDER_TO_TASK_CAT[r.category],
        completed: r.done,
        completedSortKey: r.date,
        createdAt: `${r.date}T00:00:00.000Z`,
        color: m.color,
        icon: m.icon,
        badgeLabel: `Reminder · ${m.label}`,
        repeatLabel: r.repeat !== "none" ? (r.repeat === "yearly" ? "Yearly" : "Monthly") : undefined,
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
  }, [s.tasks, s.events, s.reminders, s.bills, s.wishlist, s.savings, today]);

  const counts = useMemo(
    () => ({
      today: unified.filter((e) => !e.completed && !!e.date && e.date <= today).length,
      upcoming: unified.filter((e) => !e.completed && !!e.date && e.date > today).length,
      all: unified.filter((e) => !e.completed).length,
      completed: unified.filter((e) => e.completed).length,
    }),
    [unified, today],
  );

  // One rule per filter, shared by the list and the dropdown counts so the two always agree.
  // A completed task leaves the active views at once and is listed only under Completed.
  // Other kinds keep their earlier behavior.
  const inView = (e: UnifiedEntry, v: View) => {
    if (v === "today") return !!e.date && e.date <= today && !e.completed;
    if (v === "upcoming") return !e.completed && !!e.date && e.date > today;
    if (v === "completed") return e.completed;
    if (e.kind === "task") return !e.completed;
    return true;
  };
  const inCat = (e: UnifiedEntry, c: TaskCategory | "all") => c === "all" || e.category === c;
  const qq = q.trim().toLowerCase();
  const inSearch = (e: UnifiedEntry) => !qq || `${e.title} ${e.description ?? ""} ${e.badgeLabel}`.toLowerCase().includes(qq);
  const viewCount = (v: View) => unified.filter((e) => inView(e, v) && inCat(e, cat) && inSearch(e)).length;
  const catCount = (c: TaskCategory | "all") => unified.filter((e) => inView(e, view) && inCat(e, c) && inSearch(e)).length;

  const filtered = useMemo(() => {
    const list = unified.filter((e) => inView(e, view) && inCat(e, cat) && inSearch(e));
    const byDue = (a: UnifiedEntry, b: UnifiedEntry) => compareDeadlines({ date: a.date, time: a.time }, { date: b.date, time: b.time });
    list.sort((a, b) => {
      if (view !== "completed" && a.completed !== b.completed) return Number(a.completed) - Number(b.completed);
      if (view === "completed") return b.completedSortKey.localeCompare(a.completedSortKey);
      if (sort === "newest") return b.createdAt.localeCompare(a.createdAt) || byDue(a, b);
      if (sort === "alpha") return a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || byDue(a, b);
      return byDue(a, b) || a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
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

  const progress = todayTaskProgress(s.tasks, today);
  const doneToday = progress.done;
  const todaysTotal = progress.total;
  const completedTaskCount = s.tasks.filter((t) => t.completed).length;
  const byCat = (Object.keys(TASK_CATS) as TaskCategory[])
    .map((c) => ({ c, open: s.tasks.filter((t) => t.category === c && !t.completed).length, total: s.tasks.filter((t) => t.category === c).length }))
    .filter((x) => x.total > 0);

  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle={counts.today ? `${counts.today} for today · ${counts.upcoming} coming up` : "Nothing pressing today."}
        actions={
          <>
            <button className="btn" onClick={() => edit("event", { defaults: { date: view === "upcoming" ? addDays(today, 1) : today } })}>
              <CalendarDays size={16} /> New event
            </button>
            <button className="btn btn-primary" onClick={() => edit("task", { defaults: { dueDate: view === "upcoming" ? addDays(today, 1) : today } })}>
              <Plus size={17} /> New task
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="glass panel-pad min-h-[440px]">
          {/* Single organized filter row: Search Tasks, Status, Category, Sort By */}
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <div className="relative min-w-[200px] flex-1">
              <Search size={16} className="text-soft absolute top-1/2 left-3 -translate-y-1/2" />
              <input
                className="input !min-h-[40px] !py-1 !pl-9 text-sm"
                placeholder="Search tasks"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search tasks"
              />
            </div>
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
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              art={view === "completed" ? "target" : "note"}
              title={q || cat !== "all" ? "No tasks match" : view === "today" ? "Nothing due today" : view === "upcoming" ? "Nothing scheduled ahead" : view === "completed" ? "No finished tasks yet" : "No tasks yet"}
              body={q || cat !== "all" ? "Try a different search or filter combination." : view === "completed" ? `Ticked tasks collect here for ${COMPLETED_TASK_RETENTION_DAYS} days.` : "Add a task or scheduled activity when something comes to mind."}
              action={
                q || cat !== "all" ? (
                  <button className="btn btn-tint btn-sm" onClick={() => (setQ(""), setCat("all"))}>
                    Clear filters
                  </button>
                ) : view !== "completed" ? (
                  <button className="btn btn-tint btn-sm" onClick={() => edit("task")}>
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
                      <UnifiedTaskRow key={e.id} e={e} today={today} />
                    ))}
                  </ul>
                </div>
              ))}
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
                    <button className="w-full text-left" onClick={() => (setCat(c), setView("all"))}>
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
    </div>
  );
}
