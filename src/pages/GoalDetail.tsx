import { ArrowLeft, BadgeCheck, CalendarDays, Pencil, Plus, RotateCcw, Trash, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { Flower } from "../components/illustrations/Shapes";
import { Checkbox, Range } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { EmptyState, Tag } from "../components/ui/Misc";
import { Select } from "../components/ui/Overlay";
import { ProgressBar, ProgressRing } from "../components/ui/Progress";
import { GOAL_CATS, GOAL_STATUS } from "../data/meta";
import { metaOptions } from "../data/options";
import { goalProgress } from "../data/selectors";
import { patch, remove, useAppState } from "../data/store";
import type { GoalStatus } from "../data/types";
import { daysUntil, diffDays, formatDate, formatFull, todayISO } from "../lib/date";
import { cx, uid } from "../lib/format";
import { MAX_MILESTONES, MAX_SHORT_TEXT, recordTooLarge, recordTooLargeMessage, tooLong, tooLongMessage } from "../data/limits";
import { GoalCover } from "../sections/GoalsView";

export default function GoalDetail() {
  const { id } = useParams();
  const s = useAppState();
  const nav = useNavigate();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [draftDue, setDraftDue] = useState("");
  const [draftError, setDraftError] = useState("");
  const g = s.goals.find((x) => x.id === id);
  const today = todayISO();

  if (!g)
    return (
      <section className="glass panel-pad">
        <EmptyState
          art="target"
          title="This goal isn't here anymore"
          body="It may have been deleted."
          action={
            <Link to="/plans?tab=goals" className="btn btn-tint btn-sm">
              Back to goals
            </Link>
          }
        />
      </section>
    );

  const m = GOAL_CATS[g.category];
  const p = goalProgress(g);
  const total = g.targetDate ? Math.max(1, diffDays(g.startDate, g.targetDate)) : null;
  const elapsed = total ? Math.min(total, Math.max(0, diffDays(g.startDate, today))) : null;
  const timePct = total && elapsed !== null ? (elapsed / total) * 100 : null;
  const left = g.targetDate ? daysUntil(g.targetDate, today) : null;
  const pace = timePct === null || g.status === "done" ? null : p >= timePct - 5 ? "on track" : "a little behind";

  const setMilestones = (milestones: typeof g.milestones) => patch("goals", g.id, { milestones });
  const addMs = () => {
    if (!draft.trim()) return;
    const next = [...g.milestones, { id: uid("m_"), title: draft.trim(), done: false, due: draftDue || undefined }];
    // The cloud refuses a goal with more (or larger) milestones than this; say so instead of saving it.
    const problem = tooLong(draft.trim(), MAX_SHORT_TEXT)
      ? tooLongMessage("The milestone", draft.trim(), MAX_SHORT_TEXT)
      : next.length > MAX_MILESTONES
        ? `A goal can have up to ${MAX_MILESTONES.toLocaleString("en-US")} milestones.`
        : recordTooLarge({ ...g, milestones: next })
          ? recordTooLargeMessage("goal", { ...g, milestones: next })
          : "";
    setDraftError(problem);
    if (problem) return;
    setMilestones(next);
    setDraft("");
    setDraftDue("");
  };

  return (
    <div>
      <Link to="/plans?tab=goals" className="btn btn-ghost btn-sm mb-3 -ml-2">
        <ArrowLeft size={15} /> Plans › Goals
      </Link>

      <section className="glass mb-4 overflow-hidden">
        <GoalCover g={g} className="h-40 sm:h-52" />
        <div className="relative px-5 pb-6 sm:px-7">
          <div className="-mt-12 mb-3 flex flex-wrap items-end justify-between gap-3">
            <div className="glass-strong rounded-full p-1.5">
              <ProgressRing value={p} size={92} stroke={8} color={m.color} label={`${p}% complete`}>
                <span className="num text-[1.4rem] font-semibold">{p}%</span>
              </ProgressRing>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-sm" onClick={() => edit("goal", { item: g })}>
                <Pencil size={14} /> Edit
              </button>
              {g.status === "done" ? (
                <button className="btn btn-sm" onClick={() => patch("goals", g.id, { status: "active" })}>
                  <RotateCcw size={14} /> Reopen
                </button>
              ) : (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    patch("goals", g.id, { status: "done" });
                    toast({ title: `${g.title} achieved!`, body: "Take a moment to enjoy it.", tone: "celebrate" });
                  }}
                >
                  <BadgeCheck size={15} /> Mark achieved
                </button>
              )}
              <button
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  if (await confirm({ title: "Are you sure you want to delete this goal?", body: `"${g.title}" and its ${g.milestones.length} milestones will be removed.`, confirmLabel: "Delete Goal" })) {
                    remove("goals", g.id);
                    toast({ title: "Goal deleted", tone: "info" });
                    nav("/plans?tab=goals");
                  }
                }}
              >
                <Trash size={14} /> Delete
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Tag color={m.color} icon={m.icon}>
              {m.label}
            </Tag>
            <Tag color={GOAL_STATUS[g.status].color}>{GOAL_STATUS[g.status].label}</Tag>
          </div>
          <h1 className="h-page mt-2">{g.title}</h1>
          {g.description && <p className="text-soft measure mt-2">{g.description}</p>}
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
        <section className="glass panel-pad">
          <h2 className="h-section mb-4">Milestones</h2>
          {g.milestones.length === 0 ? (
            <div className="mb-4">
              <p className="text-soft mb-3 text-sm">No milestones yet — set progress by hand, or break the goal into steps below.</p>
              <Range label="Progress" value={g.manualProgress} min={0} max={100} step={5} format={(v) => `${v}%`} onChange={(v) => patch("goals", g.id, { manualProgress: v })} />
            </div>
          ) : (
            <ol className="spine mb-4 grid gap-1" style={{ ["--spine-x" as string]: "15px" }}>
              {g.milestones.map((ms, i) => {
                const overdue = !ms.done && ms.due && ms.due < today;
                return (
                  <li key={ms.id} className="list-row group relative flex items-center gap-3 rounded-[var(--r-sm)] py-2 pr-2 pl-1">
                    <div className="relative z-[1] rounded-[var(--r-sm)] bg-[var(--c-glass)] p-[3px]">
                      <Checkbox
                        checked={ms.done}
                        color={m.color}
                        label={`Mark "${ms.title}" ${ms.done ? "not done" : "done"}`}
                        onChange={() => {
                          setMilestones(g.milestones.map((x) => (x.id === ms.id ? { ...x, done: !x.done, doneOn: !x.done ? today : undefined } : x)));
                          if (!ms.done) toast({ title: "Milestone reached", body: ms.title, tone: "celebrate" });
                        }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={cx("text-body font-medium", ms.done && "done-text font-normal")}>
                        <span className="text-soft num mr-1.5 text-small">{i + 1}.</span>
                        {ms.title}
                      </p>
                      <p className={cx("text-caption", overdue ? "font-medium text-danger-ink" : "text-soft")}>
                        {ms.done ? `Done ${ms.doneOn ? formatFull(ms.doneOn) : ""}` : ms.due ? `${overdue ? "Was due" : "Due"} ${formatFull(ms.due)}` : "No date"}
                      </p>
                    </div>
                    <label className="hit-44 flex flex-none max-md:hidden">
                      <input
                        type="date"
                        className="input !min-h-[30px] w-[148px] !py-0.5 text-xs opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                        value={ms.due ?? ""}
                        onChange={(e) => setMilestones(g.milestones.map((x) => (x.id === ms.id ? { ...x, due: e.target.value || undefined } : x)))}
                        aria-label={`Due date for ${ms.title}`}
                      />
                    </label>
                    <button
                      className="btn btn-ghost btn-icon btn-sm opacity-40 group-hover:opacity-100"
                      aria-label={`Remove milestone ${ms.title}`}
                      onClick={async () => {
                        if (await confirm({ title: "Are you sure you want to remove this milestone?", body: `"${ms.title}" will be removed from this goal.`, confirmLabel: "Remove Milestone" })) setMilestones(g.milestones.filter((x) => x.id !== ms.id));
                      }}
                    >
                      <X size={14} />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addMs();
            }}
          >
            <input
              className="input min-w-[180px] flex-1"
              placeholder="Add a milestone"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setDraftError("");
              }}
              aria-label="New milestone"
              aria-invalid={!!draftError || undefined}
            />
            <input type="date" className="input w-[160px]" value={draftDue} onChange={(e) => setDraftDue(e.target.value)} aria-label="Milestone due date (optional)" />
            <button className="btn btn-tint" disabled={!draft.trim()}>
              <Plus size={16} /> Add
            </button>
            {draftError && <p className="field-error w-full">{draftError}</p>}
          </form>
        </section>

        <aside className="grid gap-4">
          <section className="glass panel-pad relative overflow-hidden">
            <Flower size={40} className="absolute -top-2 -right-2 opacity-50" color={m.color} />
            <h2 className="h-card mb-3">Timeline</h2>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-soft text-xs">Started</dt>
                <dd className="font-medium">{formatFull(g.startDate)}</dd>
              </div>
              <div>
                <dt className="text-soft text-xs">Target</dt>
                <dd className="font-medium">{g.targetDate ? formatFull(g.targetDate) : "No date"}</dd>
              </div>
            </dl>
            {timePct !== null && (
              <div className="mt-4 grid gap-3">
                <div>
                  <div className="mb-1 flex justify-between text-small">
                    <span>Time used</span>
                    <span className="num text-soft">{Math.round(timePct)}%</span>
                  </div>
                  <ProgressBar value={timePct} color="#9a93b0" thin label="Time used" />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-small">
                    <span>Progress</span>
                    <span className="num text-soft">{p}%</span>
                  </div>
                  <ProgressBar value={p} color={m.color} thin label="Progress" />
                </div>
                <p className="text-soft flex items-center gap-1.5 text-small">
                  <CalendarDays size={13} />
                  {g.status === "done" ? "Achieved — well done." : left !== null && left < 0 ? `Target passed ${formatDate(g.targetDate!)}. Adjust the date if you need more time.` : `${left} days left · ${pace}`}
                </p>
              </div>
            )}
          </section>
          <section className="glass panel-pad">
            <h2 className="h-card mb-3">Status</h2>
            <Select value={g.status} onChange={(v: GoalStatus) => patch("goals", g.id, { status: v })} options={metaOptions(GOAL_STATUS)} ariaLabel="Status" />
          </section>
          <section className="glass panel-pad">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="h-card">Notes</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => edit("goal", { item: g })}>
                <Pencil size={13} /> Edit
              </button>
            </div>
            <p className={cx("text-body-sm whitespace-pre-wrap", !g.notes && "text-soft")}>{g.notes || "Nothing noted yet."}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
