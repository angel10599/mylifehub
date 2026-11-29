import { CalendarDays, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toggleMilestone } from "../components/forms/Editors";
import { useEditor } from "../components/forms/EditorContext";
import { Sparkle, Star } from "../components/illustrations/Shapes";
import { Checkbox, Segmented } from "../components/ui/Controls";
import { useToast } from "../components/ui/Feedback";
import { EmptyState, ExpandableText, SoftImage, Tag } from "../components/ui/Misc";
import { Select } from "../components/ui/Overlay";
import { ProgressRing } from "../components/ui/Progress";
import { GOAL_CATS, GOAL_STATUS } from "../data/meta";
import { ALL_LABEL, SORT_ICON, SORT_LABEL } from "../data/options";
import { goalProgress } from "../data/selectors";
import { useAppState } from "../data/store";
import type { Goal, GoalCategory, GoalStatus } from "../data/types";
import { compareDeadlines, daysUntil, formatDate, todayISO } from "../lib/date";
import { cx } from "../lib/format";

type GoalSort = "deadline" | "progress" | "newest";

export function GoalCover({ g, className }: { g: Goal; className?: string }) {
  const m = GOAL_CATS[g.category];
  const fallback = (
    <div className={cx("relative overflow-hidden", className)} style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${m.color} 32%, var(--c-grad1)), color-mix(in srgb, ${m.color} 14%, var(--c-grad3)))` }}>
      <m.icon size={64} strokeWidth={1.3} className="absolute -right-2 -bottom-3 rotate-[-12deg] opacity-30" style={{ color: m.color }} />
      <Sparkle size={14} className="absolute top-4 left-[38%]" color="white" />
      <Star size={12} className="absolute top-8 right-[30%] opacity-70" color="white" />
    </div>
  );
  return <SoftImage src={g.image} alt="" className={className} fallback={fallback} />;
}

export function GoalCard({ g, i }: { g: Goal; i: number }) {
  const today = todayISO();
  const toast = useToast();
  const m = GOAL_CATS[g.category];
  const p = goalProgress(g);
  const next = g.milestones.find((x) => !x.done);
  const left = g.targetDate ? daysUntil(g.targetDate, today) : null;
  const overdue = g.status !== "done" && left !== null && left < 0;
  return (
    <article className="glass sheen group flex flex-col overflow-hidden" style={{ ["--i" as string]: i }}>
      <Link to={`/plans/goals/${g.id}`} className="block" aria-label={`Open ${g.title}`}>
        <GoalCover g={g} className="h-24 transition-[height] duration-500 group-hover:h-28" />
      </Link>
      <div className="flex flex-1 flex-col p-4">
        <div className="-mt-12 mb-2 flex items-end justify-between gap-2">
          <div className="glass-strong rounded-full p-1">
            <ProgressRing value={p} size={62} stroke={6} color={m.color} label={`${p}% complete`}>
              <span className="num text-[0.95rem] font-semibold">{p}%</span>
            </ProgressRing>
          </div>
          <Tag color={GOAL_STATUS[g.status].color}>{GOAL_STATUS[g.status].label}</Tag>
        </div>
        <Link to={`/plans/goals/${g.id}`} className="hover:underline-offset-2">
          <h3 className="h-card break-words leading-snug">{g.title}</h3>
        </Link>
        {g.description && <ExpandableText text={g.description} lines={2} className="text-soft mt-1.5 text-[0.84rem] leading-relaxed" />}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <Tag color={m.color} icon={m.icon}>
            {m.label}
          </Tag>
          {g.targetDate && (
            <Tag color={overdue ? "#d9574f" : left === 0 && g.status !== "done" ? "var(--c-primary)" : "#9a93b0"} icon={CalendarDays}>
              {g.status === "done"
                ? formatDate(g.targetDate, { month: "short", year: "numeric" })
                : overdue
                  ? `Past target · ${formatDate(g.targetDate)}`
                  : left === 0
                    ? "Due today"
                    : `${left === 1 ? "1 day" : `${left} days`} left · ${formatDate(g.targetDate)}`}
            </Tag>
          )}
        </div>
        {g.milestones.length > 0 && (
          <div className="mt-3 flex items-center gap-1" aria-hidden>
            {g.milestones.map((ms, j) => (
              <span key={ms.id} className="flex flex-1 items-center gap-1">
                <span className="size-2.5 flex-none rounded-full" style={{ background: ms.done ? m.color : "color-mix(in srgb, var(--c-text) 14%, transparent)" }} />
                {j < g.milestones.length - 1 && <span className="h-[2px] flex-1 rounded" style={{ background: ms.done ? `color-mix(in srgb, ${m.color} 60%, transparent)` : "color-mix(in srgb, var(--c-text) 10%, transparent)" }} />}
              </span>
            ))}
          </div>
        )}
        <div className="mt-auto pt-3">
          {next ? (
            <div className="glass-soft flex items-start gap-2.5 !rounded-[var(--r-sm)] px-2.5 py-2">
              <div className="pt-0.5">
                <Checkbox
                  checked={false}
                  size={22}
                  color={m.color}
                  label={`Mark milestone "${next.title}" done`}
                  onChange={() => {
                    toggleMilestone(g, next.id);
                    toast({ title: "Milestone reached", body: next.title, tone: "celebrate" });
                  }}
                />
              </div>
              <span className="min-w-0 flex-1">
                <span className="text-soft block text-[0.7rem]">Next step</span>
                <span className="block break-words text-[0.85rem] leading-snug font-medium">{next.title}</span>
              </span>
            </div>
          ) : (
            <p className="text-soft text-[0.8rem]">{g.milestones.length ? "Every milestone is done." : "Progress is set by hand on this goal."}</p>
          )}
        </div>
      </div>
    </article>
  );
}

export function GoalsView() {
  const s = useAppState();
  const edit = useEditor();
  const [status, setStatus] = useState<GoalStatus | "all">("active");
  const [cat, setCat] = useState<GoalCategory | "all">("all");
  const [sort, setSort] = useState<GoalSort>("deadline");

  const list = useMemo(() => {
    const filtered = s.goals.filter((g) => (status === "all" || g.status === status) && (cat === "all" || g.category === cat));
    return [...filtered].sort((a, b) => {
      if (status === "all" && (a.status === "done") !== (b.status === "done")) {
        return Number(a.status === "done") - Number(b.status === "done");
      }
      if (sort === "progress") return goalProgress(b) - goalProgress(a) || compareDeadlines({ date: a.targetDate }, { date: b.targetDate });
      if (sort === "newest") return b.startDate.localeCompare(a.startDate);
      return compareDeadlines({ date: a.targetDate }, { date: b.targetDate }) || goalProgress(b) - goalProgress(a);
    });
  }, [s.goals, status, cat, sort]);

  const activeGoals = status === "all" ? list.filter((g) => g.status !== "done") : list;
  const doneGoals = status === "all" ? list.filter((g) => g.status === "done") : [];
  const count = (st: GoalStatus) => s.goals.filter((g) => g.status === st).length;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={status}
          onChange={setStatus}
          ariaLabel="Goal status"
          className="max-w-full overflow-x-auto"
          options={[
            { value: "active", label: `In progress · ${count("active")}` },
            { value: "planned", label: `Planned · ${count("planned")}` },
            { value: "paused", label: `Paused · ${count("paused")}` },
            { value: "done", label: `Achieved · ${count("done")}` },
            { value: "all", label: "All" },
          ]}
        />
        <div className="filter-select">
          <Select<GoalSort>
            compact
            icon={SORT_ICON}
            value={sort}
            onChange={setSort}
            ariaLabel="Sort by"
            options={[
              { value: "deadline", label: SORT_LABEL.target },
              { value: "progress", label: SORT_LABEL.progress },
              { value: "newest", label: SORT_LABEL.newest },
            ]}
          />
        </div>
      </div>
      <div className="scroll-x mb-4 flex gap-1.5 pb-1">
        <button className="chip" aria-pressed={cat === "all"} onClick={() => setCat("all")}>
          {ALL_LABEL.areas}
        </button>
        {(Object.keys(GOAL_CATS) as GoalCategory[]).map((c) => {
          const I = GOAL_CATS[c].icon;
          return (
            <button key={c} className="chip" aria-pressed={cat === c} style={{ ["--tag" as string]: GOAL_CATS[c].color }} onClick={() => setCat(cat === c ? "all" : c)}>
              <I size={14} /> {GOAL_CATS[c].label}
            </button>
          );
        })}
      </div>
      {list.length === 0 ? (
        <section className="glass panel-pad">
          <EmptyState
            art="target"
            title={s.goals.length ? "No goals here" : "No goals yet"}
            body={s.goals.length ? "Try a different status or area." : "Start with something you'd like to be true a few months from now."}
            action={
              <button className="btn btn-tint btn-sm" onClick={() => edit("goal", { defaults: status !== "all" ? { status } : undefined })}>
                <Plus size={14} /> New goal
              </button>
            }
          />
        </section>
      ) : (
        <div className="grid gap-6">
          {activeGoals.length > 0 && (
            <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {activeGoals.map((g, i) => (
                <GoalCard key={g.id} g={g} i={i} />
              ))}
            </div>
          )}
          {doneGoals.length > 0 && (
            <div>
              <h2 className="h-section mb-3 text-base">Achieved · {doneGoals.length}</h2>
              <div className="stagger grid gap-4 opacity-90 sm:grid-cols-2 xl:grid-cols-3">
                {doneGoals.map((g, i) => (
                  <GoalCard key={g.id} g={g} i={i} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
