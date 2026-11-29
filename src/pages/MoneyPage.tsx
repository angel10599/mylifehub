import { History, LayoutDashboard, Plus, ReceiptText, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { Sparkle } from "../components/illustrations/Shapes";
import { IconBadge } from "../components/ui/Misc";
import { Select } from "../components/ui/Overlay";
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
      {/* Money Page Header with icon, heading, tagline, subtle stars, and primary actions */}
      <header className="relative mb-5 flex flex-wrap items-center justify-between gap-4 pt-2">
        <div className="relative flex min-w-0 items-center gap-3.5">
          <IconBadge icon={Wallet} color="var(--c-primary)" size={48} iconSize={24} className="shadow-sm" />
          <div className="relative min-w-0">
            <Sparkle size={12} className="pointer-events-none absolute -top-1 -right-4 opacity-80" color="var(--c-secondary)" />
            <h1 className="h-page flex items-center gap-2 leading-none">Money</h1>
            <p className="text-soft mt-1.5 text-[0.93rem]">Track your spending, set budgets, and reach your goals!</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === "overview" && (
            <div className="filter-select">
              <Select
                compact
                value={monthKey}
                onChange={setMonthKey}
                ariaLabel="Overview month"
                options={monthOptions}
              />
            </div>
          )}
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
        className="mb-4"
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
