import { Check, History, PiggyBank, Plus, Wallet } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { useEditor } from "../components/forms/EditorContext";
import { PageHeader } from "../components/ui/Misc";
import { PageTabs, TabPanel } from "../components/ui/PageTabs";
import { budgetForMonth } from "../data/budgets";
import { useAppState } from "../data/store";
import { addMonths, startOfMonth, todayISO } from "../lib/date";
import { cx } from "../lib/format";
import { BudgetView } from "../sections/MoneyBudget";
import { DailyLedger, useActivityEntries } from "../sections/MoneyHistory";
import { SavingsView } from "../sections/SavingsView";

/**
 * Money: three tabs under the header, like Tasks: Daily ledger, Budget and Savings jars. The header
 * holds the two ways to add something, Log expense and New jar, like Tasks' New task and New event.
 * The open tab lives in the address (?item=activity|budget|jars) so back, refresh and bookmarks work,
 * and the last one is remembered for the session.
 *
 * Older links still open the right place: ?tab=spending|history and ?item=jar-<id> (that jar is
 * highlighted under Savings jars). Bills aren't shown on Money: ?tab=bills, ?item=bills and
 * ?item=bill-<id> open Tasks, where bills are listed with the other to-dos (nothing is deleted).
 */

type MoneyTab = "activity" | "budget" | "jars";
const TABS: readonly MoneyTab[] = ["activity", "budget", "jars"];
const LEGACY_TAB: Record<string, MoneyTab> = { spending: "budget", history: "activity", savings: "jars" };
const SESSION_KEY = "mylifehub:money-item";
const START_HIDDEN_KEY = "mylifehub:money-start-hidden:";

const isTab = (v: string | null): v is MoneyTab => !!v && (TABS as readonly string[]).includes(v);
function remembered(): MoneyTab | null {
  try {
    const v = sessionStorage.getItem(SESSION_KEY);
    return isTab(v) ? v : null;
  } catch {
    return null;
  }
}
function remember(tab: MoneyTab) {
  try {
    sessionStorage.setItem(SESSION_KEY, tab);
  } catch {
    /* private mode: nothing to remember */
  }
}

/** Where an older bill link goes: Tasks' "All" list, which shows every bill (paid or not). */
const billsLink = (billId?: string) => `/tasks?type=tasks&tab=all${billId ? `&focus=${encodeURIComponent(billId)}` : ""}`;

/**
 * First steps for someone new to Money: set a budget, log an expense, make a jar. Each step ticks
 * itself off from the account's own data; the card goes away once all are done or it's hidden
 * (remembered on this device, per account).
 */
