import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  Check,
  Clock,
  Eye,
  EyeOff,
  GripVertical,
  LayoutGrid,
  ListTodo,
  PenLine,
  ReceiptText,
  RotateCcw,
  Shuffle,
  Sparkles,
  TriangleExclamationPoint,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import cloudSticker from "../../IMAGE/STICKER BACKGROUND/new/mylifehub_cloud.png";
import moonSticker from "../../IMAGE/STICKER BACKGROUND/new/mylifehub_moon.png";
import sunSticker from "../../IMAGE/STICKER BACKGROUND/new/mylifehub_sun.png";
import { useEditor } from "../components/forms/EditorContext";
import { Flower, MoodFace, Sparkle } from "../components/illustrations/Shapes";
import { Checkbox } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { RESET_LAYOUT_QUESTION } from "../components/ui/confirmations";
import { EmptyState, IconBadge, SoftImage, Tag } from "../components/ui/Misc";
import { Jar, ProgressBar, ProgressRing } from "../components/ui/Progress";
import { Countdown, WishArt } from "../components/widgets/shared";
import { agendaItems, type AgendaItem } from "../data/agenda";
import { DEFAULT_WIDGETS } from "../data/mock";
import { BILL_CATS, GOAL_CATS, MOODS, PRIORITY, TASK_CATS } from "../data/meta";
import { financeSummary, goalProgress, savingsProgress } from "../data/selectors";
import { patch, payBill, reopenBill, savedAmount, setTaskCompleted, toggleTask, updateSettings, useAppState } from "../data/store";
import { todayTaskProgress } from "../data/taskLifecycle";
import type { Mood, WidgetId } from "../data/types";
import { addDays, compareDeadlines, dayOfYear, daysUntil, formatDate, formatTime, fromISO, isDaytimeHour, relativeDay, timeOfDay, toISO, todayISO } from "../lib/date";
import { cx, money } from "../lib/format";
import { BudgetMeter } from "../sections/MoneyOverview";
import { resolveMode } from "../theme/applyTheme";

const QUOTES = [
  "Small steps still count as moving forward.",
  "You don't have to remember everything. That's what this place is for.",
  "Do one kind thing for future you today.",
  "A little saved is still saved.",
  "Rest is part of the plan, too.",
  "Write it down, then let it go.",
  "Today only needs your best, not your all.",
  "Your pace is a good pace.",
  "Make room for the things that make you glad.",
  "One page, one day, one thing at a time.",
  "Finished is lovely. Started is lovely too.",
  "Plan gently. Adjust freely.",
];

const WIDGET_LABEL: Record<WidgetId, string> = {
  greeting: "Today's overview",
  tasks: "Today's tasks",
  money: "Money",
  savings: "Savings jars",
  week: "This week",
  goals: "Goals",
  wishlist: "Wishlist",
  mood: "Mood check-in",
};

/**
 * Reveals below-the-fold widgets once as they enter the viewport.
 * Above-the-fold cards (index < 3) and reduced-motion views stay immediately visible.
 */
function useRevealOnce(eager: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(eager);

  useEffect(() => {
    if (eager || shown) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
    if (reduced) {
      setShown(true);
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.96) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.04 },
    );
    io.observe(el);
    // Safety fallback so scrolled content never remains hidden
    const fallback = window.setTimeout(() => setShown(true), 1200);
    return () => {
      io.disconnect();
      window.clearTimeout(fallback);
    };
  }, [eager, shown]);

  return { ref, shown };
}

function Panel({
  title,
  subtitle,
  action,
  children,
  className,
  art,
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  art?: ReactNode;
}) {
  return (
    <section className={cx("glass sheen panel-pad home-panel flex h-full flex-col", className)}>
      {title && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="h-section flex items-center gap-2">
              {title}
              {art}
            </h2>
            {subtitle && <p className="text-soft mt-1 text-[0.82rem]">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

function SeeAll({ to, label = "See all" }: { to: string; label?: string }) {
  return (
    <Link to={to} className="btn btn-ghost btn-sm text-soft group -mr-1.5 flex-none">
      {label} <ArrowRight size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" />
    </Link>
  );
}

/* ------------------------------------------------------------------ */
/* 1. Living Sky Greeting Hero                                         */
/* ------------------------------------------------------------------ */

const defaultGetNow = () => new Date();

/** Tracks the user's local device clock and ticks cleanly on every minute boundary without reload. */
export function useLocalClock(getNow: () => Date = defaultGetNow): Date {
  const [now, setNow] = useState<Date>(() => getNow());
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      const d = getNow();
      setNow(d);
      const msToNextMinute = 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50;
      timer = window.setTimeout(schedule, msToNextMinute);
    };
    const d0 = getNow();
    timer = window.setTimeout(schedule, 60_000 - (d0.getSeconds() * 1000 + d0.getMilliseconds()) + 50);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        window.clearTimeout(timer);
        schedule();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", schedule);
    };
  }, [getNow]);
  return now;
}

export function GreetingSticker({ isDay, className }: { isDay: boolean; className?: string }) {
  return (
    <div
      className={cx("relative aspect-square select-none", className)}
      data-sticker={isDay ? "sun" : "moon"}
      aria-hidden
    >
      <div key={isDay ? "sun" : "moon"} className="home-sticker-enter size-full">
        <img
          src={isDay ? sunSticker : moonSticker}
          alt=""
          draggable={false}
          className={cx(
            "pointer-events-none size-full object-contain select-none",
            isDay ? "home-sticker-sun" : "home-sticker-moon",
          )}
        />
      </div>
    </div>
  );
}

/**
 * The greeting's cloud artwork, shown day and night beside the Sun/Moon sticker. The box keeps the
 * size and position of the earlier drawn cloud (width × 0.62), so the layout and the sway/parallax
 * animations on `home-sky-cloud-*` are unchanged; the artwork's cloud body is ~70% of the image
 * width, so the image is scaled up and centred to fill that box.
 */
