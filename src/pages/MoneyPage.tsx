import { ChevronLeft, ChevronRight, History, PiggyBank, Plus, Wallet } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { PageTabs, TabPanel } from "../components/ui/PageTabs";
import { useAppState } from "../data/store";
import { addMonths, monthLabel, startOfMonth, todayISO } from "../lib/date";
import { AllActivity, useActivityEntries } from "../sections/MoneyHistory";
import { SpendingDetail } from "../sections/MoneyViews";
import { SavingsView } from "../sections/SavingsView";

/**
 * Money: three tabs under the header, like Tasks: All activity, Spending & budget and Savings jars.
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

export default function MoneyPage() {
  const s = useAppState();
  const edit = useEditor();
  const [params, setParams] = useSearchParams();
  const thisMonth = startOfMonth(todayISO());
  const [month, setMonth] = useState(thisMonth);

  // ---------------------------------------------------------------- which tab is open
  const rawItem = params.get("item");
  const rawTab = params.get("tab");
  const legacy = rawTab !== null ? (LEGACY_TAB[rawTab] ?? "budget") : null;
  const tab: MoneyTab = isTab(rawItem) ? rawItem : (legacy ?? remembered() ?? "budget");

  // The address always names the open tab (old ?tab= links become ?item= links)
  const settled = isTab(rawItem) && rawTab === null && [...params.keys()].length === (params.has("focus") ? 2 : 1);
  useEffect(() => {
    if (!settled && rawItem !== "bills" && !rawItem?.startsWith("bill-") && !rawItem?.startsWith("jar-") && rawTab !== "bills") {
      setParams(new URLSearchParams({ item: tab }), { replace: true });
    }
  }, [settled, rawItem, rawTab, tab, setParams]);
  useEffect(() => remember(tab), [tab]);

  const setTab = useCallback((t: MoneyTab) => setParams(new URLSearchParams({ item: t }), { replace: false }), [setParams]);
  const openJar = useCallback((id: string) => setParams(new URLSearchParams({ item: "jars", focus: id }), { replace: false }), [setParams]);
  const entries = useActivityEntries(openJar);
  const [q, setQ] = useState("");

  // Older links: bills open Tasks; a single jar opens Savings jars with that jar highlighted.
  if (rawTab === "bills" || rawItem === "bills") return <Navigate to={billsLink()} replace />;
  if (rawItem?.startsWith("bill-")) return <Navigate to={billsLink(rawItem.slice(5))} replace />;
  if (rawItem?.startsWith("jar-")) return <Navigate to={`/money?item=jars&focus=${encodeURIComponent(rawItem.slice(4))}`} replace />;

  return (
    <div className="money-page">
      <header className="money-head">
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
          <h1 className="money-title">Money</h1>
          {/* Only Spending & budget is shown by month */}
          {tab === "budget" && (
            <div className="money-month" role="group" aria-label="Month">
              <button type="button" className="money-month-btn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
                <ChevronLeft size={18} />
              </button>
              <span className="money-month-label" aria-live="polite">
                {monthLabel(month)}
              </span>
              <button type="button" className="money-month-btn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))} disabled={month >= thisMonth}>
                <ChevronRight size={18} />
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" className="btn btn-primary" onClick={() => edit("expense")}>
            <Plus size={18} /> Log expense
          </button>
        </div>
      </header>

      <PageTabs
        label="Money"
        className="money-tabs mb-5"
        equalGrid
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "activity", label: "All activity", icon: History, count: entries.length },
          { value: "budget", label: "Spending & budget", icon: Wallet },
          { value: "jars", label: "Savings jars", icon: PiggyBank, count: s.savings.length },
        ]}
      />

      <TabPanel id={tab}>
        {tab === "jars" ? (
          <div className="money-jars">
            {s.savings.length > 0 && (
              <div className="mb-4 flex justify-end">
                <button type="button" className="btn" onClick={() => edit("savings")}>
                  <PiggyBank size={18} /> New jar
                </button>
              </div>
            )}
            <SavingsView />
          </div>
        ) : (
          <div className="glass money-panel">
            <section className="money-detail" aria-label={tab === "activity" ? "All activity" : "Spending & budget"}>
              <div className="money-detail-body">{tab === "activity" ? <AllActivity entries={entries} query={q} onQuery={setQ} /> : <SpendingDetail month={month} />}</div>
            </section>
          </div>
        )}
      </TabPanel>
    </div>
  );
}
