import {
  BellRing,
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  History,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Trash,
  TrendingUp,
  TriangleExclamationPoint,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { MoneyInput, parseMoney } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { markUnpaidQuestion } from "../components/ui/confirmations";
import { EmptyState, ExpandableText, IconBadge, Tag } from "../components/ui/Misc";
import { Menu, Modal, Select } from "../components/ui/Overlay";
import { Pagination, usePagination } from "../components/ui/Pagination";
import { MiniColumns, ProgressBar } from "../components/ui/Progress";
import { Coin } from "../components/widgets/Coin";
import { Countdown } from "../components/widgets/shared";
import { BILL_CATS, EXPENSE_CATS } from "../data/meta";
import { ACTION_LABEL, ALL_LABEL, metaOptions, withAll, withCounts } from "../data/options";
import { BILL_STATUS_LABEL, billStatus, financeSummary, offsetLabel, spendingSeriesForMonth, type BillStatus } from "../data/selectors";
import { nextDate, payBill, remove, reopenBill, setMonthBudget, useAppState } from "../data/store";
import type { Bill, BillCategory } from "../data/types";
import { tooMuchMoney, tooMuchMoneyMessage } from "../data/limits";
import { addDays, addMonths, compareDeadlines, formatDate, formatFull, formatTime, fromISO, monthLabel, todayISO, weekdayShort } from "../lib/date";
import { cx, money } from "../lib/format";
import { monthColumns, SpendingTrendChart } from "./MoneyCharts";

const STATUS_COLOR: Record<BillStatus, string> = { overdue: "#d9574f", "due-soon": "#ee7a4c", upcoming: "#3d85dc", paid: "#22a876" };
const BILL_STATUS_ORDER: BillStatus[] = ["overdue", "due-soon", "upcoming", "paid"];
const BILL_STATUS_META = Object.fromEntries(BILL_STATUS_ORDER.map((st) => [st, { label: BILL_STATUS_LABEL[st], color: STATUS_COLOR[st] }])) as Record<
  BillStatus,
  { label: string; color: string }
>;
const FREQ = { once: "One-time", weekly: "Weekly", monthly: "Monthly", quarterly: "Every 3 months", yearly: "Yearly" };

function BillHistory({ bill, open, onClose }: { bill?: Bill; open: boolean; onClose: () => void }) {
  const items = useMemo(() => [...(bill?.history ?? [])].sort((a, b) => b.paidOn.localeCompare(a.paidOn)), [bill?.history]);
  const total = items.reduce((a, h) => a + h.amount, 0);
  const { page, setPage, paged } = usePagination(items, bill?.id ?? "none");

  return (
    <Modal open={open} onClose={onClose} title={bill ? `${bill.name} payments` : "Payments"} icon={History} accent={bill ? BILL_CATS[bill.category].color : undefined} description={items.length ? `${items.length} payments · ${money(total)} in total` : undefined}>
      {!items.length ? (
        <EmptyState art="envelope" compact title="No payments recorded yet" body="Mark the bill as paid and it will show here." />
      ) : (
        <>
          <ul className="grid gap-1">
            {paged.map((h) => (
              <li key={h.id} className="flex items-center gap-3 rounded-[var(--r-sm)] px-2 py-2">
                <span className="grid size-8 place-items-center rounded-full bg-[color-mix(in_srgb,#22a876_18%,transparent)] text-[#1d8a62]">
                  <Check size={15} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9rem] font-medium">Paid {formatFull(h.paidOn)}</span>
                  <span className="text-soft block text-[0.76rem]">For the bill due {formatFull(h.forDue)}</span>
                </span>
                <span className="num font-semibold">{money(h.amount)}</span>
              </li>
            ))}
          </ul>
          <Pagination page={page} total={items.length} onPageChange={setPage} />
        </>
      )}
    </Modal>
  );
}

