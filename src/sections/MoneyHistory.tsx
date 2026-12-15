import { Download, HandCoins, Minus, PiggyBank, Search, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { EmptyState, IconBadge, Tag } from "../components/ui/Misc";
import { Select, type Option } from "../components/ui/Overlay";
import { Pagination, usePagination } from "../components/ui/Pagination";
import { BILL_CATS, EXPENSE_CATS, HUE } from "../data/meta";
import { ALL_LABEL, DATE_RANGE_OPTIONS, monthOptions, withAll, withCounts } from "../data/options";
import { useAppState } from "../data/store";
import { addDays, addMonths, formatDate, todayISO, type ISODate } from "../lib/date";
import { cx, money } from "../lib/format";
import { CardHead, Cell, Strip } from "./MoneyParts";

/** A spreadsheet cell: quoted, and text that a spreadsheet would run as a formula is kept as plain text. */
function csvCell(v: string | number) {
  if (typeof v === "number") return String(v);
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Saves the given transactions as a CSV file (opens in Excel, Google Sheets, Numbers). */
export function downloadActivityCsv(rows: Entry[]) {
  const head = ["Date", "Type", "Name", "Category", "Details", "Amount"];
  const lines = rows.map((e) => [e.date, KIND_LABEL[e.kind], e.title, e.catLabel, e.sub, e.amount].map(csvCell).join(","));
  const blob = new Blob(["\ufeff" + [head.join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `mylifehub-activity-${todayISO()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Kind = "expense" | "payment" | "saved" | "withdrawn";
const KIND_LABEL: Record<Kind, string> = {
  expense: "Expense",
  payment: "Bill payment",
  saved: "Savings",
  withdrawn: "Withdrawal",
};
const KIND_COLOR: Record<Kind, string> = {
  expense: HUE.magenta,
  payment: HUE.yellow,
  saved: HUE.aqua,
  withdrawn: HUE.orange,
};

export interface Entry {
  id: string;
  kind: Kind;
  title: string;
  sub: string;
  catKey: string;
  catLabel: string;
  amount: number; // signed: money out is negative
  date: ISODate;
  icon: LucideIcon;
  color: string;
  open: () => void;
}

/** Does a transaction match a search? Its title, details and category are searched. */
export function entryMatches(e: Entry, q: string) {
  const qq = q.trim().toLowerCase();
  return !qq || `${e.title} ${e.sub} ${e.catLabel}`.toLowerCase().includes(qq);
}

/** Every money movement (expenses, bill payments, savings in and out), newest first. */
export function useActivityEntries(onOpenJar: (id: string) => void) {
  const s = useAppState();
  const edit = useEditor();
  return useMemo<Entry[]>(() => {
    const out: Entry[] = [];
    s.expenses.forEach((e) => {
      const m = EXPENSE_CATS[e.category];
      out.push({
        id: e.id,
        kind: "expense",
        title: e.title,
        sub: e.note ? `${m.label} · ${e.note}` : m.label,
        catKey: `exp:${e.category}`,
        catLabel: m.label,
        amount: -e.amount,
        date: e.date,
        icon: m.icon,
        color: m.color,
        open: () => edit("expense", { item: e }),
      });
    });
    s.bills.forEach((b) =>
      b.history.forEach((h) => {
        const m = BILL_CATS[b.category];
        out.push({
          id: h.id,
          kind: "payment",
          title: b.name,
          sub: `Bill due ${formatDate(h.forDue)}${b.notes ? ` · ${b.notes}` : ""}`,
          catKey: `bill:${b.category}`,
          catLabel: m.label,
          amount: -h.amount,
          date: h.paidOn,
          icon: m.icon,
          color: m.color,
          open: () => edit("bill", { item: b }),
        });
      }),
    );
    s.savings.forEach((g) =>
      g.history.forEach((h) =>
        out.push({
          id: h.id,
          kind: h.amount >= 0 ? "saved" : "withdrawn",
          title: g.name,
          sub: h.note || (h.amount >= 0 ? "Added to savings jar" : "Withdrawn from jar"),
          catKey: "savings",
          catLabel: "Savings jar",
          amount: h.amount,
          date: h.date,
          icon: h.amount >= 0 ? HandCoins : Minus,
          color: g.color,
          open: () => onOpenJar(g.id),
        }),
      ),
    );
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }, [s.expenses, s.bills, s.savings, edit, onOpenJar]);
}

/**
 * Daily ledger: every money movement in one list. A numbers strip with the totals for what's shown,
 * then one card with search and the type, date range and category filters, and the paginated table
 * (a row opens that item).
 */
export function DailyLedger({ entries, query: q, onQuery: setQ }: { entries: Entry[]; query: string; onQuery: (q: string) => void }) {
  const today = todayISO();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [dateRange, setDateRange] = useState<string>("all");
  const [cat, setCat] = useState<string>("all");

  const thisMonthKey = today.slice(0, 7);
  const lastMonthKey = addMonths(today.slice(0, 8) + "01", -1).slice(0, 7);
  const last7Cutoff = addDays(today, -6);
  const last30Cutoff = addDays(today, -29);

  // Months with activity, minus the two already offered as "This month" and "Last month"
  const months = useMemo(
    () => [...new Set(entries.map((e) => e.date.slice(0, 7)))].filter((m) => m !== thisMonthKey && m !== lastMonthKey).sort().reverse(),
    [entries, thisMonthKey, lastMonthKey],
  );
  // One option per category name: an expense and a bill category with the same name (e.g. "Other") share it
  const categoryOptions = useMemo(() => {
    const map = new Map<string, Option<string>>();
    entries.forEach((e) => {
      if (!map.has(e.catLabel)) map.set(e.catLabel, { value: e.catLabel, label: e.catLabel, color: e.color, icon: e.icon });
    });
    return withAll(ALL_LABEL.categories, [...map.values()].sort((a, b) => a.label.localeCompare(b.label)));
  }, [entries]);

  // One rule per filter, shared by the list and the dropdown counts so the two always agree
  const inKind = (e: Entry, k: Kind | "all") => k === "all" || e.kind === k;
  const inCat = (e: Entry, c: string) => c === "all" || e.catLabel === c;
  const inRange = (e: Entry, r: string) => {
    if (r === "7d") return e.date >= last7Cutoff;
    if (r === "30d") return e.date >= last30Cutoff;
    if (r === "this-month") return e.date.slice(0, 7) === thisMonthKey;
    if (r === "last-month") return e.date.slice(0, 7) === lastMonthKey;
    if (/^\d{4}-\d{2}$/.test(r)) return e.date.slice(0, 7) === r;
    return true;
  };
  const qq = q.trim().toLowerCase();
  const inSearch = (e: Entry) => entryMatches(e, qq);

  const shown = useMemo(
    () => entries.filter((e) => inKind(e, kind) && inCat(e, cat) && inRange(e, dateRange) && inSearch(e)),
    [entries, kind, cat, dateRange, last7Cutoff, last30Cutoff, thisMonthKey, lastMonthKey, qq],
  );

  const { page, setPage, paged } = usePagination(shown, `${kind}|${dateRange}|${cat}|${q}`);

  const typeCount = (k: Kind | "all") => entries.filter((e) => inKind(e, k) && inCat(e, cat) && inRange(e, dateRange) && inSearch(e)).length;
  const rangeCount = (r: string) => entries.filter((e) => inKind(e, kind) && inCat(e, cat) && inRange(e, r) && inSearch(e)).length;
  const catCount = (c: string) => entries.filter((e) => inKind(e, kind) && inCat(e, c) && inRange(e, dateRange) && inSearch(e)).length;

  // Totals for exactly the rows the filters show, so the strip and the table always agree
  const spentRows = shown.filter((e) => e.kind === "expense" || e.kind === "payment");
  const savedRows = shown.filter((e) => e.kind === "saved");
  const withdrawnRows = shown.filter((e) => e.kind === "withdrawn");
  const out = spentRows.reduce((a, e) => a - e.amount, 0);
  const saved = savedRows.reduce((a, e) => a + e.amount, 0);
  const withdrawn = withdrawnRows.reduce((a, e) => a - e.amount, 0);
  const filtered = q.trim() !== "" || kind !== "all" || dateRange !== "all" || cat !== "all";
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}${filtered ? " shown" : ""}`;

  if (entries.length === 0)
    return (
      <section className="money-tab" aria-label="Daily ledger">
        <div className="money-card glass-soft">
          <EmptyState
            art="bag"
            title="Nothing in your ledger yet"
            body="Expenses you log, bills you pay and money you put into or take out of savings jars are all listed here, newest first. Start with Log expense at the top of the page."
          />
        </div>
      </section>
    );

  return (
    <section className="money-tab" aria-label="Daily ledger">
      <Strip cells={3} label={filtered ? "Totals for the transactions shown" : "Totals for all transactions"}>
        <Cell label="Spent" value={money(out, { decimals: false })} valueClass="money-headline is-accent" hint={count(spentRows.length, "expense or bill", "expenses and bills")} />
        <Cell label="Put into jars" value={money(saved, { decimals: false })} hint={count(savedRows.length, "addition", "additions")} />
        <Cell label="Taken out of jars" value={money(withdrawn, { decimals: false })} hint={count(withdrawnRows.length, "withdrawal", "withdrawals")} />
      </Strip>

      <section className="money-card glass-soft" aria-labelledby="money-ledger-title">
        <CardHead
          id="money-ledger-title"
          title="Transactions"
          desc="Every expense, bill payment and savings movement, newest first. Select one to see or change it."
          aside={
            <button type="button" className="btn btn-sm shrink-0" onClick={() => downloadActivityCsv(shown)} disabled={shown.length === 0} title="Saves the transactions shown below as a spreadsheet file">
              <Download size={15} aria-hidden="true" /> Download CSV
            </button>
          }
        />

        {/* Single unified filter row: Search, Type dropdown, Date range, Category */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[190px] flex-1">
            <Search size={18} className="text-soft pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              className="input !py-1 !pl-10 text-sm"
              placeholder="Search transactions"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search transactions"
            />
          </div>
          <div className="filter-select">
            <Select<Kind | "all">
              compact
              value={kind}
              onChange={setKind}
              ariaLabel="Transaction type"
              options={withCounts(
                withAll(
                  ALL_LABEL.types,
                  (Object.keys(KIND_LABEL) as Kind[]).map((k) => ({ value: k, label: KIND_LABEL[k], color: KIND_COLOR[k] })),
                ),
                typeCount,
              )}
            />
          </div>
          <div className="filter-select">
            <Select compact value={dateRange} onChange={setDateRange} ariaLabel="Date range" options={withCounts([...DATE_RANGE_OPTIONS, ...monthOptions(months)], rangeCount)} />
          </div>
          <div className="filter-select">
            <Select compact value={cat} onChange={setCat} ariaLabel="Category" options={withCounts(categoryOptions, catCount)} />
          </div>
        </div>

        {shown.length === 0 ? (
          <EmptyState
            art="bag"
            compact
            title={qq && !entries.some(inSearch) ? `No matches for “${q.trim()}”` : "No transactions match"}
            body="Try adjusting your search term, date range, category, or transaction type."
            action={
              (q || kind !== "all" || dateRange !== "all" || cat !== "all") && (
                <button
                  type="button"
                  className="btn btn-tint"
                  onClick={() => {
                    setQ("");
                    setKind("all");
                    setDateRange("all");
                    setCat("all");
                  }}
                >
                  Clear filters
                </button>
              )
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="money-table w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--line)] text-caption font-semibold text-soft">
                    <th className="px-3 py-2.5">Transaction</th>
                    <th className="px-3 py-2.5">Category / Type</th>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color-mix(in_srgb,var(--line)_60%,transparent)]">
                  {paged.map((e) => (
                    <tr
                      key={e.id}
                      className="group cursor-pointer transition-colors hover:bg-[color-mix(in_srgb,var(--c-glass)_45%,transparent)]"
                      onClick={e.open}
                    >
                      <td className="px-3 py-3 align-middle">
                        <div className="flex items-center gap-3">
                          <IconBadge icon={e.icon ?? PiggyBank} color={e.color} size={34} />
                          <div className="min-w-0">
                            <button
                              type="button"
                              className="block max-w-full truncate text-left text-body font-medium group-hover:text-primary"
                              onClick={(ev) => (ev.stopPropagation(), e.open())}
                            >
                              {e.title}
                            </button>
                            <p className="text-soft truncate text-caption">{e.sub}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <div className="flex flex-wrap gap-1.5">
                          <Tag color={KIND_COLOR[e.kind]}>{KIND_LABEL[e.kind]}</Tag>
                          <Tag color={e.color}>{e.catLabel}</Tag>
                        </div>
                      </td>
                      <td className="text-soft px-3 py-3 align-middle text-small whitespace-nowrap">
                        {formatDate(e.date, { weekday: "short", month: "short", day: "numeric" })}
                        {e.date === today ? " · Today" : ""}
                      </td>
                      <td className={cx("money-tamt num px-3 py-3 text-right align-middle text-body whitespace-nowrap", e.amount >= 0 ? "is-pos" : "is-neg")}>
                        {e.amount >= 0 ? "+" : "−"}
                        {money(Math.abs(e.amount), { decimals: !Number.isInteger(e.amount) })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} total={shown.length} onPageChange={setPage} />
          </>
        )}
      </section>
    </section>
  );
}
