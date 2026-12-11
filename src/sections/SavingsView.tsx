import { BadgeCheck, Ellipsis, HandCoins, History, Minus, Pencil, Plus, RotateCcw, Trash, Trophy } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { Sparkle } from "../components/illustrations/Shapes";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { EmptyState, SoftImage } from "../components/ui/Misc";
import { Menu, Modal } from "../components/ui/Overlay";
import { Pagination, usePagination } from "../components/ui/Pagination";
import { MiniColumns } from "../components/ui/Progress";
import { ACTION_LABEL } from "../data/options";
import { financeSummary, savingsProgress } from "../data/selectors";
import { patch, remove, removeContribution, savedAmount, useAppState } from "../data/store";
import type { SavingsGoal } from "../data/types";
import { compareDeadlines, daysUntil, formatDate, formatFull, fromISO, todayISO } from "../lib/date";
import { cx, money } from "../lib/format";
import { CuteJar, PlanBar, PlanCard } from "./PlanParts";

export function HistoryModal({ goal, open, onClose }: { goal?: SavingsGoal; open: boolean; onClose: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const s = useAppState();
  const live = s.savings.find((g) => g.id === goal?.id) ?? goal;
  const entries = useMemo(() => [...(live?.history ?? [])].sort((a, b) => b.date.localeCompare(a.date)), [live?.history]);
  const totalSaved = savedAmount(live ?? ({ history: [] } as unknown as SavingsGoal));
  const rowsWithBalance = useMemo(() => {
    let run = totalSaved;
    return entries.map((e) => {
      const after = run;
      run -= e.amount;
      return { e, after };
    });
  }, [entries, totalSaved]);
  const { page, setPage, paged: pagedRows } = usePagination(rowsWithBalance, live?.id ?? "none");

  return (
    <Modal open={open} onClose={onClose} title={live ? `${live.name} history` : "History"} description="Every contribution and correction, newest first." icon={History} accent={live?.color}>
      {!entries.length ? (
        <EmptyState art="jar" compact title="Nothing added yet" />
      ) : (
        <>
          <ul className="grid gap-1">
            {pagedRows.map(({ e, after }) => (
              <li key={e.id} className="list-row group flex items-center gap-3 rounded-[var(--r-sm)] px-2 py-2">
                <span className={cx("grid size-8 flex-none place-items-center rounded-full", e.amount >= 0 ? "bg-[color-mix(in_srgb,#22a876_18%,transparent)] text-[#1d8a62]" : "bg-[color-mix(in_srgb,#d9574f_16%,transparent)] text-[#c0444b]")}>
                  {e.amount >= 0 ? <Plus size={15} /> : <Minus size={15} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9rem] font-medium">{e.note || (e.amount >= 0 ? "Added" : "Taken out")}</span>
                  <span className="text-soft block text-[0.76rem]">
                    {formatFull(e.date)} · balance {money(after, { decimals: false })}
                  </span>
                </span>
                <span className={cx("num font-semibold", e.amount >= 0 && "text-[color-mix(in_srgb,#1d8a62_85%,var(--c-text))]")}>
                  {e.amount >= 0 ? "+" : "−"}
                  {money(Math.abs(e.amount))}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm opacity-50 group-hover:opacity-100"
                  aria-label="Remove this entry"
                  onClick={async () => {
                    if (live && (await confirm({ title: "Are you sure you want to remove this entry?", body: `${money(Math.abs(e.amount))} on ${formatFull(e.date)} will be taken out of the history and the total.`, confirmLabel: "Remove Entry" }))) {
                      removeContribution(live.id, e.id);
                      toast({ title: "Entry removed", tone: "info" });
                    }
                  }}
                >
                  <Trash size={14} />
                </button>
              </li>
            ))}
          </ul>
          <Pagination page={page} total={entries.length} onPageChange={setPage} />
        </>
      )}
    </Modal>
  );
}

/** A savings jar on the Plans page: jar art, name + saved/target, monthly pace, bar, % saved + History, ⋯, Add savings. */
export function SavingsGoalCard({ g, focused, onHistory, i = 0 }: { g: SavingsGoal; focused: boolean; onHistory: () => void; i?: number }) {
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const today = todayISO();
  const saved = savedAmount(g);
  const pct = savingsProgress(g);
  const left = Math.max(0, g.target - saved);
  const days = g.targetDate ? daysUntil(g.targetDate, today) : null;
  const months = days !== null ? Math.max(1, Math.ceil(days / 30.4)) : null;
  const perMonth = months && left > 0 ? left / months : 0;
  const full = saved >= g.target;
  const late = days !== null && days < 0 && !full;
  const sub = g.achieved
    ? g.targetDate
      ? `Reached · target date ${formatFull(g.targetDate)}`
      : "Reached"
    : !g.targetDate
      ? full
        ? "Target reached"
        : "No target date set"
      : late
        ? `Target date passed on ${formatFull(g.targetDate)}`
        : full
          ? `Target date ${formatFull(g.targetDate)}`
          : `About ${money(perMonth, { decimals: false })} a month to reach it by ${formatDate(g.targetDate, { month: "short", year: "numeric" })}`;

  return (
    <PlanCard
      id={`goal-${g.id}`}
      done={g.achieved}
      className={cx("scroll-mt-28", focused && "halo")}
      style={{ ["--i" as string]: i }}
      tile={g.image ? <SoftImage src={g.image} alt="" className="plan-tile-img" fallback={<CuteJar value={pct} />} /> : <CuteJar value={pct} />}
      title={g.name}
      right={
        <span className="plan-amount">
          <span className="num plan-amount-main">{money(saved, { decimals: false })}</span>
          <span className="plan-amount-of"> / {money(g.target, { decimals: false })}</span>
        </span>
      }
      sub={<span className={cx(late && !g.achieved && "plan-meta-alert")}>{sub}</span>}
      row3={<PlanBar value={pct} label={`${g.name}: ${Math.round(pct)}% saved`} />}
      meta={`${Math.round(pct)}% saved · ${full ? "target reached" : `${money(left, { decimals: false })} to go`}`}
      actions={
        <>
          <button type="button" className="btn btn-icon" aria-label="Savings history" title="Savings history" onClick={onHistory}>
            <History size={18} strokeWidth={1.8} aria-hidden="true" />
          </button>
          <Menu
            label={`Actions for ${g.name}`}
            trigger={(p) => (
              <button {...p} type="button" className="btn btn-icon">
                <Ellipsis size={18} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
            items={[
              { label: ACTION_LABEL.edit, icon: Pencil, onSelect: () => edit("savings", { item: g }) },
              { label: ACTION_LABEL.history, icon: History, onSelect: onHistory },
              { label: "Take out or correct", icon: Minus, onSelect: () => edit("contribution", { defaults: { goalId: g.id, mode: "take" } }) },
              {
                label: g.achieved ? "Reopen goal" : "Mark as achieved",
                icon: g.achieved ? RotateCcw : BadgeCheck,
                onSelect: () => {
                  patch("savings", g.id, { achieved: !g.achieved });
                  toast({ title: g.achieved ? "Goal reopened" : `${g.name} achieved!`, tone: g.achieved ? "info" : "celebrate" });
                },
              },
              {
                label: ACTION_LABEL.delete,
                icon: Trash,
                danger: true,
                onSelect: async () => {
                  if (await confirm({ title: "Are you sure you want to delete this savings goal?", body: `"${g.name}" and its history of ${g.history.length} entries will be removed.`, confirmLabel: "Delete Savings Goal" })) {
                    remove("savings", g.id);
                    toast({ title: "Savings goal deleted", tone: "info" });
                  }
                },
              },
            ]}
          />
          {g.achieved ? (
            <span className="tag plan-chip" style={{ ["--tag" as string]: "#22a876" }}>
              <Trophy size={13} aria-hidden="true" /> Achieved
            </span>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => edit("contribution", { defaults: { goalId: g.id, mode: "add" } })}>
              <HandCoins size={18} strokeWidth={1.8} aria-hidden="true" /> Add savings
            </button>
          )}
        </>
      }
    />
  );
}

export function SavingsView() {
  const s = useAppState();
  const edit = useEditor();
  const [params] = useSearchParams();
  const focus = params.get("focus");
  const [historyFor, setHistoryFor] = useState<SavingsGoal | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const f = useMemo(() => financeSummary(s), [s]);
  const active = s.savings
    .filter((g) => !g.achieved)
    .sort((a, b) => compareDeadlines({ date: a.targetDate }, { date: b.targetDate }) || savingsProgress(b) - savingsProgress(a));
  const done = s.savings.filter((g) => g.achieved);

  useEffect(() => {
    if (focus) window.setTimeout(() => document.getElementById(`goal-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 250);
  }, [focus]);

  const months = f.months.map((m) => ({ label: fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "short" }), title: fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "long" }), value: m.total }));

  return (
    <div>

      {s.savings.length > 0 && (
        <section className="glass panel-pad relative mb-4 grid gap-5 overflow-hidden md:grid-cols-[1fr_1fr_1.4fr]">
          <Sparkle size={18} className="absolute top-4 right-5 opacity-60" color="var(--c-secondary)" />
          <div>
            <p className="text-soft text-sm">Saved in total</p>
            <p className="num text-[2.2rem] leading-tight font-[560]">{money(f.totalSaved, { decimals: false })}</p>
            <p className="text-soft text-sm">of {money(s.savings.reduce((a, g) => a + g.target, 0), { decimals: false })} across all goals</p>
          </div>
          <div>
            <p className="text-soft text-sm">This month</p>
            <p className="num text-[2.2rem] leading-tight font-[560]">{money(f.savedThisMonth, { decimals: false })}</p>
            <p className="text-soft text-sm">
              {active.length} active · {done.length} reached
            </p>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">Added each month</p>
            <MiniColumns data={months} height={70} />
          </div>
        </section>
      )}

      {s.savings.length === 0 ? (
        <section className="glass panel-pad">
          <EmptyState
            art="jar"
            title="No savings goals yet"
            body="Make a jar for a trip, a gadget, or a rainy-day fund, and watch it fill."
            action={
              <button className="btn btn-primary" onClick={() => edit("savings")}>
                <Plus size={16} /> Create your first jar
              </button>
            }
          />
        </section>
      ) : (
        <>
          {active.length > 0 && (
            <div className="stagger grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {active.map((g, i) => (
                <div key={g.id} style={{ ["--i" as string]: i }}>
                  <SavingsGoalCard g={g} focused={focus === g.id} onHistory={() => (setHistoryFor(g), setHistoryOpen(true))} />
                </div>
              ))}
            </div>
          )}
          {done.length > 0 && (
            <>
              <h2 className="h-section mt-8 mb-3 flex items-center gap-2">
                <Trophy size={18} className="text-primary" /> Reached
              </h2>
              <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
                {done.map((g) => (
                  <SavingsGoalCard key={g.id} g={g} focused={focus === g.id} onHistory={() => (setHistoryFor(g), setHistoryOpen(true))} />
                ))}
              </div>
            </>
          )}
        </>
      )}
      <HistoryModal goal={historyFor} open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </div>
  );
}
