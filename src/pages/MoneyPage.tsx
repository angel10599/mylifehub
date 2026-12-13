import { ChevronLeft, ChevronRight, History, PiggyBank, Plus, ReceiptText, Search, Wallet, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { BILL_CATS } from "../data/meta";
import { BILL_STATUS_LABEL, billStatus, financeSummary } from "../data/selectors";
import { useAppState } from "../data/store";
import { addDays, addMonths, compareDeadlines, formatDate, monthLabel, startOfMonth, todayISO } from "../lib/date";
import { cx, money, signedMoney } from "../lib/format";
import { AllActivity, entryMatches, useActivityEntries } from "../sections/MoneyHistory";
import { JarDetail, jarNetForMonth } from "../sections/MoneyJar";
import { BILL_ORDER, BillDetail, BillsOverview, showHistory, SpendingDetail, STATUS_COLOR } from "../sections/MoneyViews";

/**
 * Money: a list of everything tracked on the left (all activity, spending & budget, bills, savings jars) and the
 * picked item's details on the right. The picked item lives in the address (?item=budget,
 * ?item=bills, ?item=bill-<id>, ?item=jar-<id>, ?item=activity) so back and refresh work, and the
 * last one is remembered for the session. Older ?tab=bills|spending|history links still open the
 * matching item. On a phone the list shows first and an item opens full width with a Back button.
 */

const LEGACY_TAB: Record<string, string> = { bills: "bills", spending: "budget", history: "activity" };
const SESSION_KEY = "mylifehub:money-item";
const PHONE = "(max-width: 767.98px)";

/** Opening an item from the list marks the history entry, so a phone's Back can simply go back. */
const FROM_LIST = { fromList: true };
const itemTo = (id: string) => ({ search: `?${new URLSearchParams({ item: id })}` });

const isPhone = () => typeof window !== "undefined" && !!window.matchMedia?.(PHONE).matches;
function remembered() {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}
function remember(item: string) {
  try {
    sessionStorage.setItem(SESSION_KEY, item);
  } catch {
    /* private mode: nothing to remember */
  }
}

export default function MoneyPage() {
  const s = useAppState();
  const edit = useEditor();
  const nav = useNavigate();
  const loc = useLocation();
  const [params, setParams] = useSearchParams();
  const today = todayISO();
  const thisMonth = startOfMonth(today);
  const [month, setMonth] = useState(thisMonth);
  const [q, setQ] = useState("");
  const key = month.slice(0, 7);

  // ---------------------------------------------------------------- which item is open
  const rawItem = params.get("item");
  const rawTab = params.get("tab");
  const exists = useCallback(
    (id: string) =>
      id === "budget" ||
      id === "bills" ||
      id === "activity" ||
      (id.startsWith("bill-") && s.bills.some((b) => b.id === id.slice(5))) ||
      (id.startsWith("jar-") && s.savings.some((g) => g.id === id.slice(4))),
    [s.bills, s.savings],
  );
  const wanted = rawItem ?? (rawTab !== null ? (LEGACY_TAB[rawTab] ?? "budget") : null);
  const last = remembered();
  // A bill or jar that's gone (deleted, or on another device) falls back to its overview.
  const selected = wanted ? (exists(wanted) ? wanted : wanted.startsWith("bill-") ? "bills" : "budget") : last && exists(last) ? last : "budget";
  const view = wanted ? "detail" : "list";

  // Old ?tab= links become ?item= links; on a wide screen the address always names the open item,
  // so going back returns to the item that was open before.
  useEffect(() => {
    if (rawTab !== null || (!rawItem && !isPhone())) setParams(new URLSearchParams({ item: selected }), { replace: true });
  }, [rawTab, rawItem, selected, setParams]);

  useEffect(() => {
    if (wanted) remember(selected);
  }, [wanted, selected]);

  const open = useCallback((id: string) => nav(itemTo(id), { state: FROM_LIST }), [nav]);
  const back = () => ((loc.state as { fromList?: boolean } | null)?.fromList ? nav(-1) : setParams(new URLSearchParams(), { replace: true }));

  // On a phone the list and the details take turns on one screen: each starts at the top.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (isPhone()) window.scrollTo({ top: 0 });
  }, [view, selected]);

  // ---------------------------------------------------------------- the list
  const openJar = useCallback((id: string) => open(`jar-${id}`), [open]);
  const entries = useActivityEntries(openJar);
  const matching = useMemo(() => entries.filter((e) => entryMatches(e, q)).length, [entries, q]);
  const f = useMemo(() => financeSummary(s, key === today.slice(0, 7) ? today : addDays(addMonths(month, 1), -1)), [s, key, month, today]);
  const bills = useMemo(
    () =>
      s.bills
        .map((b) => ({ b, st: billStatus(b, today, s.settings.dueSoonDays) }))
        .sort((a, b) => BILL_ORDER[a.st] - BILL_ORDER[b.st] || compareDeadlines({ date: a.b.dueDate, time: a.b.dueTime }, { date: b.b.dueDate, time: b.b.dueTime })),
    [s.bills, today, s.settings.dueSoonDays],
  );
  const qq = q.trim().toLowerCase();
  const hit = (text: string) => !qq || text.toLowerCase().includes(qq);

  const budgetSummary = f.budget > 0 ? `${money(f.spent, { decimals: false })} of ${money(f.budget, { decimals: false })} used` : `${money(f.spent, { decimals: false })} spent · no budget`;
  const budgetRow = hit(`Spending & budget ${budgetSummary}`);
  const billRows = bills
    .map(({ b, st }) => ({
      b,
      st,
      summary: `${st === "paid" ? `Paid ${formatDate(b.paidAt!)}` : `Due ${formatDate(b.dueDate)}`} · ${money(b.amount, { decimals: false })}`,
    }))
    .filter((x) => hit(`${x.b.name} ${BILL_CATS[x.b.category].label} ${x.summary}`));
  const jarRows = s.savings
    .map((g) => ({ g, summary: `${signedMoney(jarNetForMonth(g, key))} this month` }))
    .filter((x) => hit(`${x.g.name} ${x.summary}`));
  const anyRow = budgetRow || billRows.length > 0 || jarRows.length > 0;

  const newBill = () => edit("bill", { onSaved: (b) => open(`bill-${b.id}`) });
  const newJar = () => edit("savings", { onSaved: (g) => open(`jar-${g.id}`) });

  // ---------------------------------------------------------------- the details
  const bill = selected.startsWith("bill-") ? s.bills.find((b) => b.id === selected.slice(5)) : undefined;
  const jar = selected.startsWith("jar-") ? s.savings.find((g) => g.id === selected.slice(4)) : undefined;
  const openBill = (id: string, history?: boolean) => {
    open(`bill-${id}`);
    if (history) window.setTimeout(showHistory, 120);
  };
  const detail = bill ? (
    <BillDetail bill={bill} />
  ) : jar ? (
    <JarDetail jar={jar} month={month} />
  ) : selected === "bills" ? (
    <BillsOverview month={month} onOpenBill={openBill} />
  ) : selected === "activity" ? (
    <AllActivity entries={entries} query={q} onQuery={setQ} />
  ) : (
    <SpendingDetail month={month} />
  );
  const detailName = bill?.name ?? jar?.name ?? (selected === "bills" ? "All bills" : selected === "activity" ? "All activity" : "Spending & budget");

  return (
    <div className="money-page">
      <header className="money-head">
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
          <h1 className="money-title">Money</h1>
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
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" className="btn" onClick={newBill}>
            <ReceiptText size={18} /> New bill
          </button>
          <button type="button" className="btn btn-primary" onClick={() => edit("expense")}>
            <Plus size={18} /> Log expense
          </button>
        </div>
      </header>

      <div className="glass money-panel" data-view={view}>
        <nav className="money-list" aria-label="Money items">
          <div className="money-search">
            <Search size={18} className="text-soft pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" aria-hidden="true" />
            <input type="search" className="input" placeholder="Search money" aria-label="Search money" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>

          {/* Every month's transactions; while searching, the count is of the matching ones */}
          <ul className="money-group-wrap" aria-label="History">
            <Row
              to={itemTo("activity")}
              selected={selected === "activity"}
              icon={History}
              tint="var(--c-primary)"
              name="All activity"
              summary={qq ? `${matching} matching` : `${matching} ${matching === 1 ? "transaction" : "transactions"}`}
            />
          </ul>

          {(!qq || budgetRow) && (
            <Group title="This month" id="money-g-month">
              <Row
                to={itemTo("budget")}
                selected={selected === "budget"}
                icon={Wallet}
                tint="var(--c-primary)"
                name="Spending & budget"
                summary={budgetSummary}
              />
            </Group>
          )}

          {(!qq || billRows.length > 0) && (
            <Group
              title="Bills"
              id="money-g-bills"
              link={{ to: itemTo("bills"), label: "All bills", selected: selected === "bills" }}
              action={
                s.bills.length > 0 && (
                  <button type="button" className="money-link" onClick={newBill}>
                    + Add bill
                  </button>
                )
              }
            >
              {s.bills.length === 0 ? (
                <Row onClick={newBill} dashed icon={Plus} name="Add your first bill" summary={`0 bills · ${money(0, { decimals: false })} due`} />
              ) : (
                billRows.map(({ b, st, summary }) => (
                  <Row
                    key={b.id}
                    to={itemTo(`bill-${b.id}`)}
                    selected={selected === `bill-${b.id}`}
                    icon={ReceiptText}
                    tint={BILL_CATS[b.category].color}
                    name={b.name}
                    summary={summary}
                    status={{ color: STATUS_COLOR[st], label: BILL_STATUS_LABEL[st] }}
                  />
                ))
              )}
            </Group>
          )}

          {(!qq || jarRows.length > 0) && (
            <Group title="Savings jars" id="money-g-jars">
              {s.savings.length === 0 ? (
                <Row onClick={newJar} dashed icon={Plus} name="Create a savings jar" summary="Save toward something" />
              ) : (
                jarRows.map(({ g, summary }) => (
                  <Row key={g.id} to={itemTo(`jar-${g.id}`)} selected={selected === `jar-${g.id}`} icon={PiggyBank} tint={g.color} name={g.name} summary={summary} />
                ))
              )}
            </Group>
          )}

          {qq && !anyRow && (
            <p className="text-soft px-3 py-2 text-body-sm" role="status">
              {matching ? `No items match “${q.trim()}”. Matching transactions are in All activity.` : `No matches for “${q.trim()}”`}
            </p>
          )}
        </nav>

        <section className="money-detail" aria-label={detailName}>
          <button type="button" className="btn btn-ghost money-back" onClick={back}>
            <ChevronLeft size={18} /> Back
          </button>
          <div key={selected} className="money-detail-body">
            {detail}
          </div>
        </section>
      </div>
    </div>
  );
}

