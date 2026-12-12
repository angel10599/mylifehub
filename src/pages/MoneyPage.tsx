import { History, Plus, ReceiptText, Wallet } from "lucide-react";
import { useEditor } from "../components/forms/EditorContext";
import { Sparkle } from "../components/illustrations/Shapes";
import { PageTabs, TabPanel, useTabParam } from "../components/ui/PageTabs";
import { billStatus } from "../data/selectors";
import { useAppState } from "../data/store";
import { todayISO } from "../lib/date";
import { MoneyHistory } from "../sections/MoneyHistory";
import { BillsView, SpendingView } from "../sections/MoneyViews";

// Bills is the default; an old ?tab=overview link (or any unknown tab) opens Bills too.
const TABS = ["bills", "spending", "history"] as const;
type Tab = (typeof TABS)[number];

export default function MoneyPage() {
  const s = useAppState();
  const edit = useEditor();
  const [tab, setTab] = useTabParam<Tab>(TABS, "bills");
  const today = todayISO();
  const needsAttention = s.bills.filter((b) => ["overdue", "due-soon"].includes(billStatus(b, today, s.settings.dueSoonDays))).length;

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

      {/* Unified Segmented Container (Bills | Spending & Budget | History) */}
      <PageTabs
        label="Money sections"
        className="mb-5"
        equalGrid
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "bills", label: "Bills", icon: ReceiptText, count: needsAttention },
          { value: "spending", label: "Spending & Budget", icon: Wallet },
          { value: "history", label: "History", icon: History },
        ]}
      />

      <TabPanel id={tab}>
        {tab === "bills" ? (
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