function SkyCloud({ size, className }: { size: number; className?: string }) {
  const art = size / 0.7;
  return (
    <span className={cx("block select-none", className)} style={{ width: size, height: size * 0.62 }} data-cloud aria-hidden>
      <img
        src={cloudSticker}
        alt=""
        draggable={false}
        className="pointer-events-none absolute top-1/2 left-1/2 max-w-none -translate-x-1/2 -translate-y-1/2 select-none"
        style={{ width: art, height: art }}
      />
    </span>
  );
}

export function Greeting(props?: { getNow?: () => Date }) {
  const s = useAppState();
  const edit = useEditor();
  const now = useLocalClock(props?.getNow ?? defaultGetNow);

  const tod = timeOfDay(now);
  const isDay = isDaytimeHour(now);
  const today = toISO(now);
  const timeText = now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const name = s.settings.name.trim();
  const quote = QUOTES[(dayOfYear(now) + s.settings.quoteOffset) % QUOTES.length];
  const [shuffleTick, setShuffleTick] = useState(0);

  const tasksToday = s.tasks
    .filter((t) => !t.completed && t.dueDate && t.dueDate <= today)
    .sort((a, b) => compareDeadlines({ date: a.dueDate, time: a.dueTime }, { date: b.dueDate, time: b.dueTime }) || PRIORITY[a.priority].rank - PRIORITY[b.priority].rank);
  const eventsTodayList = s.events.filter((e) => e.date === today).sort((a, b) => (a.startTime ?? "99").localeCompare(b.startTime ?? "99"));
  const billsSoon = s.bills.filter((b) => !b.paidAt && daysUntil(b.dueDate, today) <= 7).length;

  const nextEvent = eventsTodayList[0];
  const topTask = tasksToday[0];

  const hello = { morning: "Good morning", afternoon: "Good afternoon", evening: "Good evening", night: "Good night" }[tod];
  const dark = resolveMode(s.settings.mode) === "dark";

  let sky = {
    morning: "linear-gradient(150deg, color-mix(in srgb, #ffe3bc 62%, var(--c-grad1)) 0%, var(--c-grad3) 76%)",
    afternoon: "linear-gradient(150deg, var(--c-grad3) 0%, color-mix(in srgb, var(--c-grad2) 72%, white) 100%)",
    evening: "linear-gradient(150deg, color-mix(in srgb, var(--c-grad2) 86%, #f7b4c8) 0%, color-mix(in srgb, var(--c-grad1) 80%, #ffd2b0) 100%)",
    night: "linear-gradient(150deg, color-mix(in srgb, var(--c-primary) 45%, #1c1838) 0%, color-mix(in srgb, var(--c-secondary) 30%, #2a2148) 100%)",
  }[tod];
  if (dark)
    sky = {
      morning: "linear-gradient(150deg, color-mix(in srgb, #ffb98a 22%, var(--c-bg1)) 0%, color-mix(in srgb, var(--c-primary) 30%, var(--c-bg2)) 100%)",
      afternoon: "linear-gradient(150deg, color-mix(in srgb, var(--c-primary) 34%, var(--c-bg1)) 0%, color-mix(in srgb, #7fb3ef 22%, var(--c-bg2)) 100%)",
      evening: "linear-gradient(150deg, color-mix(in srgb, var(--c-secondary) 30%, var(--c-bg1)) 0%, color-mix(in srgb, var(--c-primary) 28%, var(--c-bg2)) 100%)",
      night: "linear-gradient(150deg, color-mix(in srgb, var(--c-primary) 30%, #120f22) 0%, color-mix(in srgb, var(--c-secondary) 20%, #1a1530) 100%)",
    }[tod];

  const night = tod === "night" || dark;
  const subInk = night ? "text-white/80" : "text-[color-mix(in_srgb,var(--c-text)_74%,transparent)]";

  return (
    <section className="glass relative h-full overflow-hidden !border-transparent" style={{ background: sky }}>
      {/* Layered sky scene positioned in open air away from the sticker and cards */}
      <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden>
        <SkyCloud size={118} className={cx("home-sky-cloud-1 absolute bottom-5 left-[46%] -translate-x-1/2 opacity-65 max-md:hidden", dark && "!opacity-30")} />
        <SkyCloud size={76} className={cx("home-sky-cloud-2 absolute top-[48%] left-[52%] opacity-50 max-sm:top-auto max-sm:right-4 max-sm:bottom-[112px] max-sm:left-auto max-sm:opacity-45", dark && "!opacity-25")} />
        {(!isDay || night) &&
          [
            [16, 16],
            [38, 12],
            [56, 22],
            [48, 48],
            [24, 62],
          ].map(([x, y], i) => (
            <Sparkle
              key={i}
              size={8 + (i % 3) * 4}
              className="decor-piece"
              style={{ left: `${x}%`, top: `${y}%`, ["--anim" as string]: "twinkle", ["--d" as string]: `${3.2 + i * 0.8}s`, ["--o" as string]: 0.88 }}
              color="#fff6d6"
            />
          ))}
        <Flower size={24} className="absolute bottom-6 left-[34%] opacity-65 max-md:hidden" color="rgb(255 255 255 / .84)" color2="var(--c-secondary)" />
      </div>

      <div className={cx("relative z-10 grid h-full gap-4 p-5 sm:grid-cols-[1fr_auto] sm:items-stretch sm:gap-6 sm:p-7", night && "text-white")}>
        {/* Left editorial postcard column */}
        <div className="flex min-w-0 flex-col justify-between gap-5">
          <div className="max-w-[44ch]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <span
                  className={cx(
                    "glass-soft inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 !rounded-full px-3 py-1 text-[0.78rem] font-semibold",
                    night ? "!border-white/20 !bg-white/12 text-white/90" : subInk,
                  )}
                >
                  <span className="max-sm:hidden">{formatDate(today, { weekday: "long", month: "long", day: "numeric" })}</span>
                  <span className="sm:hidden">{formatDate(today, { weekday: "short", month: "short", day: "numeric" })}</span>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span aria-hidden className="opacity-45">
                      ·
                    </span>
                    <time dateTime={now.toISOString()} className="num">
                      {timeText}
                    </time>
                  </span>
                </span>
                <h1 className="font-display mt-3 text-[clamp(1.95rem,1.45rem+1.35vw,2.65rem)] leading-[1.06] font-[560] tracking-[-0.025em]" style={{ fontVariationSettings: '"SOFT" 100, "WONK" 1' }}>
                  <span className="home-line-mask">
                    <span className="home-line-inner">
                      {hello}
                      {name ? `, ${name}` : ""}
                    </span>
                  </span>
                </h1>
              </div>
              <div className="home-sky-celestial relative z-20 flex h-[126px] shrink-0 items-center sm:hidden">
                <GreetingSticker isDay={isDay} className={isDay ? "size-[104px]" : "size-[126px]"} />
              </div>
            </div>

            <div className="home-hero-fade mt-3 flex items-start gap-1.5" style={{ ["--hero-d" as string]: "140ms" }}>
              <p key={s.settings.quoteOffset} className={cx("home-quote-swap font-display text-[1.02rem] leading-snug italic", night ? "text-white/90" : "text-[color-mix(in_srgb,var(--c-text)_84%,transparent)]")}>
                “{quote}”
              </p>
              <button
                className={cx("btn btn-ghost btn-icon btn-sm -mt-0.5 flex-none transition-transform duration-300", night && "text-white hover:!bg-white/15")}
                style={{ transform: `rotate(${shuffleTick * 180}deg)` }}
                aria-label="Show another quote"
                data-tip="Another quote"
                onClick={() => {
                  setShuffleTick((n) => n + 1);
                  updateSettings({ quoteOffset: s.settings.quoteOffset + 1 });
                }}
              >
                <Shuffle size={14} />
              </button>
            </div>
          </div>

          <div className="home-hero-fade flex flex-wrap items-center gap-2" style={{ ["--hero-d" as string]: "220ms" }}>
            {nextEvent || topTask ? (
              <button
                type="button"
                onClick={() => (nextEvent ? edit("event", { item: nextEvent }) : edit("task", { item: topTask }))}
                className={cx(
                  "glass-soft group flex max-w-full items-center gap-2 !rounded-[var(--r-sm)] px-3.5 py-2 text-left text-[0.83rem] font-medium transition-all duration-200 hover:-translate-y-0.5",
                  night ? "!border-white/22 !bg-white/14 text-white hover:!bg-white/22" : "!bg-white/60 hover:!bg-white/85",
                )}
              >
                <Clock size={14} className={cx("flex-none", night ? "text-white/85" : "text-primary")} />
                <span className={cx("flex-none", night ? "text-white/75" : "text-soft")}>Next up:</span>
                <span className="min-w-0 flex-1 break-words font-semibold">{nextEvent ? nextEvent.title : topTask.title}</span>
                {nextEvent?.startTime && <span className={cx("num flex-none text-xs", night ? "text-white/80" : "text-soft")}>· {formatTime(nextEvent.startTime)}</span>}
                <ArrowRight size={13} className="flex-none opacity-60 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:opacity-100" />
              </button>
            ) : (
              <span
                className={cx(
                  "glass-soft inline-flex items-center gap-2 !rounded-[var(--r-sm)] px-3.5 py-2 text-[0.83rem] font-medium",
                  night ? "!border-white/20 !bg-white/12 text-white/85" : "text-soft",
                )}
              >
                <Sparkles size={14} className={night ? "text-white/85" : "text-primary"} />
                A clear day ahead
              </span>
            )}
          </div>
        </div>

        {/* Right column: open sky spotlight for animated Sun/Moon sticker above the frosted stamp tray */}
        <div className="home-hero-fade flex flex-col justify-between gap-4 sm:w-[228px]" style={{ ["--hero-d" as string]: "180ms" }}>
          <div className="home-sky-celestial relative z-20 hidden min-h-[214px] flex-1 place-items-center py-1 sm:grid">
            <GreetingSticker isDay={isDay} className={isDay ? "size-[152px] md:size-[166px]" : "size-[188px] md:size-[214px]"} />
          </div>

          <div
            className={cx(
              "glass-soft relative z-10 grid grid-cols-3 gap-1.5 !rounded-[var(--r-md)] p-2 sm:grid-cols-1",
              night && "!border-white/20 !bg-white/10",
            )}
          >
            {[
              { to: "/tasks", icon: ListTodo, value: tasksToday.length, label: tasksToday.length === 1 ? "Task" : "Tasks", full: tasksToday.length === 1 ? "1 task left today" : `${tasksToday.length} tasks left today` },
              { to: "/calendar", icon: CalendarDays, value: eventsTodayList.length, label: eventsTodayList.length === 1 ? "Event" : "Events", full: eventsTodayList.length === 1 ? "1 event today" : `${eventsTodayList.length} events today` },
              { to: "/money?tab=bills", icon: ReceiptText, value: billsSoon, label: billsSoon === 1 ? "Bill" : "Bills", full: billsSoon === 1 ? "1 bill this week" : `${billsSoon} bills this week` },
            ].map((x) => (
              <Link
                key={x.to}
                to={x.to}
                aria-label={x.full}
                className={cx(
                  "glass-soft group flex items-center justify-between gap-2 !rounded-[var(--r-sm)] px-2.5 py-2 transition-all duration-200 hover:-translate-y-0.5",
                  night ? "!border-white/18 !bg-white/12 text-white hover:!bg-white/22" : "!bg-white/62 hover:!bg-white/88",
                )}
              >
                <span className={cx("flex min-w-0 items-center gap-1.5 text-[0.78rem] font-medium", night ? "text-white/85" : "text-soft")}>
                  <x.icon size={13} className="flex-none transition-transform duration-200 group-hover:scale-110" />
                  <span className="truncate">{x.label}</span>
                </span>
                <span className="num text-[0.98rem] leading-none font-semibold">{x.value}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Today's Tasks                                                    */
/* ------------------------------------------------------------------ */

function TodayTasks() {
  const s = useAppState();
  const edit = useEditor();
  const toast = useToast();
  const today = todayISO();
  // Completed tasks leave this list at once (they're in Tasks › Completed) but still count
  // toward today's progress.
  const progress = todayTaskProgress(s.tasks, today);
  const tasks = progress.open.sort(
    (a, b) => compareDeadlines({ date: a.dueDate, time: a.dueTime }, { date: b.dueDate, time: b.dueTime }) || PRIORITY[a.priority].rank - PRIORITY[b.priority].rank,
  );
  const done = progress.done;
  const total = progress.total;
  const pct = total ? (done / total) * 100 : 0;
  const allDone = total > 0 && done === total;

  return (
    <Panel title="Today's tasks" action={<SeeAll to="/tasks?tab=all" label="See all" />}>
      <div className="home-subtile mb-3 flex items-center gap-3.5 px-3.5 py-2.5">
        <ProgressRing value={pct} size={56} stroke={6} color={allDone ? "#22a876" : "var(--c-primary)"} label={`${done} of ${total} done`}>
          <span className="num text-[0.95rem] font-semibold">
            {done}/{total}
          </span>
        </ProgressRing>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[0.95rem] font-semibold">
            {total === 0 ? "A clear day" : allDone ? "All done for today" : `${total - done} to go`}
            {allDone && <Sparkles size={14} className="text-[#22a876]" />}
          </p>
          <p className="text-soft text-[0.78rem]">
            {total === 0 ? "No overdue or today tasks." : allDone ? "Enjoy the rest of your day." : "Tick them off as you go."}
          </p>
        </div>
      </div>

      {tasks.length === 0 ? (
        <EmptyState art="note" compact title={allDone ? "Everything's ticked off" : "Nothing due today"} />
      ) : (
        <ul className="-mx-1.5 mb-2 grid content-start gap-0.5">
          {tasks.slice(0, 5).map((t) => {
            const overdue = !t.completed && t.dueDate! < today;
            return (
              <li key={t.id} className="list-row group flex items-start gap-2.5 rounded-[var(--r-sm)] px-1.5 py-1.5">
                <div className="pt-0.5">
                  <Checkbox
                    checked={t.completed}
                    color={TASK_CATS[t.category].color}
                    label={`Mark "${t.title}" ${t.completed ? "not done" : "done"}`}
                    onChange={() => {
                      const r = toggleTask(t.id);
                      if (!r.completed) return;
                      toast({
                        title: r.next?.dueDate ? "Nice — next one scheduled" : "Task completed",
                        body: r.next?.dueDate ? `${t.title} · ${formatDate(r.next.dueDate)}` : `${t.title} moved to Completed.`,
                        action: { label: "Undo", onClick: () => setTaskCompleted(t.id, false) },
                      });
                    }}
                  />
                </div>
                <button className="min-w-0 flex-1 text-left transition-transform duration-200 group-hover:translate-x-0.5" onClick={() => edit("task", { item: t })}>
                  <span className={cx("block break-words text-[0.91rem] leading-snug font-medium", t.completed && "done-text")}>{t.title}</span>
                  <span className="text-soft mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[0.74rem]">
                    {overdue && <span className="font-semibold text-[#d0475a]">Overdue · {formatDate(t.dueDate!)} ·</span>}
                    {t.dueTime ? `${formatTime(t.dueTime)} · ` : ""}
                    {TASK_CATS[t.category].label}
                  </span>
                </button>
                {!t.completed && t.priority === "high" && <span className="dot mt-2 flex-none" aria-label="High priority" style={{ ["--tag" as string]: PRIORITY.high.color }} />}
              </li>
            );
          })}
        </ul>
      )}

      {tasks.length > 5 && (
        <div className="mt-auto pt-2">
          <Link to="/tasks?tab=all" className="text-soft inline-block px-1 text-[0.78rem] font-medium hover:underline">
            +{tasks.length - 5} more tasks
          </Link>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Money & Upcoming Bills                                           */
/* ------------------------------------------------------------------ */

function MoneyCard() {
  const s = useAppState();
  const edit = useEditor();
  const toast = useToast();
  const today = todayISO();
  const f = useMemo(() => financeSummary(s, today), [s, today]);
  const bills = s.bills
    .filter((b) => !b.paidAt)
    .sort((a, b) => compareDeadlines({ date: a.dueDate, time: a.dueTime }, { date: b.dueDate, time: b.dueTime }))
    .slice(0, 3);
  const [payingId, setPayingId] = useState<string | null>(null);

  const handlePay = (id: string, name: string) => {
    setPayingId(id);
    window.setTimeout(() => {
      payBill(id);
      setPayingId((cur) => (cur === id ? null : cur));
      toast({ title: `${name} paid`, action: { label: "Undo", onClick: () => reopenBill(id) } });
    }, 220);
  };

  return (
    <Panel title="Money" action={<SeeAll to="/money" label="Open Money" />}>
      <div className="mb-3.5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-soft text-[0.8rem]">Spent this month</p>
          <p className="num text-[1.9rem] leading-tight font-[560]">{money(f.spent, { decimals: false })}</p>
        </div>
        <div className="text-right">
          <p className="num text-[1.05rem] font-semibold text-[color-mix(in_srgb,#1d8a62_85%,var(--c-text))]">+{money(f.savedThisMonth, { decimals: false })}</p>
          <p className="text-soft text-[0.76rem]">saved this month</p>
        </div>
      </div>

      <BudgetMeter spent={f.spent} budget={f.budget} compact />

      <div className="mt-4 flex flex-1 flex-col border-t border-[var(--line)] pt-3">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p className="text-[0.85rem] font-semibold">Upcoming bills</p>
          <Link to="/money?tab=bills" className="text-soft text-[0.76rem] hover:underline">
            {money(f.upcomingTotal, { decimals: false })} due in 30 days
          </Link>
        </div>
        {bills.length === 0 ? (
          <p className="text-soft my-auto py-3 text-sm">Every bill is paid.</p>
        ) : (
          <ul className="-mx-1.5 grid gap-0.5">
            {bills.map((b) => {
              const m = BILL_CATS[b.category];
              const isPaying = payingId === b.id;
              return (
                <li
                  key={b.id}
                  className={cx(
                    "list-row flex items-center gap-2.5 rounded-[var(--r-sm)] px-1.5 py-1.5 transition-all duration-200",
                    isPaying && "translate-x-2 opacity-0",
                  )}
                >
                  <IconBadge icon={m.icon} color={m.color} size={30} />
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => edit("bill", { item: b })}>
                    <span className="block break-words text-[0.88rem] leading-snug font-medium">{b.name}</span>
                    <span className="num text-soft block text-[0.74rem]">{money(b.amount)}</span>
                  </button>
                  <Countdown date={b.dueDate} today={today} />
                  <button
                    className="btn btn-tint btn-icon btn-sm transition-transform duration-200 hover:scale-105"
                    aria-label={`Mark ${b.name} paid`}
                    data-tip="Mark paid"
                    disabled={isPaying}
                    onClick={() => handlePay(b.id, b.name)}
                  >
                    <Check size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 5. Savings Jars                                                     */
/* ------------------------------------------------------------------ */

function SavingsJars() {
  const s = useAppState();
  const goals = [...s.savings]
    .filter((g) => !g.achieved)
    .sort((a, b) => compareDeadlines({ date: a.targetDate }, { date: b.targetDate }) || savingsProgress(b) - savingsProgress(a))
    .slice(0, 3);
  const latest = s.savings
    .flatMap((g) => g.history.filter((e) => e.amount > 0).map((e) => ({ ...e, goal: g.name })))
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];

  return (
    <Panel title="Savings jars" action={<SeeAll to="/plans?tab=savings" />}>
      {goals.length === 0 ? (
        <EmptyState art="jar" compact title="No jars yet" body="Start a jar for something you're saving toward." />
      ) : (
        <>
          <div className="grid flex-1 grid-cols-1 content-center gap-2.5 py-1 sm:grid-cols-3">
            {goals.map((g) => {
              const pct = savingsProgress(g);
              return (
                <Link
                  key={g.id}
                  to={`/plans?tab=savings&focus=${g.id}`}
                  className="home-subtile group flex items-center gap-3 px-3 py-2.5 text-left sm:flex-col sm:items-center sm:px-2 sm:py-3 sm:text-center"
                >
                  <div className="flex-none transition-transform duration-500 [transition-timing-function:var(--ease-expo)] group-hover:-translate-y-1.5 group-hover:-rotate-2">
                    <Jar value={pct} color={g.color} size={76} label={`${g.name}: ${Math.round(pct)}% saved`} />
                  </div>
                  <div className="min-w-0 flex-1 sm:flex-initial">
                    <p className="line-clamp-2 break-words text-[0.87rem] leading-snug font-semibold">{g.name}</p>
                    <p className="num text-soft text-[0.76rem]">
                      {Math.round(pct)}% · {money(Math.max(0, g.target - savedAmount(g)), { decimals: false })} left
                    </p>
                    {g.targetDate && <p className="text-soft text-[0.7rem]">by {formatDate(g.targetDate, { month: "short", year: "numeric" })}</p>}
                  </div>
                </Link>
              );
            })}
          </div>
          {latest && (
            <div className="mt-3 border-t border-[var(--line)] pt-3">
              <p className="text-soft text-[0.78rem]">
                Last added <span className="num font-semibold text-ink">{money(latest.amount, { decimals: false })}</span> to {latest.goal} {relativeDay(latest.date).toLowerCase()}
              </p>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 6. This Week (Sliding 7-day Ribbon + Smooth Agenda Transitions)     */
/* ------------------------------------------------------------------ */

function WeekPreview() {
  const s = useAppState();
  const edit = useEditor();
  const nav = useNavigate();
  const today = todayISO();
  const [day, setDay] = useState<string | null>(null);
  const items = useMemo(() => agendaItems(s, 7, today), [s, today]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i)), [today]);
  const overdue = items.filter((i) => i.overdue);
  const list = (day ? items.filter((i) => !i.overdue && i.date === day) : items.filter((i) => !i.overdue)).slice(0, day ? 20 : 12);

  // Measure sliding indicator for selected day pill
  const ribbonRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!day) {
      setThumb(null);
      return;
    }
    const measure = () => {
      const btn = ribbonRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (btn) setThumb({ left: btn.offsetLeft, width: btn.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (ribbonRef.current) ro.observe(ribbonRef.current);
    return () => ro.disconnect();
  }, [day]);

  const open = (it: AgendaItem) => {
    if (it.kind === "event") {
      const e = s.events.find((x) => x.id === it.refId);
      if (e) return edit("event", { item: e });
    }
    if (it.kind === "reminder") {
      const r = s.reminders.find((x) => x.id === it.refId);
      if (r) return edit("reminder", { item: r });
    }
    if (it.kind === "bill") {
      const b = s.bills.find((x) => x.id === it.refId);
      if (b) return edit("bill", { item: b });
    }
    if (it.kind === "task") {
      const t = s.tasks.find((x) => x.id === it.refId);
      if (t) return edit("task", { item: t });
    }
    if (it.kind === "wish") {
      const w = s.wishlist.find((x) => x.id === it.refId);
      if (w) return edit("wish", { item: w });
    }
    nav(`/plans?tab=savings&focus=${it.refId}`);
  };

  return (
    <Panel
      title="This week"
      subtitle={day ? formatDate(day, { weekday: "long", month: "short", day: "numeric" }) : `${list.length} upcoming`}
      action={<SeeAll to={day ? `/calendar?date=${day}` : "/tasks"} label={day ? "Open day" : "See all"} />}
    >
      <div ref={ribbonRef} className="home-day-track mb-3" role="group" aria-label="Pick a day">
        {thumb && <span className="home-day-thumb" style={{ left: thumb.left, width: thumb.width }} aria-hidden />}
        {days.map((d) => {
          const n = items.filter((i) => !i.overdue && i.date === d);
          const on = day === d;
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              onClick={() => setDay(on ? null : d)}
              className="relative z-[1] flex flex-col items-center gap-0.5 rounded-[var(--r-sm)] py-1.5 transition-colors hover:text-ink"
              aria-label={`${formatDate(d, { weekday: "long", month: "long", day: "numeric" })}, ${n.length} items`}
            >
              <span className="text-soft text-[0.66rem] font-semibold">{d === today ? "Today" : formatDate(d, { weekday: "short" })}</span>
              <span className={cx("num grid size-7 place-items-center rounded-full text-[0.9rem] font-semibold transition-transform duration-200", d === today && "cal-today-num", on && "scale-105")}>
                {fromISO(d).getDate()}
              </span>
              <span className="flex h-1.5 gap-0.5">
                {n.slice(0, 3).map((i) => (
                  <span key={i.id} className="size-1.5 rounded-full" style={{ background: i.color }} />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      {!day && overdue.length > 0 && (
        <Link
          to="/tasks"
          className="mb-2.5 flex items-center justify-between gap-2 rounded-[var(--r-sm)] bg-[color-mix(in_srgb,#d9574f_11%,transparent)] px-3 py-2 text-[0.82rem] font-medium text-[#c0444b] transition-colors hover:bg-[color-mix(in_srgb,#d9574f_16%,transparent)]"
        >
          <span className="flex items-center gap-2">
            <TriangleExclamationPoint size={15} />
            {overdue.length === 1 ? "1 thing is overdue" : `${overdue.length} things are overdue`}
          </span>
          <ArrowRight size={13} />
        </Link>
      )}

      {list.length === 0 ? (
        <EmptyState art="calendar" compact title={day ? "Nothing on this day" : "A clear week ahead"} />
      ) : (
        <ul key={day ?? "all"} className="home-swap-enter -mx-1.5 grid flex-1 content-start gap-0.5 overflow-y-auto pr-0.5" style={{ maxHeight: 480 }}>
          {list.map((it, i) => {
            const showDate = !day && (i === 0 || list[i - 1].date !== it.date);
            return (
              <li key={it.id}>
                {showDate && (
                  <p className={cx("px-1.5 pt-2 pb-1 text-[0.74rem] font-semibold", it.date === today ? "text-ink" : "text-soft")}>
                    {relativeDay(it.date, today)} · {formatDate(it.date, { weekday: "short", month: "short", day: "numeric" })}
                  </p>
                )}
                <button
                  type="button"
                  className="list-row group flex w-full items-center gap-2.5 rounded-[var(--r-xs)] px-1.5 py-1.5 text-left"
                  onClick={() => open(it)}
                >
                  <IconBadge icon={it.icon} color={it.color} size={28} className="transition-transform duration-200 group-hover:scale-105" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[0.87rem] leading-snug font-medium">{it.title}</span>
                    <span className="text-soft block break-words text-[0.73rem]">{[it.time && formatTime(it.time), it.detail, it.label].filter(Boolean).join(" · ")}</span>
                  </span>
                  {it.kind === "bill" && <Countdown date={it.date} today={today} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 7. Goals in Progress                                                */
/* ------------------------------------------------------------------ */

function GoalsPreview() {
  const s = useAppState();
  const today = todayISO();
  const activeGoals = useMemo(
    () =>
      s.goals
        .filter((g) => g.status === "active")
        .sort((a, b) => compareDeadlines({ date: a.targetDate }, { date: b.targetDate }) || goalProgress(b) - goalProgress(a)),
    [s.goals],
  );
  const goals = activeGoals.slice(0, 4);

  return (
    <Panel title="Goals in progress" action={<SeeAll to="/plans?tab=goals" />}>
      {goals.length === 0 ? (
        <EmptyState art="target" compact title="No active goals" />
      ) : (
        <>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {goals.map((g) => {
              const p = goalProgress(g);
              const m = GOAL_CATS[g.category];
              const nextIdx = g.milestones.findIndex((x) => !x.done);
              const next = nextIdx >= 0 ? g.milestones[nextIdx] : undefined;
              const left = g.targetDate ? daysUntil(g.targetDate, today) : null;
              const overdue = left !== null && left < 0;
              return (
                <li key={g.id}>
                  <Link to={`/plans/goals/${g.id}`} className="home-subtile group flex h-full flex-col gap-2.5 p-3.5">
                    <div className="flex items-start gap-2.5">
                      <IconBadge icon={m.icon} color={m.color} size={30} className="transition-transform duration-200 group-hover:scale-105" />
                      <p className="min-w-0 flex-1 break-words text-[0.92rem] leading-snug font-semibold">{g.title}</p>
                      <span className="num flex-none text-[0.86rem] font-semibold">{p}%</span>
                    </div>
                    {g.milestones.length > 0 ? (
                      <div className="flex items-center gap-1" aria-label={`${g.milestones.filter((x) => x.done).length} of ${g.milestones.length} milestones`}>
                        {g.milestones.map((ms, i) => (
                          <span key={ms.id} className="flex flex-1 items-center gap-1">
                            <span
                              className={cx("size-2.5 flex-none rounded-full transition-all duration-300", i === nextIdx && "home-milestone-next")}
                              style={{
                                background: ms.done ? m.color : i === nextIdx ? `color-mix(in srgb, ${m.color} 42%, var(--c-glass))` : "color-mix(in srgb, var(--c-text) 14%, transparent)",
                                ["--ms-color" as string]: m.color,
                              }}
                            />
                            {i < g.milestones.length - 1 && (
                              <span
                                className="h-[2px] flex-1 rounded transition-colors duration-300"
                                style={{ background: ms.done ? `color-mix(in srgb, ${m.color} 65%, transparent)` : "color-mix(in srgb, var(--c-text) 10%, transparent)" }}
                              />
                            )}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <ProgressBar value={p} color={m.color} thin label={`${g.title} progress`} />
                    )}
                    <div className="flex items-center justify-between gap-2 text-[0.76rem]">
                      <span className={cx("min-w-0 flex-1 break-words leading-snug", overdue ? "font-semibold text-[#c0444b]" : "text-soft")}>
                        {next
                          ? `Next: ${next.title}`
                          : g.targetDate
                            ? overdue
                              ? `Past target · ${formatDate(g.targetDate)}`
                              : left === 0
                                ? "Due today"
                                : `Target ${formatDate(g.targetDate, { month: "short", day: "numeric", year: "numeric" })}`
                            : m.label}
                      </span>
                      <ArrowRight size={12} className="text-soft flex-none opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-75" />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
          {activeGoals.length > 4 && (
            <div className="mt-2.5 pt-1">
              <Link to="/plans?tab=goals" className="text-soft inline-block text-[0.78rem] font-medium hover:underline">
                +{activeGoals.length - 4} more goals
              </Link>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 8. Wishlist Showcase                                                */
/* ------------------------------------------------------------------ */

function WishlistPreview() {
  const s = useAppState();
  const edit = useEditor();
  const today = todayISO();
  const allWanted = useMemo(
    () =>
      s.wishlist
        .filter((w) => !w.purchased)
        .sort((a, b) => compareDeadlines({ date: a.plannedDate }, { date: b.plannedDate }) || PRIORITY[a.priority].rank - PRIORITY[b.priority].rank),
    [s.wishlist],
  );
  const items = allWanted.slice(0, 8);

  return (
    <Panel title="Wishlist" subtitle={allWanted.length ? `${allWanted.length} saved for later` : undefined} action={<SeeAll to="/plans?tab=wishlist" />}>
      {items.length === 0 ? (
        <EmptyState art="bag" compact title="Your wishlist is empty" />
      ) : (
        <div className="scroll-x -mx-1 flex snap-x snap-mandatory gap-3 px-1 pb-1">
          {items.map((w) => {
            const drop = w.previousPrice && w.previousPrice > w.price ? w.previousPrice - w.price : 0;
            const n = w.plannedDate ? daysUntil(w.plannedDate, today) : null;
            const overdue = n !== null && n < 0;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => edit("wish", { item: w })}
                className="home-subtile group flex w-[184px] flex-none snap-start flex-col overflow-hidden text-left"
              >
                <div className="relative overflow-hidden">
                  <SoftImage
                    src={w.image}
                    alt={w.name}
                    className="h-[104px] transition-transform duration-500 [transition-timing-function:var(--ease-expo)] group-hover:scale-105"
                    fallback={<WishArt category={w.category} className="h-[104px] transition-transform duration-500 [transition-timing-function:var(--ease-expo)] group-hover:scale-105" />}
                  />
                  {drop > 0 && (
                    <span className="glass-strong num absolute top-2 right-2 rounded-[var(--r-xs)] px-1.5 py-0.5 text-[0.68rem] font-semibold text-[#1d8a62]">
                      −{money(drop, { decimals: false })}
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col p-3">
                  <p className="line-clamp-2 break-words text-[0.87rem] leading-snug font-semibold">{w.name}</p>
                  <div className="mt-1.5 flex items-center justify-between gap-1">
                    <span className="num font-semibold">{money(w.price, { decimals: false })}</span>
                    <Tag color={PRIORITY[w.priority].color}>{PRIORITY[w.priority].label}</Tag>
                  </div>
                  <p className={cx("mt-auto pt-1.5 text-[0.72rem]", overdue ? "font-medium text-[#c0444b]" : "text-soft")}>
                    {w.plannedDate ? (overdue ? `Past target · ${formatDate(w.plannedDate)}` : `Planned ${formatDate(w.plannedDate)}`) : "No target date"}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 9. Mood Check-in                                                    */
/* ------------------------------------------------------------------ */

function MoodCheckin() {
  const s = useAppState();
  const edit = useEditor();
  const toast = useToast();
  const today = todayISO();
  const entry = s.notes.find((n) => n.kind === "journal" && n.date === today);
  const latestJournal = s.notes.filter((n) => n.kind === "journal").sort((a, b) => b.date.localeCompare(a.date))[0];
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));

  const pick = (m: Mood) => {
    if (entry) {
      patch("notes", entry.id, { mood: m, updatedAt: new Date().toISOString() });
      toast({ title: `Feeling ${MOODS[m].label.toLowerCase()}`, body: "Saved to today's journal entry." });
    } else edit("note", { defaults: { kind: "journal", date: today, mood: m } });
  };

  return (
    <Panel title="How are you feeling?" action={<SeeAll to="/journal" label="Journal" />}>
      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr] lg:items-center">
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          {(Object.keys(MOODS) as Mood[]).map((m) => {
            const active = entry?.mood === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => pick(m)}
                aria-pressed={active}
                className={cx(
                  "group flex flex-col items-center gap-1 rounded-[var(--r-sm)] py-2.5 text-[0.72rem] transition-all duration-300 [transition-timing-function:var(--ease-expo)]",
                  active ? "bg-[var(--tint)] font-semibold shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--c-primary)_40%,transparent)]" : "opacity-80 hover:bg-[var(--tint)] hover:opacity-100",
                )}
              >
                <span className={cx("transition-transform duration-300 [transition-timing-function:var(--ease-expo)]", active ? "scale-110" : "group-hover:-translate-y-0.5 group-hover:scale-105")}>
                  <MoodFace mood={m} size={36} />
                </span>
                {MOODS[m].label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 lg:border-l lg:border-[var(--line)] lg:pl-5">
          <button
            type="button"
            onClick={() => (entry ? edit("note", { item: entry }) : latestJournal ? edit("note", { item: latestJournal }) : edit("note", { defaults: { kind: "journal", date: today } }))}
            className="home-subtile flex w-full items-center gap-2.5 px-3 py-2 text-left"
          >
            <PenLine size={14} className="text-primary flex-none" />
            <span className="min-w-0 flex-1 truncate text-[0.8rem]">
              {entry ? (
                <>
                  <span className="font-semibold">Today:</span> {entry.title || entry.body}
                </>
              ) : latestJournal ? (
                <>
                  <span className="text-soft">{relativeDay(latestJournal.date, today)}:</span> <span className="font-medium">{latestJournal.title || latestJournal.body}</span>
                </>
              ) : (
                <span className="text-soft">Pick a mood to start today’s reflection.</span>
              )}
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5" aria-label="Your moods this week">
              {week.map((d) => {
                const e = s.notes.find((n) => n.kind === "journal" && n.date === d);
                const label = formatDate(d, { weekday: "short" }) + (e?.mood ? ` · ${MOODS[e.mood].label}` : "");
                return (
                  <button
                    key={d}
                    type="button"
                    data-tip={label}
                    aria-label={label}
                    onClick={() => (e ? edit("note", { item: e }) : edit("note", { defaults: { kind: "journal", date: d } }))}
                    className="grid size-7 place-items-center rounded-full transition-transform duration-200 hover:scale-115"
                  >
                    {e?.mood ? <MoodFace mood={e.mood} size={22} /> : <span className="size-2 rounded-full bg-[color-mix(in_srgb,var(--c-text)_16%,transparent)]" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */

const WIDGETS: Record<WidgetId, () => ReactNode> = {
  greeting: Greeting,
  tasks: TodayTasks,
  money: MoneyCard,
  savings: SavingsJars,
  week: WeekPreview,
  goals: GoalsPreview,
  wishlist: WishlistPreview,
  mood: MoodCheckin,
};

function WidgetSlot({
  id,
  index,
  total,
  editing,
  dragging,
  dropTarget,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onMove,
  onHide,
}: {
  id: WidgetId;
  index: number;
  total: number;
  editing: boolean;
  dragging: boolean;
  dropTarget: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onMove: (dir: -1 | 1) => void;
  onHide: () => void;
}) {
  const W = WIDGETS[id];
  const { ref, shown } = useRevealOnce(index < 3);

  return (
    <div
      ref={ref}
      data-reveal-state={shown ? "shown" : "pending"}
      className={cx(
        `w-${id} home-reveal relative min-w-0`,
        editing && "widget-edit rounded-[var(--r)]",
        dragging && "dragging",
        dropTarget && "drop-target",
      )}
      style={{ ["--reveal-d" as string]: `${Math.min(index, 3) * 55}ms` } as CSSProperties}
      draggable={editing}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <div className={cx("h-full", editing && "pointer-events-none select-none")}>
        <W />
      </div>
      {editing && (
        <div
          className="glass-strong absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 !rounded-[var(--r-sm)] p-1 shadow-lg"
          style={{ animation: "pop-in 220ms var(--ease-expo) both" }}
        >
          <span className="flex cursor-grab items-center gap-1 px-2 text-xs font-semibold">
            <GripVertical size={14} /> {WIDGET_LABEL[id]}
          </span>
          <button className="btn btn-ghost btn-icon btn-sm" aria-label={`Move ${WIDGET_LABEL[id]} earlier`} onClick={() => onMove(-1)} disabled={index === 0}>
            <ArrowUp size={14} />
          </button>
          <button className="btn btn-ghost btn-icon btn-sm" aria-label={`Move ${WIDGET_LABEL[id]} later`} onClick={() => onMove(1)} disabled={index === total - 1}>
            <ArrowDown size={14} />
          </button>
          <button className="btn btn-ghost btn-icon btn-sm" aria-label={`Hide ${WIDGET_LABEL[id]}`} onClick={onHide}>
            <EyeOff size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

export default function Dashboard() {
  const s = useAppState();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [dragId, setDragId] = useState<WidgetId | null>(null);
  const [overId, setOverId] = useState<WidgetId | null>(null);
  const { order, hidden } = s.settings.dashboard;
  const visible = order.filter((w) => !hidden.includes(w));

  const save = (o: WidgetId[], h: WidgetId[]) => updateSettings({ dashboard: { order: o, hidden: h } });
  const move = (id: WidgetId, dir: -1 | 1) => {
    const vis = [...visible];
    const i = vis.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= vis.length) return;
    [vis[i], vis[j]] = [vis[j], vis[i]];
    save([...vis, ...order.filter((w) => hidden.includes(w))], hidden);
  };
  const dropOn = (target: WidgetId) => {
    if (!dragId || dragId === target) return;
    const o = order.filter((w) => w !== dragId);
    o.splice(o.indexOf(target), 0, dragId);
    save(o, hidden);
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-end gap-2">
        {editing && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              if (!(await confirm(RESET_LAYOUT_QUESTION))) return;
              save([...DEFAULT_WIDGETS], []);
              toast({ title: "Layout reset" });
            }}
          >
            <RotateCcw size={14} /> Reset layout
          </button>
        )}
        <button className={cx("btn btn-sm", editing ? "btn-primary" : "btn-ghost")} onClick={() => setEditing((e) => !e)} aria-pressed={editing}>
          <LayoutGrid size={14} /> {editing ? "Done arranging" : "Arrange"}
        </button>
      </div>

      {editing && (
        <div className="glass-soft mb-4 flex flex-wrap items-center gap-2 !rounded-[var(--r-md)] p-3 text-sm">
          <span className="text-soft mr-1">Drag widgets or use the arrows to reorder.</span>
          {hidden.length > 0 && <span className="font-medium">Hidden:</span>}
          {hidden.map((w) => (
            <button key={w} className="chip" onClick={() => save(order, hidden.filter((x) => x !== w))}>
              <Eye size={14} /> Show {WIDGET_LABEL[w]}
            </button>
          ))}
        </div>
      )}

      <div className="dash-grid">
        {visible.map((id, i) => (
          <WidgetSlot
            key={id}
            id={id}
            index={i}
            total={visible.length}
            editing={editing}
            dragging={dragId === id}
            dropTarget={overId === id && dragId !== id}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", id);
              setDragId(id);
            }}
            onDragOver={(e) => {
              if (!editing) return;
              e.preventDefault();
              setOverId(id);
            }}
            onDragLeave={() => setOverId((o) => (o === id ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              dropOn(id);
              setDragId(null);
              setOverId(null);
            }}
            onDragEnd={() => {
              setDragId(null);
              setOverId(null);
            }}
            onMove={(dir) => move(id, dir)}
            onHide={() => save(order, [...hidden, id])}
          />
        ))}
      </div>
      {visible.length === 0 && <EmptyState art="cloud" title="Every widget is hidden" body="Use Arrange to bring some back." />}
    </div>
  );
}
