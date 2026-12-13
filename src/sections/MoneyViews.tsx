import { BellRing, Check, Ellipsis, History, Pencil, Plus, Repeat, RotateCcw, Trash, TriangleExclamationPoint } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { MoneyInput, parseMoney } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { markUnpaidQuestion } from "../components/ui/confirmations";
import { EmptyState, ExpandableText, IconBadge, Tag } from "../components/ui/Misc";
import { Menu, Select } from "../components/ui/Overlay";
import { Pagination, usePagination } from "../components/ui/Pagination";
import { ProgressBar } from "../components/ui/Progress";
import { Countdown } from "../components/widgets/shared";
import { BILL_CATS, EXPENSE_CATS } from "../data/meta";
import { ACTION_LABEL, ALL_LABEL, metaOptions, withAll, withCounts } from "../data/options";
import { BILL_STATUS_LABEL, billStatus, financeSummary, offsetLabel, spendingSeriesForMonth, type BillStatus } from "../data/selectors";
import { nextBillDue } from "../data/billSchedule";
import { payBill, remove, reopenBill, setMonthBudget, useAppState } from "../data/store";
import type { Bill, BillCategory } from "../data/types";
import { tooMuchMoney, tooMuchMoneyMessage } from "../data/limits";
import { addDays, addMonths, compareDeadlines, formatDate, formatFull, formatTime, fromISO, monthLabel, todayISO, weekdayShort, type ISODate } from "../lib/date";
import { cx, money, signedMoney } from "../lib/format";
import { SpendingTrendChart } from "./MoneyCharts";

export const STATUS_COLOR: Record<BillStatus, string> = { overdue: "var(--c-danger)", "due-soon": "#ee7a4c", upcoming: "#3d85dc", paid: "var(--c-success)" };
const BILL_STATUS_ORDER: BillStatus[] = ["overdue", "due-soon", "upcoming", "paid"];
const BILL_STATUS_META = Object.fromEntries(BILL_STATUS_ORDER.map((st) => [st, { label: BILL_STATUS_LABEL[st], color: STATUS_COLOR[st] }])) as Record<
  BillStatus,
  { label: string; color: string }
>;
export const BILL_ORDER: Record<BillStatus, number> = { overdue: 0, "due-soon": 1, upcoming: 2, paid: 3 };
export const FREQ = { once: "One-time", weekly: "Weekly", monthly: "Monthly", quarterly: "Every 3 months", yearly: "Yearly" };

/** The id of the history list in the detail pane, so a History button can bring it into view. */
export const HISTORY_ID = "money-history";

function shortDate(iso: ISODate) {
  return iso.slice(0, 4) === todayISO().slice(0, 4) ? formatDate(iso) : formatFull(iso);
}

// ---------------------------------------------------------------- shared detail skeleton

/** Detail header: a small type label above the item's name, with its actions on the right. */
export function DetailHead({ type, name, chip, actions }: { type: string; name: string; chip?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="money-dhead">
      <div className="min-w-0">
        <p className="money-type">{type}</p>
        <h2 className="money-name">
          <span className="min-w-0 break-words">{name}</span>
          {chip}
        </h2>
      </div>
      {actions && <div className="money-actions">{actions}</div>}
    </header>
  );
}

export interface KeyNumber {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  over?: boolean;
}