export function BillsView() {
  const s = useAppState();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const today = todayISO();
  const [status, setStatus] = useState<BillStatus | "all">("all");
  const [cat, setCat] = useState<BillCategory | "all">("all");
  const [hist, setHist] = useState<Bill | undefined>();
  const [histOpen, setHistOpen] = useState(false);

  const withStatus = useMemo(
    () => s.bills.map((b) => ({ b, st: billStatus(b, today, s.settings.dueSoonDays) })),
    [s.bills, today, s.settings.dueSoonDays],
  );
  const sum = (st: BillStatus) => withStatus.filter((x) => x.st === st);
  const month = today.slice(0, 7);
  const paidThisMonth = s.bills.flatMap((b) => b.history).filter((h) => h.paidOn.slice(0, 7) === month);
  const order: Record<BillStatus, number> = { overdue: 0, "due-soon": 1, upcoming: 2, paid: 3 };

  const list = useMemo(
    () =>
      withStatus
        .filter((x) => (status === "all" || x.st === status) && (cat === "all" || x.b.category === cat))
        .sort((a, b) => order[a.st] - order[b.st] || compareDeadlines({ date: a.b.dueDate, time: a.b.dueTime }, { date: b.b.dueDate, time: b.b.dueTime })),
    [withStatus, status, cat],
  );

  const { page, setPage, paged } = usePagination(list, `${status}|${cat}`);
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));

  const stats: { st: BillStatus | "paidm"; label: string; count: number; amount: number }[] = [
    { st: "overdue", label: BILL_STATUS_LABEL.overdue, count: sum("overdue").length, amount: sum("overdue").reduce((a, x) => a + x.b.amount, 0) },
    { st: "due-soon", label: BILL_STATUS_LABEL["due-soon"], count: sum("due-soon").length, amount: sum("due-soon").reduce((a, x) => a + x.b.amount, 0) },
    { st: "upcoming", label: BILL_STATUS_LABEL.upcoming, count: sum("upcoming").length, amount: sum("upcoming").reduce((a, x) => a + x.b.amount, 0) },
    { st: "paidm", label: "Paid this month", count: paidThisMonth.length, amount: paidThisMonth.reduce((a, h) => a + h.amount, 0) },
  ];

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((x) => {
          const color = x.st === "paidm" ? STATUS_COLOR.paid : STATUS_COLOR[x.st];
          const active = status === x.st || (x.st === "paidm" && status === "paid");
          return (
            <button
              key={x.st}
              type="button"
              className={cx("glass sheen flex flex-col items-start gap-1 p-4 text-left transition-transform duration-300 hover:-translate-y-0.5", active && "halo")}
              onClick={() => setStatus(x.st === "paidm" ? (status === "paid" ? "all" : "paid") : status === x.st ? "all" : x.st)}
              aria-pressed={active}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <span className="dot" style={{ ["--tag" as string]: color }} />
                {x.label}
                {x.st === "overdue" && x.count > 0 && <TriangleExclamationPoint size={14} className="text-[#d0475a]" />}
              </span>
              <span className="num text-[1.6rem] leading-tight font-[560]">{money(x.amount, { decimals: false })}</span>
              <span className="text-soft text-[0.78rem]">{x.count === 1 ? "1 bill" : `${x.count} bills`}</span>
            </button>
          );
        })}
      </div>

      {/* 14-day timeline */}
      <section className="glass panel-pad mb-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="h-card">Next two weeks</h2>
          <span className="text-soft text-xs">Tap a bill to edit</span>
        </div>
        <div className="scroll-x -mx-1 flex gap-1.5 px-1 pb-1">
          {days.map((d) => {
            const due = s.bills.filter((b) => !b.paidAt && b.dueDate === d);
            const isToday = d === today;
            return (
              <div key={d} className={cx("flex min-h-[112px] w-[86px] flex-none flex-col gap-1.5 rounded-[var(--r-sm)] p-2", isToday ? "bg-[var(--tint)]" : due.length ? "glass-soft" : "")}>
                <div className="text-center">
                  <p className="text-soft text-[0.68rem] font-semibold">{isToday ? "Today" : weekdayShort(d)}</p>
                  <p className={cx("num mx-auto grid size-7 place-items-center rounded-full text-[0.95rem] font-semibold", isToday && "cal-today-num")}>{fromISO(d).getDate()}</p>
                </div>
                {due.map((b) => (
                  <button key={b.id} type="button" onClick={() => edit("bill", { item: b })} className="rounded-[7px] px-1.5 py-1 text-left text-[0.68rem] leading-tight transition-transform hover:scale-105" style={{ background: `color-mix(in srgb, ${BILL_CATS[b.category].color} 20%, var(--c-glass))` }}>
                    <span className="block truncate font-semibold">{b.name}</span>
                    <span className="num opacity-75">{money(b.amount, { decimals: false })}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
        {sum("overdue").length > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-[0.82rem] font-medium text-[#c0444b]">
            <TriangleExclamationPoint size={14} /> {sum("overdue").map((x) => x.b.name).join(", ")} {sum("overdue").length === 1 ? "is" : "are"} past due.
          </p>
        )}
      </section>

      {/* Formatted Bills Table (5 rows per page) */}
      <section className="glass panel-pad">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="h-card">
            Bills <span className="text-soft num text-sm font-medium">({list.length})</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full">
            <div className="filter-select">
              <Select<BillStatus | "all">
                compact
                value={status}
                onChange={setStatus}
                ariaLabel="Status"
                options={withCounts(withAll(ALL_LABEL.statuses, metaOptions(BILL_STATUS_META, BILL_STATUS_ORDER)), (st) =>
                  withStatus.filter((x) => (st === "all" || x.st === st) && (cat === "all" || x.b.category === cat)).length,
                )}
              />
            </div>
            <div className="filter-select">
              <Select<BillCategory | "all">
                compact
                value={cat}
                onChange={setCat}
                ariaLabel="Category"
                options={withCounts(withAll(ALL_LABEL.categories, metaOptions(BILL_CATS)), (c) =>
                  withStatus.filter((x) => (c === "all" || x.b.category === c) && (status === "all" || x.st === status)).length,
                )}
              />
            </div>
          </div>
        </div>

        {list.length === 0 ? (
          <EmptyState
            art="envelope"
            title={s.bills.length ? "No bills match" : "No bills yet"}
            body={s.bills.length ? "Try another status or category." : "Add rent, utilities and subscriptions to see what's due."}
            action={
              s.bills.length ? (
                <button type="button" className="btn btn-tint btn-sm" onClick={() => (setStatus("all"), setCat("all"))}>
                  Show all bills
                </button>
              ) : (
                <button type="button" className="btn btn-tint btn-sm" onClick={() => edit("bill")}>
                  <Plus size={14} /> Add a bill
                </button>
              )
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--line)] text-[0.75rem] font-semibold text-soft">
                    <th className="px-3 py-2.5">Bill</th>
                    <th className="px-3 py-2.5 max-md:hidden">Due date</th>
                    <th className="px-3 py-2.5 max-sm:hidden">Status</th>
                    <th className="px-3 py-2.5 text-right">Amount</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color-mix(in_srgb,var(--line)_60%,transparent)]">
                  {paged.map(({ b, st }) => {
                    const m = BILL_CATS[b.category];
                    return (
                      <tr
                        key={b.id}
                        className={cx("group transition-colors hover:bg-[color-mix(in_srgb,var(--c-glass)_45%,transparent)]", st === "paid" && "opacity-75")}
                      >
                        <td className="px-3 py-3 align-middle">
                          <div className="flex items-center gap-3">
                            <IconBadge icon={m.icon} color={m.color} size={36} />
                            <div className="min-w-0">
                              <button type="button" className="block max-w-full text-left font-semibold leading-snug hover:text-primary" onClick={() => edit("bill", { item: b })}>
                                {b.name}
                              </button>
                              <div className="text-soft mt-0.5 flex flex-wrap items-center gap-x-2 text-[0.76rem]">
                                <span>{FREQ[b.frequency]}</span>
                                <span className="md:hidden">
                                  · {st === "paid" ? `Paid ${formatDate(b.paidAt!)}` : formatDate(b.dueDate, { month: "short", day: "numeric" })}
                                </span>
                                {b.offsets.length > 0 && st !== "paid" && (
                                  <span className="inline-flex items-center gap-1 max-sm:hidden">
                                    · <BellRing size={11} /> {b.offsets.map(offsetLabel).join(", ")}
                                  </span>
                                )}
                              </div>
                              {b.notes && <ExpandableText text={b.notes} lines={1} className="text-soft mt-0.5 text-[0.75rem]" />}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 align-middle text-[0.84rem] max-md:hidden">
                          <div className="whitespace-nowrap">
                            {st === "paid"
                              ? `Paid ${formatDate(b.paidAt!)}`
                              : `${formatDate(b.dueDate, { weekday: "short", month: "short", day: "numeric" })}${b.dueTime ? ` · ${formatTime(b.dueTime)}` : ""}`}
                          </div>
                          {st === "paid" && b.frequency !== "once" && (
                            <span className="text-soft block text-[0.74rem]">Next {formatDate(nextDate(b.dueDate, b.frequency))}</span>
                          )}
                          {st !== "paid" && <Countdown date={b.dueDate} today={today} />}
                        </td>
                        <td className="px-3 py-3 align-middle max-sm:hidden">
                          <div className="flex flex-wrap gap-1.5">
                            <Tag color={STATUS_COLOR[st]}>{BILL_STATUS_LABEL[st]}</Tag>
                            <Tag color="#9a93b0" icon={Repeat}>
                              {FREQ[b.frequency]}
                            </Tag>
                          </div>
                        </td>
                        <td className="num px-3 py-3 text-right align-middle text-[0.95rem] font-semibold whitespace-nowrap">
                          {money(b.amount, { decimals: !Number.isInteger(b.amount) })}
                        </td>
                        <td className="px-3 py-3 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {st === "paid" ? (
                              <button
                                type="button"
                                className="btn btn-sm !min-h-[32px] !px-2.5 text-xs"
                                onClick={async () => {
                                  if (!(await confirm(markUnpaidQuestion(b)))) return;
                                  reopenBill(b.id);
                                  toast({ title: "Marked as unpaid", body: b.name, tone: "info" });
                                }}
                              >
                                <RotateCcw size={13} /> <span className="max-sm:hidden">Reopen</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm !min-h-[32px] !px-2.5 text-xs"
                                onClick={() => {
                                  payBill(b.id);
                                  toast({ title: `${b.name} paid`, body: `${money(b.amount)} recorded in history`, action: { label: "Undo", onClick: () => reopenBill(b.id) } });
                                }}
                              >
                                <Check size={14} /> <span className="max-sm:hidden">Mark paid</span>
                              </button>
                            )}
                            <Menu
                              label={`Actions for ${b.name}`}
                              trigger={(p) => (
                                <button {...p} type="button" className="btn btn-ghost btn-icon btn-sm">
                                  <Ellipsis size={15} />
                                </button>
                              )}
                              items={[
                                { label: ACTION_LABEL.edit, icon: Pencil, onSelect: () => edit("bill", { item: b }) },
                                { label: ACTION_LABEL.history, icon: History, onSelect: () => (setHist(b), setHistOpen(true)) },
                                {
                                  label: ACTION_LABEL.delete,
                                  icon: Trash,
                                  danger: true,
                                  onSelect: async () => {
                                    if (await confirm({ title: "Are you sure you want to delete this record?", body: `"${b.name}" and its ${b.history.length} recorded payments will be removed.`, confirmLabel: "Delete Bill" })) {
                                      remove("bills", b.id);
                                      toast({ title: "Bill deleted", tone: "info" });
                                    }
                                  },
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={page} total={list.length} onPageChange={setPage} />
          </>
        )}
      </section>
      <BillHistory bill={s.bills.find((b) => b.id === hist?.id) ?? hist} open={histOpen} onClose={() => setHistOpen(false)} />
    </>
  );
}

export function SpendingView() {
  const s = useAppState();
  const toast = useToast();
  const today = todayISO();
  const [month, setMonth] = useState(today.slice(0, 8) + "01");
  const key = month.slice(0, 7);
  const isCurrentMonth = key === today.slice(0, 7);
  const f = useMemo(
    () => financeSummary(s, isCurrentMonth ? today : addDays(addMonths(month, 1), -1)),
    [s, month, isCurrentMonth, today],
  );
  const trendSeries = useMemo(() => spendingSeriesForMonth(s, key), [s, key]);

  // Each month has its own budget; this screen shows and edits the month being viewed.
  const monthBudget = f.budget;
  const [budget, setBudget] = useState(monthBudget > 0 ? String(monthBudget) : "");
  useEffect(() => {
    setBudget(monthBudget > 0 ? String(monthBudget) : "");
  }, [key, monthBudget]);

  const spent = f.spent;
  const hasBudget = monthBudget > 0;
  const pct = hasBudget ? (spent / monthBudget) * 100 : 0;
  const remaining = monthBudget - spent;
  const cats = Object.entries(f.byCategory).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...cats.map(([, v]) => v));
  const over = hasBudget && spent > monthBudget;
  const monthName = monthLabel(month);

  return (
    <div className="grid gap-5">
      {/* Top 4 Spending & Budget KPI summary cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="glass p-5">
          <p className="text-soft flex items-center gap-2 text-xs font-medium">
            <IconBadge icon={Wallet} color="var(--c-primary)" size={26} />
            Total budget
          </p>
          <p className="num mt-1.5 text-[1.55rem] leading-tight font-[560]">
            {hasBudget ? money(monthBudget, { decimals: false }) : "Not set"}
          </p>
          <p className="text-soft text-[0.76rem]">{monthLabel(month)}</p>
        </div>
        <div className="glass p-5">
          <p className="text-soft text-xs font-medium">Amount spent</p>
          <p className="num mt-2 text-[1.6rem] leading-tight font-[560]">{money(spent, { decimals: false })}</p>
          <p className="text-soft mt-0.5 text-[0.78rem]">
            {money(f.spentExpenses, { decimals: false })} expenses · {money(f.spentBills, { decimals: false })} bills
          </p>
        </div>
        <div className="glass p-5">
          <p className="text-soft text-xs font-medium">{!hasBudget ? "Monthly target" : over ? "Over budget" : "Remaining"}</p>
          <p className={cx("num mt-2 text-[1.6rem] leading-tight font-[560]", over ? "text-[#e5687e]" : "text-[color-mix(in_srgb,#1d8a62_85%,var(--c-text))]")}>
            {hasBudget ? money(Math.abs(remaining), { decimals: false }) : "Flexible"}
          </p>
          <p className="text-soft mt-0.5 text-[0.78rem]">
            {!hasBudget ? "Set a target below anytime" : over ? "Reduce spending or update target" : "Available to spend"}
          </p>
        </div>
        <div className="glass p-5">
          <p className="text-soft text-xs font-medium">Budget used</p>
          <p className={cx("num mt-2 text-[1.6rem] leading-tight font-[560]", over && "text-[#e5687e]")}>
            {hasBudget ? `${Math.round(pct)}%` : "—"}
          </p>
          <p className="text-soft mt-0.5 text-[0.78rem]">{cats.length} active {cats.length === 1 ? "category" : "categories"}</p>
        </div>
      </div>

      {/* Main 2-column analytics & budget controls */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[380px_minmax(0,1fr)]">
        <section className="glass panel-pad grid gap-5">
          <div className="flex items-center justify-between">
            <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
              <ChevronLeft size={18} />
            </button>
            <p className="h-card">{monthLabel(month)}</p>
            <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))} disabled={key >= today.slice(0, 7)}>
              <ChevronRight size={18} />
            </button>
          </div>

          <div className="flex items-center gap-4">
            <Coin size={62} />
            <div>
              <p className="text-soft text-sm">Spent in {monthLabel(month).split(" ")[0]}</p>
              <p className="num text-[1.9rem] leading-tight font-[560]">{money(spent, { decimals: false })}</p>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex justify-between text-sm">
              <span className="font-medium">Budget usage</span>
              <span className="num text-soft">{hasBudget ? `${Math.round(pct)}%` : "Not set"}</span>
            </div>
            <ProgressBar value={pct} color={over ? "#e5687e" : pct > 80 ? "#e9a312" : "var(--c-primary)"} label="Budget used" />
            <p className={cx("mt-1.5 text-[0.8rem]", over ? "font-medium text-[#c0444b]" : "text-soft")}>
              {!hasBudget
                ? "No monthly spending target set yet."
                : over
                  ? `${money(spent - monthBudget, { decimals: false })} over your budget`
                  : `${money(monthBudget - spent, { decimals: false })} left`}
            </p>
          </div>

          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const v = parseMoney(budget);
              if (v === null || v <= 0) return toast({ title: "Enter a budget above zero", tone: "error" });
              if (tooMuchMoney(v)) return toast({ title: tooMuchMoneyMessage("The budget"), tone: "error" });
              setMonthBudget(key, v);
              toast({ title: `Budget for ${monthName} saved`, body: money(v) });
            }}
          >
            <label className="field-label !mb-0" htmlFor="budget">
              Budget for {monthName}
            </label>
            <div className="flex gap-2">
              <MoneyInput id="budget" value={budget} onChange={setBudget} />
              <button type="submit" className="btn btn-tint" disabled={parseMoney(budget) === monthBudget}>
                Save
              </button>
            </div>
            <p className="text-soft text-[0.76rem]">
              {isCurrentMonth ? "Next month starts with this amount. Past months keep their own budgets." : `Changes only ${monthName}. Other months keep their own budgets.`}
            </p>
          </form>

          <div>
            <p className="mb-2 text-sm font-medium">Spending by category</p>
            {cats.length === 0 ? (
              <p className="text-soft text-sm">Nothing logged for this month.</p>
            ) : (
              <ul className="grid gap-2.5">
                {cats.map(([k, v]) => {
                  const m = EXPENSE_CATS[k as keyof typeof EXPENSE_CATS];
                  const share = spent > 0 ? Math.round((v / spent) * 100) : 0;
                  return (
                    <li key={k} className="grid grid-cols-[100px_1fr_auto] items-center gap-2 text-[0.82rem]" title={`${m.label}: ${money(v)} (${share}%)`}>
                      <span className="flex items-center gap-1.5 truncate">
                        <m.icon size={13} className="text-soft flex-none" /> {m.label}
                      </span>
                      <span className="bar bar-thin" style={{ ["--bar" as string]: m.color }}>
                        <span style={{ ["--v" as string]: `${(v / max) * 100}%` }} />
                      </span>
                      <span className="num text-right font-medium">
                        {money(v, { decimals: false })} <span className="text-soft text-[0.72rem]">({share}%)</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <div className="grid gap-5">
          <section className="glass panel-pad">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="h-card flex items-center gap-2">
                  <TrendingUp size={17} className="text-primary" /> Monthly spending trend
                </h2>
                <p className="text-soft mt-0.5 text-sm">Spending across {monthLabel(month)} (expenses &amp; paid bills)</p>
              </div>
              <span className="num text-soft text-xs font-semibold">Total {money(spent, { decimals: false })}</span>
            </div>
            <SpendingTrendChart points={trendSeries} />
          </section>

          <section className="glass panel-pad">
            <div className="mb-4">
              <h2 className="h-card">6-month savings progress</h2>
              <p className="text-soft mt-0.5 text-sm">Monthly deposits into your savings jars</p>
            </div>
            <MiniColumns data={monthColumns(f.months)} height={120} />
          </section>
        </div>
      </div>
    </div>
  );
}