function Group({
  title,
  id,
  action,
  link,
  children,
}: {
  title: string;
  id: string;
  action?: ReactNode;
  /** The heading opens an overview of the group (Bills → all bills). */
  link?: { to: { search: string }; label: string; selected: boolean };
  children: ReactNode;
}) {
  return (
    <div className="money-group-wrap">
      <div className="money-group">
        <h2 id={id}>
          {link ? (
            <Link to={link.to} state={FROM_LIST} className="money-group-link" title={link.label} aria-current={link.selected ? "true" : undefined}>
              {title}
              <span className="sr-only">: {link.label.toLowerCase()}</span>
            </Link>
          ) : (
            title
          )}
        </h2>
        {action}
      </div>
      <ul className="money-group-wrap" aria-labelledby={id}>
        {children}
      </ul>
    </div>
  );
}

function Row({
  to,
  onClick,
  selected,
  icon: Icon,
  tint,
  dashed,
  name,
  summary,
  status,
}: {
  to?: { search: string };
  onClick?: () => void;
  selected?: boolean;
  icon: LucideIcon;
  tint?: string;
  dashed?: boolean;
  name: string;
  summary: string;
  status?: { color: string; label: string };
}) {
  const body = (
    <>
      <span className={cx("money-tile", dashed && "is-dashed")} style={tint ? { ["--tile" as string]: tint } : undefined} aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className="money-row-text">
        <span className="money-row-name">{name}</span>
        <span className="money-row-sum">
          {status && (
            <>
              <span className="dot" style={{ ["--tag" as string]: status.color }} aria-hidden="true" />
              <span className="sr-only">{status.label}, </span>
            </>
          )}
          <span className="truncate">{summary}</span>
        </span>
      </span>
      {selected && <ChevronRight size={18} className="text-soft flex-none" aria-hidden="true" />}
    </>
  );
  return (
    <li>
      {to ? (
        <Link to={to} state={FROM_LIST} className="money-row" aria-current={selected ? "true" : undefined} title={status ? `${name}: ${status.label}` : undefined}>
          {body}
        </Link>
      ) : (
        <button type="button" className="money-row" onClick={onClick}>
          {body}
        </button>
      )}
    </li>
  );
}