/** The item's key numbers: a muted label above a large value. */
export function KeyNumbers({ items }: { items: KeyNumber[] }) {
  return (
    <dl className="money-keys">
      {items.map((k) => (
        <div key={k.label} className="min-w-0">
          <dt className="money-key-label">{k.label}</dt>
          <dd className={cx("money-key-value num", k.over && "is-over")}>{k.value}</dd>
          {k.sub && <dd className="text-soft mt-0.5 text-small">{k.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A titled block in the detail pane (a chart, a list, a setting). */
export function Block({ title, aside, id, children }: { title: string; aside?: ReactNode; id?: string; children: ReactNode }) {
  return (
    <section className="money-block" aria-label={title}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="money-block-title" id={id} tabIndex={id ? -1 : undefined}>
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export interface HistoryRow {
  id: string;
  desc: string;
  sub?: string;
  date: ISODate;
  amount: number;
}

/** History rows: what it was, when, and the signed amount. */
export function HistoryRows({ rows }: { rows: HistoryRow[] }) {
  return (
    <ul className="money-hist">
      {rows.map((r) => (
        <li key={r.id}>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{r.desc}</span>
            {r.sub && <span className="text-soft block truncate text-small">{r.sub}</span>}
          </span>
          <span className="text-soft text-small whitespace-nowrap">{shortDate(r.date)}</span>
          <span className={cx("money-amt num", r.amount > 0 && "is-pos", r.amount < 0 && "is-neg")}>{signedMoney(r.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Brings the detail's history list into view and moves focus to its heading. */
export function showHistory() {
  const el = document.getElementById(HISTORY_ID);
  if (!el) return;
  const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  el.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- bills

/** The next 14 days, today first. Bills due on a day sit in it; `mark` outlines one day (a bill's due day). */
function TwoWeekStrip({ bills, today, mark, onPick }: { bills: Bill[]; today: ISODate; mark?: ISODate; onPick: (b: Bill) => void }) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  return (
    <div className="scroll-x -mx-1 flex gap-1.5 px-1 pb-1">
      {days.map((d) => {
        const due = bills.filter((b) => !b.paidAt && b.dueDate === d);
        const isToday = d === today;
        return (
          <div
            key={d}
            className={cx("money-day", isToday ? "bg-[var(--tint)]" : due.length ? "glass-soft" : "", d === mark && "is-due")}
            aria-current={isToday ? "date" : undefined}
          >
            <div className="text-center">
              <p className="text-soft text-micro font-semibold">{isToday ? "Today" : weekdayShort(d)}</p>
              <p className={cx("num mx-auto grid size-7 place-items-center rounded-full text-body font-semibold", isToday && "cal-today-num")}>{fromISO(d).getDate()}</p>
            </div>
            {due.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => onPick(b)}
                className="rounded-[var(--r-xs)] px-1.5 py-1 text-left text-micro leading-tight transition-transform hover:scale-105"
                style={{ background: `color-mix(in srgb, ${BILL_CATS[b.category].color} 20%, var(--c-glass))` }}
              >
                <span className="block truncate font-semibold">{b.name}</span>
                <span className="num opacity-75">{money(b.amount, { decimals: false })}</span>
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** With no bill picked: the status totals, the next two weeks and every bill with its filters. */
export function BillsOverview({ month, onOpenBill }: { month: ISODate; onOpenBill: (id: string, history?: boolean) => void }) {
  const s = useAppState();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const today = todayISO();
  const [status, setStatus] = useState<BillStatus | "all">("all");
  const [cat, setCat] = useState<BillCategory | "all">("all");

  const withStatus = useMemo(() => s.bills.map((b) => ({ b, st: billStatus(b, today, s.settings.dueSoonDays) })), [s.bills, today, s.settings.dueSoonDays]);
  const sum = (st: BillStatus) => withStatus.filter((x) => x.st === st);
  const key = month.slice(0, 7);
  const isCurrentMonth = key === today.slice(0, 7);
  const paidInMonth = s.bills.flatMap((b) => b.history).filter((h) => h.paidOn.slice(0, 7) === key);

  const list = useMemo(
    () =>
      withStatus
        .filter((x) => (status === "all" || x.st === status) && (cat === "all" || x.b.category === cat))
        .sort((a, b) => BILL_ORDER[a.st] - BILL_ORDER[b.st] || compareDeadlines({ date: a.b.dueDate, time: a.b.dueTime }, { date: b.b.dueDate, time: b.b.dueTime })),
    [withStatus, status, cat],
  );
  const { page, setPage, paged } = usePagination(list, `${status}|${cat}`);

  const stats: { st: BillStatus | "paidm"; label: string; count: number; amount: number }[] = [
    { st: "overdue", label: BILL_STATUS_LABEL.overdue, count: sum("overdue").length, amount: sum("overdue").reduce((a, x) => a + x.b.amount, 0) },
    { st: "due-soon", label: BILL_STATUS_LABEL["due-soon"], count: sum("due-soon").length, amount: sum("due-soon").reduce((a, x) => a + x.b.amount, 0) },
    { st: "upcoming", label: BILL_STATUS_LABEL.upcoming, count: sum("upcoming").length, amount: sum("upcoming").reduce((a, x) => a + x.b.amount, 0) },
    {
      st: "paidm",
      label: isCurrentMonth ? "Paid this month" : `Paid in ${formatDate(month, { month: "long" })}`,
      count: paidInMonth.length,
      amount: paidInMonth.reduce((a, h) => a + h.amount, 0),
    },
  ];

  const head = <DetailHead type="Bills" name="All bills" />;
  if (!s.bills.length)
    return (
      <>
        {head}
        <EmptyState
          art="envelope"
          title="No bills yet"
          body="Add rent, utilities and subscriptions to see what's due."
          action={
            <button type="button" className="btn btn-primary" onClick={() => edit("bill", { onSaved: (b) => onOpenBill(b.id) })}>
              <Plus size={18} /> Add a bill
            </button>
          }
        />
      </>
    );

  return (
    <>
      {head}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stats.map((x) => {
          const color = x.st === "paidm" ? STATUS_COLOR.paid : STATUS_COLOR[x.st];
          const active = status === x.st || (x.st === "paidm" && status === "paid");
          return (
            <button
              key={x.st}
              type="button"
              className="money-stat"
              onClick={() => setStatus(x.st === "paidm" ? (status === "paid" ? "all" : "paid") : status === x.st ? "all" : x.st)}
              aria-pressed={active}
            >
              <span className="flex items-center gap-2 text-body-sm font-medium">
                <span className="dot" style={{ ["--tag" as string]: color }} />
                {x.label}
                {x.st === "overdue" && x.count > 0 && <TriangleExclamationPoint size={14} className="text-danger" aria-hidden="true" />}
              </span>
              <span className="num text-[1.45rem] leading-tight font-[560]">{money(x.amount, { decimals: false })}</span>
              <span className="text-soft text-small">{x.count === 1 ? "1 bill" : `${x.count} bills`}</span>
            </button>
          );
        })}
      </div>

      <Block title="Next two weeks" aside={<span className="text-soft text-xs">Tap a bill to edit</span>}>
        <TwoWeekStrip bills={s.bills} today={today} onPick={(b) => edit("bill", { item: b })} />
        {sum("overdue").length > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-small font-medium text-danger-ink">
            <TriangleExclamationPoint size={14} aria-hidden="true" /> {sum("overdue").map((x) => x.b.name).join(", ")} {sum("overdue").length === 1 ? "is" : "are"} past due.
          </p>
        )}
      </Block>

      <Block
        title={`Bills (${list.length})`}
        aside={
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
        }
      >
        {list.length === 0 ? (
          <EmptyState
            art="envelope"
            compact
            title="No bills match"
            body="Try another status or category."
            action={
              <button type="button" className="btn btn-tint" onClick={() => (setStatus("all"), setCat("all"))}>
                Show all bills
              </button>
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="money-table w-full border-collapse text-left">
                <thead>
                  <tr className="text-soft border-b border-[var(--line)] text-caption font-semibold">
                    <th className="px-3 py-2.5">Bill</th>
                    <th className="px-3 py-2.5">Due date</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Amount</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color-mix(in_srgb,var(--line)_60%,transparent)]">
                  {paged.map(({ b, st }) => {
                    const m = BILL_CATS[b.category];
                    return (
                      <tr key={b.id} className={cx("group transition-colors hover:bg-[color-mix(in_srgb,var(--c-glass)_45%,transparent)]", st === "paid" && "opacity-75")}>
                        <td className="px-3 py-3 align-middle">
                          <div className="flex items-center gap-3">
                            <IconBadge icon={m.icon} color={m.color} size={36} />
                            <div className="min-w-0">
                              <button type="button" className="block max-w-full text-left leading-snug font-semibold hover:text-primary" onClick={() => edit("bill", { item: b })}>
                                {b.name}
                              </button>
                              <div className="text-soft mt-0.5 flex flex-wrap items-center gap-x-2 text-caption">
                                <span>{FREQ[b.frequency]}</span>
                                {b.offsets.length > 0 && st !== "paid" && (
                                  <span className="inline-flex items-center gap-1">
                                    · <BellRing size={11} aria-hidden="true" /> {b.offsets.map(offsetLabel).join(", ")}
                                  </span>
                                )}
                              </div>
                              {b.notes && <ExpandableText text={b.notes} lines={1} className="text-soft mt-0.5 text-caption" />}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 align-middle text-body-sm">
                          <div className="whitespace-nowrap">
                            {st === "paid" ? `Paid ${formatDate(b.paidAt!)}` : `${formatDate(b.dueDate, { weekday: "short", month: "short", day: "numeric" })}${b.dueTime ? ` · ${formatTime(b.dueTime)}` : ""}`}
                          </div>
                          {st === "paid" && b.frequency !== "once" && <span className="text-soft block text-caption">Next {formatDate(nextBillDue(b))}</span>}
                          {st !== "paid" && <Countdown date={b.dueDate} today={today} />}
                        </td>
                        <td className="px-3 py-3 align-middle">
                          <div className="flex flex-wrap gap-1.5">
                            <Tag color={STATUS_COLOR[st]}>{BILL_STATUS_LABEL[st]}</Tag>
                            <Tag color="#9a93b0" icon={Repeat}>
                              {FREQ[b.frequency]}
                            </Tag>
                          </div>
                        </td>
                        <td className="num px-3 py-3 text-right align-middle text-body font-semibold whitespace-nowrap">{money(b.amount, { decimals: !Number.isInteger(b.amount) })}</td>
                        <td className="px-3 py-3 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {st === "paid" ? (
                              <button
                                type="button"
                                className="btn btn-sm text-xs"
                                onClick={async () => {
                                  if (!(await confirm(markUnpaidQuestion(b)))) return;
                                  reopenBill(b.id);
                                  toast({ title: "Marked as unpaid", body: b.name, tone: "info" });
                                }}
                              >
                                <RotateCcw size={16} /> Reopen
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm text-xs"
                                onClick={() => {
                                  payBill(b.id);
                                  toast({ title: `${b.name} paid`, body: `${money(b.amount)} recorded in history`, action: { label: "Undo", onClick: () => reopenBill(b.id) } });
                                }}
                              >
                                <Check size={16} /> Mark paid
                              </button>
                            )}
                            <Menu
                              label={`Actions for ${b.name}`}
                              trigger={(p) => (
                                <button {...p} type="button" className="btn btn-ghost btn-icon btn-sm">
                                  <Ellipsis size={18} />
                                </button>
                              )}
                              items={[
                                { label: ACTION_LABEL.edit, icon: Pencil, onSelect: () => edit("bill", { item: b }) },
                                { label: ACTION_LABEL.history, icon: History, onSelect: () => onOpenBill(b.id, true) },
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
      </Block>
    </>
  );
}

/** One bill: its numbers, its next two weeks and every payment recorded for it. */
export function BillDetail({ bill }: { bill: Bill }) {
  const s = useAppState();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const today = todayISO();
  const st = billStatus(bill, today, s.settings.dueSoonDays);
  const m = BILL_CATS[bill.category];
  const payments = useMemo(() => [...bill.history].sort((a, b) => b.paidOn.localeCompare(a.paidOn)), [bill.history]);
  const total = payments.reduce((a, h) => a + h.amount, 0);
  const { page, setPage, paged } = usePagination(payments, bill.id);
  const inStrip = !bill.paidAt && bill.dueDate >= today && bill.dueDate <= addDays(today, 13);

  const pay = () => {
    payBill(bill.id);
    toast({ title: `${bill.name} paid`, body: `${money(bill.amount)} recorded in history`, action: { label: "Undo", onClick: () => reopenBill(bill.id) } });
  };
  const reopen = async () => {
    if (!(await confirm(markUnpaidQuestion(bill)))) return;
    reopenBill(bill.id);
    toast({ title: "Marked as unpaid", body: bill.name, tone: "info" });
  };

  return (
    <>
      <DetailHead
        type="Bill"
        name={bill.name}
        chip={<Tag color={STATUS_COLOR[st]}>{BILL_STATUS_LABEL[st]}</Tag>}
        actions={
          <>
            <button type="button" className="btn" onClick={() => edit("bill", { item: bill })}>
              <Pencil size={18} /> {ACTION_LABEL.edit}
            </button>
            {st === "paid" ? (
              <button type="button" className="btn" onClick={reopen}>
                <RotateCcw size={18} /> {ACTION_LABEL.markUnpaid}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={pay}>
                <Check size={18} /> {ACTION_LABEL.markPaid}
              </button>
            )}
          </>
        }
      />

      <KeyNumbers
        items={[
          { label: "Amount", value: money(bill.amount, { decimals: !Number.isInteger(bill.amount) }) },
          {
            label: "Due date",
            value: formatDate(bill.dueDate),
            sub:
              st === "paid" ? (
                `Paid ${formatDate(bill.paidAt!)}${bill.frequency !== "once" ? ` · next ${formatDate(nextBillDue(bill))}` : ""}`
              ) : (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {bill.dueTime && <span>{formatTime(bill.dueTime)}</span>}
                  <Countdown date={bill.dueDate} today={today} />
                </span>
              ),
          },
          { label: "Repeats", value: FREQ[bill.frequency] },
          { label: "Category", value: m.label },
        ]}
      />
      {(bill.offsets.length > 0 || bill.notes) && (
        <div className="text-soft -mt-2 grid gap-1 text-body-sm">
          {bill.offsets.length > 0 && (
            <p className="flex items-center gap-1.5">
              <BellRing size={14} aria-hidden="true" /> Reminders: {bill.offsets.map(offsetLabel).join(", ")}
            </p>
          )}
          {bill.notes && <ExpandableText text={bill.notes} lines={2} />}
        </div>
      )}

      <Block title="Next two weeks">
        <TwoWeekStrip bills={[bill]} today={today} mark={inStrip ? bill.dueDate : undefined} onPick={(b) => edit("bill", { item: b })} />
        {!inStrip && (
          <p className="text-soft mt-2 text-small">
            {bill.paidAt ? "Paid, so nothing is due in the next two weeks." : bill.dueDate < today ? `Was due ${formatFull(bill.dueDate)}.` : `Due ${formatFull(bill.dueDate)}, after these two weeks.`}
          </p>
        )}
      </Block>

      <Block title="Payments" id={HISTORY_ID} aside={payments.length > 0 && <span className="text-soft num text-xs">{`${payments.length} · ${money(total, { decimals: false })} in total`}</span>}>
        {!payments.length ? (
          <p className="text-soft text-sm">No payments recorded yet. Mark the bill as paid and it will show here.</p>
        ) : (
          <>
            <HistoryRows rows={paged.map((h) => ({ id: h.id, desc: "Paid", sub: `For the bill due ${formatFull(h.forDue)}`, date: h.paidOn, amount: -h.amount }))} />
            <Pagination page={page} total={payments.length} onPageChange={setPage} />
          </>
        )}
      </Block>
    </>
  );
}

// ---------------------------------------------------------------- spending & budget

/** Spending & budget for the month being viewed: totals, the month's budget, the trend and categories. */
export function SpendingDetail({ month }: { month: ISODate }) {
  const s = useAppState();
  const edit = useEditor();
  const toast = useToast();
  const today = todayISO();
  const key = month.slice(0, 7);
  const isCurrentMonth = key === today.slice(0, 7);
  const f = useMemo(() => financeSummary(s, isCurrentMonth ? today : addDays(addMonths(month, 1), -1)), [s, month, isCurrentMonth, today]);
  const trendSeries = useMemo(() => spendingSeriesForMonth(s, key), [s, key]);
  const expenseCount = useMemo(() => s.expenses.filter((e) => e.date.slice(0, 7) === key).length, [s.expenses, key]);

  // Each month has its own budget; this screen shows and edits the month being viewed.
  const monthBudget = f.budget;
  const [budget, setBudget] = useState(monthBudget > 0 ? String(monthBudget) : "");
  useEffect(() => {
    setBudget(monthBudget > 0 ? String(monthBudget) : "");
  }, [key, monthBudget]);

  const spent = f.spent;
  const hasBudget = monthBudget > 0;
  const pct = hasBudget ? (spent / monthBudget) * 100 : 0;
  const cats = Object.entries(f.byCategory).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...cats.map(([, v]) => v));
  const over = hasBudget && spent > monthBudget;
  const monthName = monthLabel(month);
  const peak = trendSeries.reduce((best, p) => (p.amount > best.amount ? p : best), trendSeries[0] ?? { amount: 0, rangeLabel: "", label: "" });
  const trendLabel = spent
    ? `Spending trend for ${monthName}: ${money(spent, { decimals: false })} in total; the most, ${money(peak.amount, { decimals: false })}, on ${peak.rangeLabel}.`
    : `Spending trend for ${monthName}: nothing spent yet.`;

  return (
    <>
      <DetailHead
        type="This month"
        name="Spending & budget"
        actions={
          <button type="button" className="btn btn-primary" onClick={() => edit("expense")}>
            <Plus size={18} /> Log expense
          </button>
        }
      />

      <KeyNumbers
        items={[
          {
            label: "Spent",
            value: money(spent, { decimals: false }),
            sub: `${expenseCount === 1 ? "1 expense" : `${expenseCount} expenses`} · ${money(f.spentBills, { decimals: false })} bills`,
          },
          { label: "Budget", value: hasBudget ? money(monthBudget, { decimals: false }) : "Not set" },
          {
            label: "Budget used",
            value: hasBudget ? `${Math.round(pct)}%` : "—",
            over,
            sub: `${cats.length} active ${cats.length === 1 ? "category" : "categories"}`,
          },
        ]}
      />

      <section className="money-block grid max-w-[640px] gap-3" aria-label="Budget">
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
            <div className="money-budget-input min-w-0 flex-1">
              <MoneyInput id="budget" value={budget} onChange={setBudget} />
            </div>
            <button type="submit" className="btn btn-tint" disabled={parseMoney(budget) === monthBudget}>
              Save
            </button>
          </div>
          <p className="text-soft text-small">
            {isCurrentMonth ? "Next month starts with this amount. Past months keep their own budgets." : `Changes only ${monthName}. Other months keep their own budgets.`}
          </p>
        </form>
        <div>
          <div className="mb-1.5 flex justify-between text-sm">
            <span className="font-medium">Budget usage</span>
            <span className="num text-soft">{hasBudget ? `${Math.round(pct)}%` : "Not set"}</span>
          </div>
          <ProgressBar value={pct} color={over ? "var(--c-danger)" : pct > 80 ? "#e9a312" : "var(--c-primary)"} label="Budget used" className="money-usage" />
          <p className={cx("mt-1.5 text-small", over ? "font-medium text-danger-ink" : "text-soft")}>
            {!hasBudget
              ? "No monthly spending target set yet."
              : over
                ? `${money(spent - monthBudget, { decimals: false })} over your budget`
                : `${money(monthBudget - spent, { decimals: false })} left`}
          </p>
        </div>
      </section>

      <Block title="Spending trend" aside={<span className="num text-soft text-xs font-semibold">Total {money(spent, { decimals: false })}</span>}>
        <div className="money-chart">
          <p className="text-soft -mt-1 mb-1 text-small">Spending across {monthName} (expenses &amp; paid bills)</p>
          <SpendingTrendChart points={trendSeries} label={trendLabel} />
        </div>
      </Block>

      <Block title="By category">
        {cats.length === 0 ? (
          <p className="text-soft text-sm">Nothing logged for this month.</p>
        ) : (
          <ul className="money-chart grid gap-2.5">
            {cats.map(([k, v]) => {
              const cm = EXPENSE_CATS[k as keyof typeof EXPENSE_CATS];
              const share = spent > 0 ? Math.round((v / spent) * 100) : 0;
              return (
                <li key={k} className="grid grid-cols-[110px_1fr_auto] items-center gap-2 text-body-sm" title={`${cm.label}: ${money(v)} (${share}%)`}>
                  <span className="flex items-center gap-1.5 truncate">
                    <cm.icon size={14} className="text-soft flex-none" aria-hidden="true" /> {cm.label}
                  </span>
                  <span className="bar bar-thin" style={{ ["--bar" as string]: cm.color }}>
                    <span style={{ ["--v" as string]: `${(v / max) * 100}%` }} />
                  </span>
                  <span className="num text-right font-medium">
                    {money(v, { decimals: false })} <span className="text-soft text-caption">({share}%)</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Block>
    </>
  );
}
