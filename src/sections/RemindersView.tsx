import { BellRing, Check, Ellipsis, Info, Pencil, Plus, Repeat, RotateCcw, Trash } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { Star } from "../components/illustrations/Shapes";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { EmptyState, ExpandableText, IconBadge, Tag } from "../components/ui/Misc";
import { Menu, Select } from "../components/ui/Overlay";
import { REMINDER_CATS } from "../data/meta";
import { ACTION_LABEL, ALL_LABEL, LIST_STATUS_LABEL, completionLabel, metaOptions, withAll, withCounts } from "../data/options";
import { nextTrigger, offsetLabel, reminderTriggers } from "../data/selectors";
import { patch, remove, useAppState } from "../data/store";
import type { Reminder, ReminderCategory } from "../data/types";
import { addDays, compareDeadlines, daysUntil, formatDate, formatLong, formatTime, fromISO, relativeDay, todayISO } from "../lib/date";
import { cx } from "../lib/format";

export function ReminderCard({ r, today }: { r: Reminder; today: string }) {
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const m = REMINDER_CATS[r.category];
  const n = daysUntil(r.date, today);
  const overdue = !r.done && n < 0;
  const next = nextTrigger(r, today);
  return (
    <li className={cx("glass-soft row-enter group relative flex items-start gap-3 !rounded-[var(--r-md)] p-3.5 transition-transform duration-300 hover:-translate-y-0.5", r.done && "opacity-60")}>
      <div
        className="flex w-[58px] flex-none flex-col items-center justify-center rounded-[var(--r-sm)] py-2 text-center"
        style={{ background: overdue ? "color-mix(in srgb, #d9574f 16%, var(--c-glass))" : `color-mix(in srgb, ${m.color} 16%, var(--c-glass))` }}
      >
        <span className={cx("num text-[1.5rem] leading-none font-semibold", overdue && "text-[#d0475a]")}>
          {r.done ? "✓" : n <= 0 ? "!" : n}
        </span>
        <span className={cx("mt-0.5 text-[0.66rem] font-semibold", overdue ? "text-[#d0475a]" : "text-soft")}>
          {r.done ? "done" : overdue ? "overdue" : n === 0 ? "today" : n === 1 ? "day" : "days"}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <button className="block w-full text-left" onClick={() => edit("reminder", { item: r })}>
          <span className={cx("block break-words font-semibold leading-snug", r.done && "done-text")}>{r.title}</span>
          <span className="text-soft mt-0.5 block text-[0.8rem]">
            {overdue && <span className="font-medium text-[#c0444b]">Overdue · </span>}
            {formatDate(r.date, { weekday: "short", month: "short", day: "numeric", year: fromISO(r.date).getFullYear() !== fromISO(today).getFullYear() ? "numeric" : undefined })}
            {r.time ? ` · ${formatTime(r.time)}` : ""}
          </span>
        </button>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <Tag color={m.color} icon={m.icon}>
            {m.label}
          </Tag>
          {r.repeat !== "none" && (
            <Tag color="#9a93b0" icon={Repeat}>
              {r.repeat === "yearly" ? "Yearly" : "Monthly"}
            </Tag>
          )}
          {!r.done && next && (
            <Tag color="var(--c-primary)" icon={BellRing}>
              Next heads-up {next === today ? "today" : formatDate(next)}
            </Tag>
          )}
        </div>
        {r.notes && <ExpandableText text={r.notes} lines={2} className="text-soft mt-1.5 text-[0.8rem] leading-relaxed" />}
      </div>
      <div className="flex flex-none flex-col items-end gap-1">
        <Menu
          label={`Actions for ${r.title}`}
          trigger={(p) => (
            <button {...p} className="btn btn-ghost btn-icon btn-sm">
              <Ellipsis size={16} />
            </button>
          )}
          items={[
            {
              label: completionLabel("reminder", r.done),
              icon: r.done ? RotateCcw : Check,
              onSelect: () => {
                patch("reminders", r.id, { done: !r.done });
                toast({ title: r.done ? "Reminder reopened" : "Reminder done", body: r.title });
              },
            },
            { label: ACTION_LABEL.edit, icon: Pencil, onSelect: () => edit("reminder", { item: r }) },
            {
              label: ACTION_LABEL.delete,
              icon: Trash,
              danger: true,
              onSelect: async () => {
                if (await confirm({ title: "Are you sure you want to delete this reminder?", body: `You won't get heads-ups for "${r.title}" anymore.`, confirmLabel: "Delete Reminder" })) {
                  remove("reminders", r.id);
                  toast({ title: "Reminder deleted", tone: "info" });
                }
              },
            },
          ]}
        />
      </div>
    </li>
  );
}

type StatusTab = "upcoming" | "done" | "all";