function GettingStarted({ onBudget }: { onBudget: () => void }) {
  const s = useAppState();
  const edit = useEditor();
  const { user } = useAuth();
  const key = START_HIDDEN_KEY + (user?.uid ?? "local");
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const steps = [
    {
      id: "budget",
      title: "Set a monthly budget",
      body: "So Money can tell you how much is safe to spend each day.",
      // Done once a budget has been set for any month: a new month starting without one (when the
      // budget doesn't repeat) doesn't bring the first steps back
      done: budgetForMonth(s.settings, todayISO().slice(0, 7)) > 0 || Object.values(s.settings.monthlyBudgets ?? {}).some((v) => v > 0),
      go: onBudget,
    },
    { id: "expense", title: "Log your first expense", body: "The amount, what it was for, and a category.", done: s.expenses.length > 0, go: () => edit("expense") },
    { id: "jar", title: "Create a savings jar", body: "Put money aside for one goal at a time.", done: s.savings.length > 0, go: () => edit("savings") },
  ];
  const doneCount = steps.filter((x) => x.done).length;
  if (hidden || doneCount === steps.length) return null;

  return (
    <section className="glass-soft mb-6 !rounded-[var(--r-md)] p-4 sm:p-5" aria-labelledby="money-start">
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="money-start" className="h-card">
            Get started with Money
          </h2>
          <p className="text-soft text-small">Three quick steps to set up this page. Select a step to do it now.</p>
        </div>
        <span className="text-soft text-sm">
          {doneCount} of {steps.length} done
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem(key, "1");
            } catch {
              /* private mode: hidden until the page reloads */
            }
          }}
        >
          Hide
        </button>
      </div>
      <ol className="grid gap-2 sm:grid-cols-3">
        {steps.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-[var(--r-sm)] p-2.5 text-left transition-colors hover:bg-[var(--tint)] disabled:cursor-default disabled:hover:bg-transparent"
              onClick={x.go}
              disabled={x.done}
            >
              <span
                className={cx(
                  "mt-0.5 grid size-[22px] flex-none place-items-center rounded-full border-2",
                  x.done ? "border-[var(--c-success)] bg-[var(--c-success)] text-white" : "border-[var(--line-strong)]",
                )}
                aria-hidden="true"
              >
                {x.done && <Check size={13} strokeWidth={3} />}
              </span>
              <span className="min-w-0">
                <span className={cx("block text-body-sm font-medium", x.done && "text-soft line-through")}>{x.title}</span>
                <span className="text-soft block text-caption">{x.done ? "Done" : x.body}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function MoneyPage() {
  const s = useAppState();
  const edit = useEditor();
  const [params, setParams] = useSearchParams();
  const [month, setMonthState] = useState(() => startOfMonth(todayISO()));
  // The budget form under the numbers strip (opened by Change / Set budget, or Get started)
  const [budgetForm, setBudgetForm] = useState(false);
  const setMonth = useCallback((m: string) => {
    setMonthState(m);
    setBudgetForm(false);
  }, []);

  // ---------------------------------------------------------------- which tab is open
  const rawItem = params.get("item");
  const rawTab = params.get("tab");
  const legacy = rawTab !== null ? (LEGACY_TAB[rawTab] ?? "budget") : null;
  const tab: MoneyTab = isTab(rawItem) ? rawItem : (legacy ?? remembered() ?? "budget");

  // The address always names the open tab (old ?tab= links become ?item= links). A link to one
  // month's budget (?item=budget&month=YYYY-MM, e.g. from the monthly summary) opens that month,
  // up to next month, then the address goes back to plain ?item=budget.
  const settled = isTab(rawItem) && rawTab === null && [...params.keys()].length === (params.has("focus") ? 2 : 1);
  const rawMonth = params.get("month");
  useEffect(() => {
    if (settled || rawItem === "bills" || rawItem?.startsWith("bill-") || rawItem?.startsWith("jar-") || rawTab === "bills") return;
    if (rawMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
      const first = `${rawMonth}-01`;
      const latest = addMonths(startOfMonth(todayISO()), 1);
      setMonth(first > latest ? latest : first);
    }
    setParams(new URLSearchParams({ item: tab }), { replace: true });
  }, [settled, rawItem, rawTab, rawMonth, tab, setParams, setMonth]);
  useEffect(() => remember(tab), [tab]);

  const setTab = useCallback((t: MoneyTab) => setParams(new URLSearchParams({ item: t }), { replace: false }), [setParams]);
  const openJar = useCallback((id: string) => setParams(new URLSearchParams({ item: "jars", focus: id }), { replace: false }), [setParams]);
  const entries = useActivityEntries(openJar);
  const [q, setQ] = useState("");

  // Getting started › Set a monthly budget: this month's budget form, ready to type in
  const goSetBudget = useCallback(() => {
    setMonth(startOfMonth(todayISO()));
    setTab("budget");
    setBudgetForm(true);
  }, [setMonth, setTab]);

  // Older links: bills open Tasks; a single jar opens Savings jars with that jar highlighted.
  if (rawTab === "bills" || rawItem === "bills") return <Navigate to={billsLink()} replace />;
  if (rawItem?.startsWith("bill-")) return <Navigate to={billsLink(rawItem.slice(5))} replace />;
  if (rawItem?.startsWith("jar-")) return <Navigate to={`/money?item=jars&focus=${encodeURIComponent(rawItem.slice(4))}`} replace />;

  return (
    <div className="money-page">
      <PageHeader
        title="Money"
        subtitle="Plan your month, keep track of what you spend, and save for the things you want."
        actions={
          <>
            <button type="button" className="btn btn-primary" onClick={() => edit("expense")}>
              <Plus size={17} /> Log expense
            </button>
            <button type="button" className="btn" onClick={() => edit("savings")}>
              <PiggyBank size={16} /> New jar
            </button>
          </>
        }
      />

      <GettingStarted onBudget={goSetBudget} />

      <PageTabs
        label="Money"
        className="money-tabs mb-5"
        equalGrid
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "activity", label: "Daily ledger", icon: History, count: entries.length },
          { value: "budget", label: "Budget", icon: Wallet },
          { value: "jars", label: "Savings jars", icon: PiggyBank, count: s.savings.length },
        ]}
      />

      <TabPanel id={tab}>
        {tab === "activity" ? <DailyLedger entries={entries} query={q} onQuery={setQ} /> : tab === "budget" ? <BudgetView month={month} onMonth={setMonth} formOpen={budgetForm} onFormOpen={setBudgetForm} /> : <SavingsView />}
      </TabPanel>
    </div>
  );
}
