import { HandCoins, History } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { Tag } from "../components/ui/Misc";
import { savedAmount } from "../data/store";
import type { SavingsGoal } from "../data/types";
import { addMonths, formatFull, fromISO, monthLabel, type ISODate } from "../lib/date";
import { money, signedMoney } from "../lib/format";
import { JarMonthsChart } from "./MoneyCharts";
import { Block, DetailHead, HISTORY_ID, HistoryRows, KeyNumbers, showHistory } from "./MoneyViews";
import { HistoryModal } from "./SavingsView";

/** What one jar gained in a month: deposits minus withdrawals. */
export function jarNetForMonth(jar: SavingsGoal, monthKey: string) {
  return jar.history.filter((e) => e.date.slice(0, 7) === monthKey).reduce((a, e) => a + e.amount, 0);
}

/** One savings jar in the month being viewed: its numbers, its last six months and its entries. */
export function JarDetail({ jar, month }: { jar: SavingsGoal; month: ISODate }) {
  const edit = useEditor();
  const [fullOpen, setFullOpen] = useState(false);
  const key = month.slice(0, 7);
  const monthName = monthLabel(month);

  const inMonth = useMemo(() => jar.history.filter((e) => e.date.slice(0, 7) === key).sort((a, b) => b.date.localeCompare(a.date)), [jar.history, key]);
  const deposits = inMonth.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const withdrawals = inMonth.filter((e) => e.amount < 0).reduce((a, e) => a - e.amount, 0);

  // Deposits per month for the six months ending with the one being viewed (withdrawals aren't deposits).
  const months = useMemo(
    () =>
      Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5).slice(0, 7)).map((k) => ({
        key: k,
        total: jar.history.filter((e) => e.date.slice(0, 7) === k && e.amount > 0).reduce((a, e) => a + e.amount, 0),
      })),
    [jar.history, month],
  );
  const chartLabel = `${jar.name} deposits over the last 6 months: ${months
    .map((m) => `${fromISO(m.key + "-01").toLocaleDateString(undefined, { month: "long" })} ${money(m.total, { decimals: false })}`)
    .join(", ")}.`;

  return (
    <>
      <DetailHead
        type="Savings jar"
        name={jar.name}
        chip={jar.achieved ? <Tag color="var(--c-success)">Achieved</Tag> : undefined}
        actions={
          <>
            <button type="button" className="btn" onClick={showHistory}>
              <History size={18} /> History
            </button>
            <button type="button" className="btn btn-primary" onClick={() => edit("contribution", { defaults: { goalId: jar.id, mode: "add" } })}>
              <HandCoins size={18} /> Add savings
            </button>
          </>
        }
      />
      <p className="text-soft -mt-3 text-body-sm">
        <span className="num">{money(savedAmount(jar), { decimals: false })}</span> saved of <span className="num">{money(jar.target, { decimals: false })}</span>
        {jar.targetDate ? ` · target ${formatFull(jar.targetDate)}` : ""}
      </p>

      <KeyNumbers
        items={[
          { label: "Saved this month", value: signedMoney(deposits - withdrawals) },
          { label: "Deposits", value: money(deposits, { decimals: false }) },
          { label: "Withdrawals", value: money(withdrawals, { decimals: false }) },
        ]}
      />

      <Block title="Last 6 months">
        <div className="money-chart">
          <JarMonthsChart months={months} label={chartLabel} />
        </div>
      </Block>

      <Block
        title="Deposits"
        id={HISTORY_ID}
        aside={
          <button type="button" className="money-link" onClick={() => setFullOpen(true)}>
            Full history
          </button>
        }
      >
        {!inMonth.length ? (
          <p className="text-soft text-sm">Nothing logged this month.</p>
        ) : (
          <HistoryRows rows={inMonth.map((e) => ({ id: e.id, desc: e.note || (e.amount >= 0 ? "Added" : "Taken out"), date: e.date, amount: e.amount }))} />
        )}
        <span className="sr-only">Showing {monthName}.</span>
      </Block>

      <HistoryModal goal={jar} open={fullOpen} onClose={() => setFullOpen(false)} />
    </>
  );
}