export function RemindersView() {
  const s = useAppState();
  const edit = useEditor();
  const today = todayISO();
  const [tab, setTab] = useState<StatusTab>("upcoming");
  const [cat, setCat] = useState<ReminderCategory | "all">("all");

  // Shared by the list and the dropdown counts so the two always agree
  const inTab = (r: Reminder, t: StatusTab) => (t === "upcoming" ? !r.done : t === "done" ? r.done : true);
  const inCat = (r: Reminder, c: ReminderCategory | "all") => c === "all" || r.category === c;
  const tabCount = (t: StatusTab) => s.reminders.filter((r) => inTab(r, t) && inCat(r, cat)).length;
  const catCount = (c: ReminderCategory | "all") => s.reminders.filter((r) => inTab(r, tab) && inCat(r, c)).length;

  const list = useMemo(
    () =>
      s.reminders
        .filter((r) => inTab(r, tab) && inCat(r, cat))
        .sort((a, b) => {
          if (tab === "all" && a.done !== b.done) return Number(a.done) - Number(b.done);
          if (tab === "done" || (a.done && b.done)) return b.date.localeCompare(a.date);
          return compareDeadlines({ date: a.date, time: a.time }, { date: b.date, time: b.time });
        }),
    [s.reminders, tab, cat],
  );

  // Heads-up timeline: every trigger in the next 30 days
  const timeline = useMemo(() => {
    const end = addDays(today, 30);
    const m = new Map<string, { r: Reminder; offset: number | null }[]>();
    s.reminders
      .filter((r) => !r.done && r.date >= today)
      .forEach((r) => {
        reminderTriggers(r).forEach((d) => {
          if (d < today || d > end || d > r.date) return;
          const off = daysUntil(r.date, d);
          const isCustom = r.customDates.includes(d) && !r.offsets.includes(off);
          m.set(d, [...(m.get(d) ?? []), { r, offset: isCustom ? null : off }]);
        });
      });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [s.reminders, today]);

  const counts = {
    week: s.reminders.filter((r) => !r.done && daysUntil(r.date, today) >= 0 && daysUntil(r.date, today) <= 7).length,
    today: timeline.find(([d]) => d === today)?.[1].length ?? 0,
  };

  return (
    <div>

      <div className="glass-soft mb-4 flex items-start gap-3 !rounded-[var(--r-md)] p-3.5 text-[0.85rem]">
        <Info size={17} className="mt-0.5 flex-none text-primary" />
        <p className="measure">
          Heads-ups appear inside MyLifeHub — in the notification bell and as a note when you open the app. Phone and email alerts aren't connected yet.
        </p>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        <section className="glass panel-pad relative overflow-hidden lg:sticky lg:top-24">
          <Star size={40} className="absolute -top-2 right-6 rotate-12 opacity-40" />
          <p className="h-section">Heads-up timeline</p>
          <p className="text-soft mb-4 text-sm">
            {counts.today ? `${counts.today} heads-up today · ` : ""}
            {counts.week} {counts.week === 1 ? "thing" : "things"} happening this week
          </p>
          {timeline.length === 0 ? (
            <EmptyState art="envelope" compact title="No heads-ups in the next 30 days" />
          ) : (
            <ol className="spine grid max-h-[620px] gap-4 overflow-y-auto pr-1" style={{ ["--spine-x" as string]: "7px" }}>
              {timeline.map(([d, entries]) => (
                <li key={d} className="relative pl-7">
                  <span className={cx("absolute top-1 left-0 size-4 rounded-full border-[3px] border-[var(--c-glass)]", d === today ? "bg-[var(--c-secondary)]" : "bg-[var(--c-primary)]")} style={{ boxShadow: d === today ? "0 0 0 4px color-mix(in srgb, var(--c-secondary) 25%, transparent)" : undefined }} />
                  <p className={cx("text-[0.8rem] font-semibold", d === today ? "text-ink" : "text-soft")}>
                    {relativeDay(d, today)} · {formatDate(d, { weekday: "short", month: "short", day: "numeric" })}
                  </p>
                  <ul className="mt-1.5 grid gap-1.5">
                    {entries.map(({ r, offset }) => {
                      const m = REMINDER_CATS[r.category];
                      return (
                        <li key={r.id}>
                          <button className="list-row flex w-full items-center gap-2.5 rounded-[var(--r-xs)] p-1.5 text-left" onClick={() => edit("reminder", { item: r })}>
                            <IconBadge icon={m.icon} color={m.color} size={30} />
                            <span className="min-w-0">
                              <span className="block break-words text-[0.88rem] leading-snug font-medium">{r.title}</span>
                              <span className="text-soft block text-[0.74rem]">{offset === null ? `Custom heads-up · on ${formatDate(r.date)}` : offset === 0 ? "It's today" : `${offsetLabel(offset)} · ${formatDate(r.date)}`}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="glass panel-pad">
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <div className="filter-select">
              <Select<StatusTab>
                compact
                value={tab}
                onChange={setTab}
                ariaLabel="Status"
                options={withCounts<StatusTab>(
                  [
                    { value: "all", label: ALL_LABEL.statuses },
                    { value: "upcoming", label: LIST_STATUS_LABEL.active },
                    { value: "done", label: LIST_STATUS_LABEL.completed },
                  ],
                  tabCount,
                )}
              />
            </div>
            <div className="filter-select">
              <Select<ReminderCategory | "all">
                compact
                value={cat}
                onChange={setCat}
                ariaLabel="Category"
                options={withCounts(withAll(ALL_LABEL.categories, metaOptions(REMINDER_CATS)), catCount)}
              />
            </div>
          </div>
          {list.length === 0 ? (
            <EmptyState
              art="envelope"
              title={tab === "done" ? "Nothing finished yet" : "No reminders here"}
              body={tab === "upcoming" ? "Birthdays, sales, deadlines — set a heads-up and let it come to you." : undefined}
              action={
                tab !== "done" && (
                  <button className="btn btn-tint btn-sm" onClick={() => edit("reminder")}>
                    <Plus size={14} /> New reminder
                  </button>
                )
              }
            />
          ) : (
            <ul className="grid gap-2.5 xl:grid-cols-2">
              {list.map((r) => (
                <ReminderCard key={r.id} r={r} today={today} />
              ))}
            </ul>
          )}
          {tab === "upcoming" && list.length > 0 && <p className="text-soft mt-4 text-center text-xs">Next on the list: {formatLong(list[0].date)}</p>}
        </section>
      </div>
    </div>
  );
}
