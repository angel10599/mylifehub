import { BellRing, ChevronLeft, ChevronRight, Clock, ListTodo, MapPin, Plus, ReceiptText, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { Segmented, Switch } from "../components/ui/Controls";
import { EmptyState, IconBadge } from "../components/ui/Misc";
import { EVENT_CATS } from "../data/meta";
import { updateSettings, useAppState } from "../data/store";
import type { AppState, CalendarEvent, EventCategory } from "../data/types";
import {
  addDays,
  addMonths,
  formatDate,
  formatLong,
  formatTime,
  fromISO,
  isValidISO,
  monthLabel,
  monthMatrix,
  relativeDay,
  startOfWeek,
  todayISO,
  weekdayShort,
} from "../lib/date";
import { cx, money } from "../lib/format";

type View = "month" | "week" | "day";

interface DayItem {
  id: string;
  kind: "event" | "bill" | "task" | "reminder";
  title: string;
  time?: string;
  endTime?: string;
  color: string;
  icon?: LucideIcon;
  event?: CalendarEvent;
  sub?: string;
}

function itemsByDate(s: AppState, cats: Set<EventCategory>, extras: boolean) {
  const m = new Map<string, DayItem[]>();
  const add = (d: string, it: DayItem) => m.set(d, [...(m.get(d) ?? []), it]);
  s.events.forEach((e) => {
    if (!cats.has(e.category)) return;
    add(e.date, { id: e.id, kind: "event", title: e.title, time: e.allDay ? undefined : e.startTime, endTime: e.endTime, color: EVENT_CATS[e.category].color, event: e, sub: e.location });
  });
  s.reminders.forEach((r) => {
    if (!r.done) add(r.date, { id: "r" + r.id, kind: "reminder", title: r.title, time: r.time, color: EVENT_CATS.personal.color, icon: BellRing, sub: "Reminder" });
  });
  if (extras) {
    s.bills.forEach((b) => {
      if (!b.paidAt) add(b.dueDate, { id: "b" + b.id, kind: "bill", title: `${b.name} due`, color: EVENT_CATS.financial.color, icon: ReceiptText, sub: money(b.amount) });
    });
    s.tasks.forEach((t) => {
      if (t.dueDate && !t.completed) add(t.dueDate, { id: "t" + t.id, kind: "task", title: t.title, color: "#9a93b0", icon: ListTodo, sub: "Task" });
    });
  }
  m.forEach((list) => list.sort((a, b) => Number(a.kind !== "event") - Number(b.kind !== "event") || (a.time ?? "00").localeCompare(b.time ?? "00")));
  return m;
}

function Chip({ it, compact, onClick }: { it: DayItem; compact?: boolean; onClick?: () => void }) {
  const Icon = it.icon;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      className={cx("flex w-full min-w-0 items-center gap-1 rounded-[6px] px-1.5 text-left text-[0.72rem] leading-[1.55] font-medium transition-transform hover:scale-[1.02]", it.kind !== "event" && "border border-dashed")}
      style={{
        background: it.kind === "event" ? `color-mix(in srgb, ${it.color} 20%, var(--c-glass))` : "transparent",
        borderColor: `color-mix(in srgb, ${it.color} 50%, transparent)`,
        color: `color-mix(in srgb, ${it.color} 45%, var(--c-text))`,
        boxShadow: it.kind === "event" ? `inset 2px 0 0 ${it.color}` : undefined,
      }}
      title={it.title}
    >
      {Icon && <Icon size={11} className="flex-none" />}
      {!compact && it.time && <span className="num flex-none opacity-75">{formatTime(it.time).replace(/\s?[AP]M/i, "")}</span>}
      <span className="truncate">{it.title}</span>
    </button>
  );
}

