import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { Sparkle, Star } from "../components/illustrations/Shapes";
import { Checkbox, Range, Segmented } from "../components/ui/Controls";
import { useToast } from "../components/ui/Feedback";
import { EmptyState, SoftImage, Tag } from "../components/ui/Misc";
import { Modal, Select } from "../components/ui/Overlay";
import { ProgressRing } from "../components/ui/Progress";
import { GOAL_CATS, GOAL_STATUS } from "../data/meta";
import { ALL_LABEL, SORT_ICON, SORT_LABEL } from "../data/options";
import { goalProgress } from "../data/selectors";
import { patch, useAppState } from "../data/store";
import type { Goal, GoalCategory, GoalStatus } from "../data/types";
import { compareDeadlines, daysUntil, formatDate, todayISO } from "../lib/date";
import { cx } from "../lib/format";
import { PlanCard } from "./PlanParts";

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

/**
 * "Update progress" from a goal card: the same controls as the goal page — the progress slider when the goal has
 * no milestones, the milestone checkboxes when it has — as a draft that is saved only on Save.
 */
export function GoalProgressModal({ g, open, onClose }: { g: Goal; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const m = GOAL_CATS[g.category];
  const [manual, setManual] = useState(g.manualProgress);
  const [doneIds, setDoneIds] = useState<Set<string>>(() => new Set(g.milestones.filter((x) => x.done).map((x) => x.id)));
  // Start from the saved values each time the dialog opens (and if the goal changes elsewhere meanwhile)
  useEffect(() => {
    if (!open) return;
    setManual(g.manualProgress);
    setDoneIds(new Set(g.milestones.filter((x) => x.done).map((x) => x.id)));
  }, [open, g.manualProgress, g.milestones]);
  const hasSteps = g.milestones.length > 0;
  const draftPct = hasSteps ? Math.round((doneIds.size / g.milestones.length) * 100) : manual;
  const changed = hasSteps ? g.milestones.some((x) => x.done !== doneIds.has(x.id)) : manual !== g.manualProgress;

  const save = () => {
    if (!changed) return onClose();
    const today = todayISO();
    if (hasSteps) {
      const reached = g.milestones.filter((x) => !x.done && doneIds.has(x.id));
      patch("goals", g.id, {
        milestones: g.milestones.map((x) => {
          const done = doneIds.has(x.id);
          if (done === x.done) return x;
          return done ? { ...x, done: true, doneOn: today } : { ...x, done: false, doneOn: undefined };
        }),
      });
      toast(reached.length ? { title: reached.length === 1 ? "Milestone reached" : `${reached.length} milestones reached`, body: reached.map((x) => x.title).join(", "), tone: "celebrate" } : { title: "Progress updated", body: g.title });
    } else {
      patch("goals", g.id, { manualProgress: manual });
      toast({ title: "Progress updated", body: `${g.title} · ${manual}%`, tone: manual > g.manualProgress ? "celebrate" : "info" });
    }
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Update progress"
      description={g.title}
      icon={m.icon}
      accent={m.color}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="mb-4 flex items-center gap-4">
        <ProgressRing value={draftPct} size={64} stroke={7} color={m.color} label={`${draftPct}% complete`}>
          <span className="num text-[0.95rem] font-semibold">{draftPct}%</span>
        </ProgressRing>
        <p className="text-soft text-sm">{hasSteps ? "Tick the milestones you've reached." : "Set how far along this goal is."}</p>
      </div>
      {hasSteps ? (
        <ul className="grid gap-1">
          {g.milestones.map((ms) => {
            const done = doneIds.has(ms.id);
            return (
              <li key={ms.id} className="list-row flex items-center gap-3 rounded-[var(--r-sm)] px-1 py-2">
                <Checkbox
                  checked={done}
                  color={m.color}
                  label={`Mark "${ms.title}" ${done ? "not done" : "done"}`}
                  onChange={() =>
                    setDoneIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(ms.id)) next.delete(ms.id);
                      else next.add(ms.id);
                      return next;
                    })
                  }
                />
                <span className="min-w-0 flex-1 break-words text-[0.92rem]">
                  {/* inline, so the strike-through follows the words rather than the whole row */}
                  <span className={cx(done && "done-text")}>{ms.title}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <Range label="Progress" value={manual} min={0} max={100} step={5} format={(v) => `${v}%`} onChange={setManual} />
      )}
    </Modal>
  );
}

/** A goal on the Plans page: progress ring, title + status, description · area, target date + Update progress. Clicking the card opens the goal. */
export function GoalCard({ g, i }: { g: Goal; i: number }) {
  const today = todayISO();
  const [updating, setUpdating] = useState(false);
  const m = GOAL_CATS[g.category];
  const p = goalProgress(g);
  const left = g.targetDate ? daysUntil(g.targetDate, today) : null;
  const done = g.status === "done";
  const overdue = !done && left !== null && left < 0;
  const status = GOAL_STATUS[g.status];
  const sub = [g.description?.trim(), m.label].filter(Boolean).join(" · ");
  const when = !g.targetDate
    ? "No target date"
    : done
      ? formatDate(g.targetDate, { month: "short", day: "numeric", year: "numeric" })
      : overdue
        ? `Past target · ${formatDate(g.targetDate)}`
        : left === 0
          ? `Due today · ${formatDate(g.targetDate)}`
          : `${formatDate(g.targetDate)} · ${left === 1 ? "1 day" : `${left} days`} left`;
  return (
    <>
      <PlanCard
        id={`goal-${g.id}`}
        done={done}
        linked
        style={{ ["--i" as string]: i }}
        tileColor={m.color}
        tile={
          <ProgressRing value={p} size={80} stroke={8} color={m.color} label={`${p}% complete`}>
            <span className="num text-[1.05rem] font-semibold">{p}%</span>
          </ProgressRing>
        }
        title={
          <Link to={`/plans/goals/${g.id}`} className="plan-title-link" aria-label={`Open ${g.title}`}>
            {g.title}
          </Link>
        }
        right={<Tag color={status.color}>{status.label}</Tag>}
        sub={<span title={sub}>{sub}</span>}
        meta={<span className={cx(overdue && "font-semibold text-[#c0444b]")}>{when}</span>}
        actions={
          // A finished goal has nothing left to update; the card still opens the goal page
          !done && (
            <button type="button" className="btn btn-primary btn-sm" aria-label={`Update progress on ${g.title}`} onClick={() => setUpdating(true)}>
              Update progress
            </button>
          )
        }
      />
      <GoalProgressModal g={g} open={updating} onClose={() => setUpdating(false)} />
    </>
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
        <div className="grid gap-7">
          {activeGoals.length > 0 && (
            <div className="stagger grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {activeGoals.map((g, i) => (
                <GoalCard key={g.id} g={g} i={i} />
              ))}
            </div>
          )}
          {doneGoals.length > 0 && (
            <div>
              <h2 className="h-section mb-4">Achieved · {doneGoals.length}</h2>
              <div className="stagger grid gap-5 opacity-90 sm:grid-cols-2 xl:grid-cols-3">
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
