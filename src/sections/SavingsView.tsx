import {
  BadgeCheck,
  Check,
  History,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { EmptyState, SoftImage, Tag } from "../components/ui/Misc";
import { Modal } from "../components/ui/Overlay";
import { Pagination, usePagination } from "../components/ui/Pagination";
import { Jar } from "../components/ui/Progress";
import { ACTION_LABEL } from "../data/options";
import { savingsProgress } from "../data/selectors";
import {
  patch,
  removeContribution,
  savedAmount,
  useAppState,
} from "../data/store";
import type { SavingsGoal } from "../data/types";
import {
  compareDeadlines,
  daysUntil,
  formatDate,
  formatFull,
  todayISO,
} from "../lib/date";
import { cx, money } from "../lib/format";

/**
 * A jar's history: every contribution and correction, with the jar's own actions underneath —
 * Edit (where Delete lives), Take out or correct, and Mark as achieved / Reopen.
 */
export function HistoryModal({
  goal,
  open,
  onClose,
}: {
  goal?: SavingsGoal;
  open: boolean;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const edit = useEditor();
  const s = useAppState();
  const live = s.savings.find((g) => g.id === goal?.id) ?? goal;
  const entries = useMemo(
    () =>
      [...(live?.history ?? [])].sort((a, b) => b.date.localeCompare(a.date)),
    [live?.history],
  );
  const totalSaved = savedAmount(
    live ?? ({ history: [] } as unknown as SavingsGoal),
  );
  const rowsWithBalance = useMemo(() => {
    let run = totalSaved;
    return entries.map((e) => {
      const after = run;
      run -= e.amount;
      return { e, after };
    });
  }, [entries, totalSaved]);
  const {
    page,
    setPage,
    paged: pagedRows,
  } = usePagination(rowsWithBalance, live?.id ?? "none");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={live ? `${live.name} history` : "History"}
      description="Every contribution and correction, newest first."
      icon={History}
      accent={live?.color}
      footer={
        live && (
          <>
            <button
              type="button"
              className="btn mr-auto"
              onClick={() => {
                onClose();
                edit("savings", { item: live });
              }}
            >
              <Pencil size={15} aria-hidden="true" /> {ACTION_LABEL.edit}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClose();
                edit("contribution", {
                  defaults: { goalId: live.id, mode: "take" },
                });
              }}
            >
              <Minus size={15} aria-hidden="true" /> Take out or correct
            </button>
            <button
              type="button"
              className={cx("btn", !live.achieved && "btn-primary")}
              onClick={() => {
                patch("savings", live.id, { achieved: !live.achieved });
                toast({
                  title: live.achieved
                    ? "Goal reopened"
                    : `${live.name} achieved!`,
                  tone: live.achieved ? "info" : "celebrate",
                });
              }}
            >
              {live.achieved ? (
                <RotateCcw size={15} aria-hidden="true" />
              ) : (
                <BadgeCheck size={15} aria-hidden="true" />
              )}{" "}
              {live.achieved ? "Reopen goal" : "Mark as achieved"}
            </button>
          </>
        )
      }
    >
      {!entries.length ? (
        <EmptyState art="jar" compact title="Nothing added yet" />
      ) : (
        <>
          <ul className="grid gap-1">
            {pagedRows.map(({ e, after }) => (
              <li
                key={e.id}
                className="list-row group flex items-center gap-3 rounded-[var(--r-sm)] px-2 py-2"
              >
                <span
                  className={cx(
                    "grid size-8 flex-none place-items-center rounded-full",
                    e.amount >= 0
                      ? "bg-[color-mix(in_srgb,var(--c-success)_18%,transparent)] text-success-ink"
                      : "bg-[color-mix(in_srgb,var(--c-danger)_16%,transparent)] text-danger-ink",
                  )}
                >
                  {e.amount >= 0 ? <Plus size={15} /> : <Minus size={15} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body-sm font-medium">
                    {e.note || (e.amount >= 0 ? "Added" : "Taken out")}
                  </span>
                  <span className="text-soft block text-caption">
                    {formatFull(e.date)} · balance{" "}
                    {money(after, { decimals: false })}
                  </span>
                </span>
                <span
                  className={cx(
                    "num font-semibold",
                    e.amount >= 0 && "text-success-ink",
                  )}
                >
                  {e.amount >= 0 ? "+" : "−"}
                  {money(Math.abs(e.amount))}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm opacity-50 group-hover:opacity-100"
                  aria-label="Remove this entry"
                  onClick={async () => {
                    if (
                      live &&
                      (await confirm({
                        title: "Are you sure you want to remove this entry?",
                        body: `${money(Math.abs(e.amount))} on ${formatFull(e.date)} will be taken out of the history and the total.`,
                        confirmLabel: "Remove Entry",
                      }))
                    ) {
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
          <Pagination
            page={page}
            total={entries.length}
            onPageChange={setPage}
          />
        </>
      )}
    </Modal>
  );
}

/**
 * A savings jar card: the jar (it fills as you save), name and %, saved of target, what's left and
 * the target date, then Add money and History & Edit (history, take out, mark as reached, edit).
 */
export function SavingsGoalCard({
  g,
  focused,
  onHistory,
  i = 0,
}: {
  g: SavingsGoal;
  focused: boolean;
  onHistory: () => void;
  i?: number;
}) {
  const edit = useEditor();
  const today = todayISO();
  const saved = savedAmount(g);
  const pct = savingsProgress(g);
  const left = Math.max(0, g.target - saved);
  const full = saved >= g.target;
  const late =
    !g.achieved &&
    !full &&
    !!g.targetDate &&
    daysUntil(g.targetDate, today) < 0;
  const target = g.targetDate
    ? formatDate(g.targetDate, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;
  const line = g.achieved
    ? "Goal reached!"
    : full
      ? `Target reached${target ? ` · target ${target}` : ""}`
      : `${money(left, { decimals: false })} left · ${!target ? "no target date" : late ? `target passed ${target}` : `target ${target}`}`;
  const jar = (
    <Jar
      value={pct}
      color={g.color}
      size={64}
      label={`${g.name}: ${Math.round(pct)}% saved`}
    />
  );

  return (
    <article
      id={`goal-${g.id}`}
      className={cx(
        "jar-card glass-soft scroll-mt-28",
        focused && "halo",
        g.achieved && "is-done",
      )}
      style={{ ["--i" as string]: i }}
    >
      <div className="jar-card-grid">
        <div className="jar-card-art">
          {g.image ? (
            <SoftImage
              src={g.image}
              alt=""
              className="jar-card-img"
              fallback={jar}
            />
          ) : (
            jar
          )}
        </div>
        <div className="jar-card-body">
          <div className="flex items-start justify-between gap-3">
            <h3 className="jar-card-name">{g.name}</h3>
            <span className="num text-soft flex-none text-sm font-semibold">
              {Math.round(pct)}%
            </span>
          </div>
          <p className="mt-0.5 text-body-sm">
            <span className="num font-semibold">
              {money(saved, { decimals: false })}
            </span>{" "}
            <span className="text-soft">
              of {money(g.target, { decimals: false })}
            </span>
          </p>
          <p
            className={cx(
              "mt-0.5 text-small",
              late ? "font-medium text-danger-ink" : "text-soft",
            )}
          >
            {line}
          </p>
        </div>
        <div className="jar-card-actions">
          {g.achieved ? (
            <Tag color="var(--c-success)" icon={Check}>
              Reached
            </Tag>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() =>
                edit("contribution", {
                  defaults: { goalId: g.id, mode: "add" },
                })
              }
            >
              <Plus size={15} aria-hidden="true" /> Add money
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onHistory}
            aria-label={`History and edit for ${g.name}`}
          >
            History &amp; Edit
          </button>
        </div>
      </div>
    </article>
  );
}

/** Money › Savings jars: one summary line with New jar, then every jar (still saving first, then reached). */
export function SavingsView() {
  const s = useAppState();
  const edit = useEditor();
  const [params] = useSearchParams();
  const focus = params.get("focus");
  const [historyFor, setHistoryFor] = useState<SavingsGoal | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const active = s.savings
    .filter((g) => !g.achieved)
    .sort(
      (a, b) =>
        compareDeadlines({ date: a.targetDate }, { date: b.targetDate }) ||
        savingsProgress(b) - savingsProgress(a),
    );
  const done = s.savings.filter((g) => g.achieved);

  useEffect(() => {
    if (focus)
      window.setTimeout(
        () =>
          document
            .getElementById(`goal-${focus}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" }),
        250,
      );
  }, [focus]);

  if (s.savings.length === 0)
    return (
      <section className="money-tab" aria-label="Savings jars">
        <div className="money-card glass-soft">
          <EmptyState
            art="jar"
            title="No savings jars yet"
            body="Make a jar for a trip, a gadget, or a rainy-day fund, and watch it fill."
            action={
              <button className="btn btn-primary" onClick={() => edit("savings")}>
                <Plus size={16} /> Create your first jar
              </button>
            }
          />
        </div>
      </section>
    );

  return (
    <section className="money-tab" aria-label="Savings jars">
      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[...active, ...done].map((g, i) => (
          <SavingsGoalCard
            key={g.id}
            g={g}
            i={i}
            focused={focus === g.id}
            onHistory={() => (setHistoryFor(g), setHistoryOpen(true))}
          />
        ))}
      </div>
      <HistoryModal
        goal={historyFor}
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
      />
    </section>
  );
}