export function CalendarView() {
  const s = useAppState();
  const edit = useEditor();
  const [params, setParams] = useSearchParams();
  const today = todayISO();
  const initial = params.get("date");
  const [selected, setSelected] = useState(initial && isValidISO(initial) ? initial : today);
  const [cursor, setCursor] = useState(selected);
  const [view, setView] = useState<View>("month");
  const [dir, setDir] = useState(1);
  const [cats, setCats] = useState<Set<EventCategory>>(new Set(Object.keys(EVENT_CATS) as EventCategory[]));
  const extras = s.settings.showCalendarExtras;

  useEffect(() => {
    const d = params.get("date");
    if (d && isValidISO(d)) {
      setSelected(d);
      setCursor(d);
    }
  }, [params]);

  const byDate = useMemo(() => itemsByDate(s, cats, extras), [s, cats, extras]);
  const weekStart = s.settings.weekStart;

  const step = (n: number) => {
    setDir(n);
    if (view === "month") setCursor((c) => addMonths(c, n));
    else if (view === "week") {
      setCursor((c) => addDays(c, 7 * n));
      setSelected((c) => addDays(c, 7 * n));
    } else {
      setCursor((c) => addDays(c, n));
      setSelected((c) => addDays(c, n));
    }
  };
  const goToday = () => {
    setDir(today > cursor ? 1 : -1);
    setCursor(today);
    setSelected(today);
    setParams(
      (p) => {
        p.delete("date");
        return p;
      },
      { replace: true },
    );
  };
  const select = (d: string) => {
    setSelected(d);
    if (view === "month" && d.slice(0, 7) !== cursor.slice(0, 7)) {
      setDir(d > cursor ? 1 : -1);
      setCursor(d);
    }
  };
  const openItem = (it: DayItem) => {
    if (it.kind === "event" && it.event) edit("event", { item: it.event });
    else if (it.kind === "bill") {
      const b = s.bills.find((x) => "b" + x.id === it.id);
      if (b) edit("bill", { item: b });
    } else if (it.kind === "task") {
      const t = s.tasks.find((x) => "t" + x.id === it.id);
      if (t) edit("task", { item: t });
    } else {
      const r = s.reminders.find((x) => "r" + x.id === it.id);
      if (r) edit("reminder", { item: r });
    }
  };

  const title =
    view === "month"
      ? monthLabel(cursor)
      : view === "week"
        ? (() => {
            const a = startOfWeek(cursor, weekStart);
            const b = addDays(a, 6);
            return `${formatDate(a)} – ${formatDate(b, a.slice(0, 7) === b.slice(0, 7) ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
          })()
        : formatLong(cursor);

  const weekdays = Array.from({ length: 7 }, (_, i) => weekdayShort(addDays(startOfWeek(today, weekStart), i)));
  const selItems = byDate.get(selected) ?? [];

  return (
    <div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="glass panel-pad overflow-hidden">
          {/* toolbar */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <button className="btn btn-ghost btn-icon btn-sm" onClick={() => step(-1)} aria-label="Previous">
                <ChevronLeft size={18} />
              </button>
              <button className="btn btn-ghost btn-icon btn-sm" onClick={() => step(1)} aria-label="Next">
                <ChevronRight size={18} />
              </button>
            </div>
            <h2 className="font-display min-w-0 flex-1 text-[1.45rem] leading-tight font-semibold" aria-live="polite" style={{ fontVariationSettings: '"SOFT" 100, "WONK" 1' }}>
              {title}
            </h2>
            <Segmented
              value={view}
              onChange={(v) => {
                setView(v);
                setCursor(selected);
              }}
              ariaLabel="Calendar view"
              leadingAction={{ label: "Today", title: "Jump to today", onClick: goToday }}
              options={[
                { value: "month", label: "Month" },
                { value: "week", label: "Week" },
                { value: "day", label: "Day" },
              ]}
            />
          </div>

          {/* legend doubles as a filter */}
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            {(Object.keys(EVENT_CATS) as EventCategory[]).map((c) => (
              <button
                key={c}
                className="chip !min-h-[30px] text-[0.78rem]"
                aria-pressed={cats.has(c)}
                style={{ ["--tag" as string]: EVENT_CATS[c].color }}
                onClick={() =>
                  setCats((prev) => {
                    const n = new Set(prev);
                    if (n.has(c)) n.delete(c);
                    else n.add(c);
                    return n;
                  })
                }
              >
                <span className="dot" style={{ opacity: cats.has(c) ? 1 : 0.35 }} />
                {EVENT_CATS[c].label}
              </button>
            ))}
            <label className="text-soft ml-auto flex flex-none items-center gap-2 pt-1 pl-3 text-[0.8rem]">
              Bills & tasks
              <Switch checked={extras} onChange={(v) => updateSettings({ showCalendarExtras: v })} label="Show bills and tasks" />
            </label>
          </div>

          <div key={view + cursor.slice(0, view === "month" ? 7 : 10)} className="swap-enter" style={{ ["--sx" as string]: `${dir * 18}px` }}>
            {view === "month" && (
              <div>
                <div className="mb-1 grid grid-cols-7 gap-1">
                  {weekdays.map((w) => (
                    <p key={w} className="text-soft py-1 text-center text-[0.75rem] font-semibold">
                      {w}
                    </p>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1" role="grid" aria-label={monthLabel(cursor)}>
                  {monthMatrix(cursor, weekStart)
                    .flat()
                    .map((d) => {
                      const list = byDate.get(d) ?? [];
                      const inMonth = d.slice(0, 7) === cursor.slice(0, 7);
                      const isToday = d === today;
                      return (
                        <div
                          key={d}
                          role="gridcell"
                          tabIndex={0}
                          aria-selected={d === selected}
                          aria-label={`${formatLong(d)}${list.length ? `, ${list.length} items` : ""}`}
                          className={cx("cal-cell flex min-h-[64px] cursor-pointer flex-col gap-1 rounded-[var(--r-sm)] p-1.5 outline-none sm:min-h-[104px]", !inMonth && "opacity-40")}
                          onClick={() => select(d)}
                          onDoubleClick={() => edit("event", { defaults: { date: d } })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") select(d);
                            const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
                            if (moves[e.key]) {
                              e.preventDefault();
                              const n = addDays(d, moves[e.key]);
                              select(n);
                              window.setTimeout(() => document.querySelector<HTMLElement>(`[aria-label^="${formatLong(n)}"]`)?.focus(), 30);
                            }
                          }}
                        >
                          <span className={cx("num grid size-7 place-items-center self-start rounded-full text-[0.85rem] font-semibold", isToday && "cal-today-num")}>{fromISO(d).getDate()}</span>
                          <div className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                            {list.slice(0, 3).map((it) => (
                              <Chip key={it.id} it={it} compact onClick={() => openItem(it)} />
                            ))}
                            {list.length > 3 && <span className="text-soft px-1 text-[0.7rem]">+{list.length - 3} more</span>}
                          </div>
                          {list.length > 0 && (
                            <div className="flex flex-wrap gap-0.5 sm:hidden">
                              {list.slice(0, 4).map((it) => (
                                <span key={it.id} className="size-1.5 rounded-full" style={{ background: it.color }} />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {view === "week" && (
              <div className="grid gap-2 md:grid-cols-7">
                {Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor, weekStart), i)).map((d) => {
                  const list = byDate.get(d) ?? [];
                  return (
                    <div
                      key={d}
                      className="cal-cell flex min-h-[90px] flex-col gap-1.5 rounded-[var(--r-sm)] p-2 md:min-h-[360px]"
                      aria-selected={d === selected}
                      onClick={() => setSelected(d)}
                      onDoubleClick={() => edit("event", { defaults: { date: d } })}
                    >
                      <div className="flex items-center gap-2 md:flex-col md:items-start md:gap-0">
                        <span className="text-soft text-[0.75rem] font-semibold">{weekdayShort(d)}</span>
                        <span className={cx("num grid size-8 place-items-center rounded-full text-[1rem] font-semibold", d === today && "cal-today-num")}>{fromISO(d).getDate()}</span>
                      </div>
                      {list.map((it) => (
                        <button
                          key={it.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            openItem(it);
                          }}
                          className={cx("rounded-[8px] px-2 py-1.5 text-left text-[0.74rem] transition-transform hover:scale-[1.02]", it.kind !== "event" && "border border-dashed")}
                          style={{ background: it.kind === "event" ? `color-mix(in srgb, ${it.color} 18%, var(--c-glass))` : "transparent", borderColor: `color-mix(in srgb, ${it.color} 50%, transparent)`, boxShadow: it.kind === "event" ? `inset 3px 0 0 ${it.color}` : undefined }}
                        >
                          <span className="line-clamp-2 block leading-snug font-semibold" title={it.title}>
                            {it.title}
                          </span>
                          <span className="text-soft block text-[0.7rem]">{it.time ? `${formatTime(it.time)}${it.endTime ? `–${formatTime(it.endTime)}` : ""}` : it.kind === "event" ? "All day" : it.sub}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            {view === "day" && (
              <DayTimeline date={cursor} items={byDate.get(cursor) ?? []} onOpen={openItem} onNew={(time) => edit("event", { defaults: { date: cursor, startTime: time, endTime: `${String(Math.min(23, Number(time.slice(0, 2)) + 1)).padStart(2, "0")}:00` } })} />
            )}
          </div>
        </section>

        <aside className="grid gap-4">
          <section className="glass panel-pad">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <p className="text-soft text-sm">{relativeDay(selected, today)}</p>
                <p className="h-section">{formatLong(selected)}</p>
              </div>
              <button className="btn btn-tint btn-icon btn-sm" aria-label="Add event on this day" data-tip="Add event" onClick={() => edit("event", { defaults: { date: selected } })}>
                <Plus size={16} />
              </button>
            </div>
            <div key={selected} className="swap-enter">
              {selItems.length === 0 ? (
                <EmptyState art="calendar" compact title="A free day" body="Double-click a date to add an event." />
              ) : (
                <ul className="grid gap-2">
                  {selItems.map((it) => (
                    <li key={it.id}>
                      <button className="list-row flex w-full items-start gap-3 rounded-[var(--r-sm)] p-2 text-left" onClick={() => openItem(it)}>
                        <IconBadge icon={it.icon ?? (it.event ? EVENT_CATS[it.event.category].icon : Clock)} color={it.color} size={34} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{it.title}</span>
                          <span className="text-soft flex flex-wrap items-center gap-x-2 text-[0.78rem]">
                            {it.time ? (
                              <span className="flex items-center gap-1">
                                <Clock size={11} /> {formatTime(it.time)}
                                {it.endTime ? `–${formatTime(it.endTime)}` : ""}
                              </span>
                            ) : it.kind === "event" ? (
                              "All day"
                            ) : null}
                            {it.sub && (
                              <span className="flex items-center gap-1">
                                {it.kind === "event" && <MapPin size={11} />} {it.sub}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

function DayTimeline({ date, items, onOpen, onNew }: { date: string; items: DayItem[]; onOpen: (it: DayItem) => void; onNew: (time: string) => void }) {
  const START = 6;
  const END = 24;
  const HOUR = 52;
  const allDay = items.filter((i) => !i.time);
  const timed = items.filter((i) => i.time);
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const isToday = date === todayISO();
  return (
    <div>
      {allDay.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          <span className="text-soft mr-1 self-center text-[0.75rem] font-semibold">All day</span>
          {allDay.map((it) => (
            <div key={it.id} className="max-w-[240px]">
              <Chip it={it} onClick={() => onOpen(it)} />
            </div>
          ))}
        </div>
      )}
      <div className="relative max-h-[560px] overflow-y-auto pr-1">
        <div className="relative" style={{ height: (END - START) * HOUR }}>
          {Array.from({ length: END - START }, (_, i) => (
            <button
              key={i}
              className="group absolute right-0 left-0 flex border-t border-[var(--line)] text-left"
              style={{ top: i * HOUR, height: HOUR }}
              onClick={() => onNew(`${String(START + i).padStart(2, "0")}:00`)}
              aria-label={`Add event at ${formatTime(`${String(START + i).padStart(2, "0")}:00`)}`}
            >
              <span className="text-soft num w-14 flex-none -translate-y-2 pr-2 text-right text-[0.7rem]">{formatTime(`${String(START + i).padStart(2, "0")}:00`)}</span>
              <span className="flex-1 rounded-[6px] opacity-0 transition-opacity group-hover:bg-[var(--tint)] group-hover:opacity-100" />
            </button>
          ))}
          {isToday && nowMin >= START * 60 && (
            <div className="pointer-events-none absolute right-0 left-14 z-[2] flex items-center" style={{ top: ((nowMin - START * 60) / 60) * HOUR }}>
              <span className="size-2.5 -translate-x-1 rounded-full bg-[var(--c-secondary)]" />
              <span className="h-[2px] flex-1 bg-[var(--c-secondary)]" />
            </div>
          )}
          {timed.map((it, i) => {
            const start = Math.max(START * 60, toMin(it.time!));
            const end = it.endTime ? toMin(it.endTime) : start + 45;
            const top = ((start - START * 60) / 60) * HOUR;
            const h = Math.max(30, ((end - start) / 60) * HOUR - 4);
            const overlapIndex = timed.slice(0, i).filter((o) => toMin(o.time!) < end && (o.endTime ? toMin(o.endTime) : toMin(o.time!) + 45) > start).length;
            return (
              <button
                key={it.id}
                onClick={() => onOpen(it)}
                className="absolute z-[1] overflow-hidden rounded-[10px] px-2.5 py-1.5 text-left text-[0.8rem] transition-transform hover:scale-[1.01]"
                style={{
                  top: top + 2,
                  height: h,
                  left: `calc(3.75rem + ${overlapIndex * 12}%)`,
                  right: 4,
                  background: `color-mix(in srgb, ${it.color} 22%, var(--c-glass))`,
                  boxShadow: `inset 3px 0 0 ${it.color}, 0 6px 16px -10px ${it.color}`,
                }}
              >
                <span className="block truncate font-semibold">{it.title}</span>
                <span className="text-soft block truncate text-[0.72rem]">
                  {formatTime(it.time)}
                  {it.endTime ? ` – ${formatTime(it.endTime)}` : ""}
                  {it.sub ? ` · ${it.sub}` : ""}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
