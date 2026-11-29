import { History, LayoutDashboard, Plus, ReceiptText, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { Sparkle } from "../components/illustrations/Shapes";
import { PageTabs, TabPanel, useTabParam } from "../components/ui/PageTabs";
import { monthOptions as toMonthOptions } from "../data/options";
import { availableFinanceMonths, billStatus } from "../data/selectors";
import { useAppState } from "../data/store";
import { todayISO } from "../lib/date";
import { MoneyHistory } from "../sections/MoneyHistory";
import { MoneyOverview } from "../sections/MoneyOverview";
import { BillsView, SpendingView } from "../sections/MoneyViews";

const TABS = ["overview", "bills", "spending", "history"] as const;
type Tab = (typeof TABS)[number];

export default function MoneyPage() {
  const s = useAppState();
  const edit = useEditor();
  const [tab, setTab] = useTabParam<Tab>(TABS, "overview");
  const today = todayISO();
  const needsAttention = s.bills.filter((b) => ["overdue", "due-soon"].includes(billStatus(b, today, s.settings.dueSoonDays))).length;

  const monthOptions = useMemo(() => toMonthOptions(availableFinanceMonths(s, today)), [s, today]);
  const [monthKey, setMonthKey] = useState(today.slice(0, 7));

  return (
    <div>
      {/* Money Page Header with heading, tagline, subtle sparkle, and primary actions */}
      <header className="relative mb-6 flex flex-wrap items-end justify-between gap-5 pt-2 sm:mb-7">
        <div className="relative min-w-0">
          <Sparkle size={12} className="pointer-events-none absolute -top-1 -right-4 opacity-80" color="var(--c-secondary)" />
          <h1 className="h-page">Money</h1>
          <p className="text-soft mt-2 text-[0.96rem] leading-relaxed">Track your spending, set budgets, and reach your goals!</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" className="btn" onClick={() => edit("bill")}>
            <ReceiptText size={16} /> New bill
          </button>
          <button type="button" className="btn btn-primary" onClick={() => edit("expense")}>
            <Plus size={17} /> Log expense
          </button>
        </div>
      </header>

      {/* Unified Segmented Container (Overview | Bills | Spending & Budget | History) */}
      <PageTabs
        label="Money sections"
        className="mb-5"
        equalGrid
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "overview", label: "Overview", icon: LayoutDashboard },
          { value: "bills", label: "Bills", icon: ReceiptText, count: needsAttention },
          { value: "spending", label: "Spending & Budget", icon: Wallet },
          { value: "history", label: "History", icon: History },
        ]}
      />

      <TabPanel id={tab}>
        {tab === "overview" ? (
          <MoneyOverview
            monthKey={monthKey}
            onMonthChange={setMonthKey}
            monthOptions={monthOptions}
            goTab={setTab}
          />
        ) : tab === "bills" ? (
          <BillsView />
        ) : tab === "spending" ? (
          <SpendingView />
        ) : (
          <MoneyHistory />
        )}
      </TabPanel>
    </div>
  );
}
