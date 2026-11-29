import { HandCoins, Minus, PiggyBank, Search, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { EmptyState, IconBadge, Tag } from "../components/ui/Misc";
import { Select, type Option } from "../components/ui/Overlay";
import { Pagination, usePagination } from "../components/ui/Pagination";
import { BILL_CATS, EXPENSE_CATS, HUE } from "../data/meta";
import { ALL_LABEL, DATE_RANGE_OPTIONS, monthOptions, withAll, withCounts } from "../data/options";
import { useAppState } from "../data/store";
import { addDays, addMonths, formatDate, todayISO, type ISODate } from "../lib/date";
import { cx, money } from "../lib/format";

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

interface Entry {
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

/** Formatted paginated transaction history with search, date range, type, and category filters. */
export function MoneyHistory() {
  const s = useAppState();
  const edit = useEditor();
  const nav = useNavigate();
  const today = todayISO();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [dateRange, setDateRange] = useState<string>("all");
  const [cat, setCat] = useState<string>("all");
  const [q, setQ] = useState("");

  const entries = useMemo<Entry[]>(() => {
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
          open: () => nav(`/plans?tab=savings&focus=${g.id}`),
        }),
      ),
    );
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }, [s.expenses, s.bills, s.savings, edit, nav]);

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
  const inSearch = (e: Entry) => !qq || `${e.title} ${e.sub} ${e.catLabel}`.toLowerCase().includes(qq);

  const shown = useMemo(
    () => entries.filter((e) => inKind(e, kind) && inCat(e, cat) && inRange(e, dateRange) && inSearch(e)),
    [entries, kind, cat, dateRange, last7Cutoff, last30Cutoff, thisMonthKey, lastMonthKey, qq],
  );

  const { page, setPage, paged } = usePagination(shown, `${kind}|${dateRange}|${cat}|${q}`);

  const typeCount = (k: Kind | "all") => entries.filter((e) => inKind(e, k) && inCat(e, cat) && inRange(e, dateRange) && inSearch(e)).length;
  const rangeCount = (r: string) => entries.filter((e) => inKind(e, kind) && inCat(e, cat) && inRange(e, r) && inSearch(e)).length;
  const catCount = (c: string) => entries.filter((e) => inKind(e, kind) && inCat(e, c) && inRange(e, dateRange) && inSearch(e)).length;

  const out = shown.filter((e) => e.kind === "expense" || e.kind === "payment").reduce((a, e) => a - e.amount, 0);
  const saved = shown.filter((e) => e.kind === "saved").reduce((a, e) => a + e.amount, 0);
  const withdrawn = shown.filter((e) => e.kind === "withdrawn").reduce((a, e) => a - e.amount, 0);

  return (
    <section className="glass panel-pad">
      <div className="mb-4 grid grid-cols-3 gap-3 max-sm:grid-cols-1">
        {[
          { label: "Spent & paid", value: out, color: KIND_COLOR.expense },
          { label: "Saved", value: saved, color: KIND_COLOR.saved },
          { label: "Withdrawals", value: withdrawn, color: KIND_COLOR.withdrawn },
        ].map((x) => (
          <div key={x.label} className="glass-soft !rounded-[var(--r-sm)] p-3">
            <p className="text-soft flex items-center gap-1.5 text-[0.78rem]">
              <span className="dot" style={{ ["--tag" as string]: x.color }} /> {x.label}
            </p>
            <p className="num text-[1.25rem] font-semibold">{money(x.value, { decimals: false })}</p>
          </div>
        ))}
      </div>

      {/* Single unified filter row: Search, Type dropdown, Date range, Category */}
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[190px] flex-1">
          <Search size={16} className="text-soft absolute top-1/2 left-3 -translate-y-1/2" />
          <input
            className="input !min-h-[38px] !py-1 !pl-9 text-sm"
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
          title="No transactions match"
          body="Try adjusting your search term, date range, category, or transaction type."
          action={
            (q || kind !== "all" || dateRange !== "all" || cat !== "all") && (
              <button
                type="button"
                className="btn btn-tint btn-sm"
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
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--line)] text-[0.75rem] font-semibold text-soft">
                  <th className="px-3 py-2.5">Transaction</th>
                  <th className="px-3 py-2.5 max-sm:hidden">Category / Type</th>
                  <th className="px-3 py-2.5 max-md:hidden">Date</th>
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
                          <p className="truncate text-[0.92rem] font-medium group-hover:text-primary">{e.title}</p>
                          <p className="text-soft truncate text-[0.76rem]">
                            <span className="md:hidden">
                              {formatDate(e.date, { month: "short", day: "numeric" })} ·{" "}
                            </span>
                            {e.sub}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 align-middle max-sm:hidden">
                      <div className="flex flex-wrap gap-1.5">
                        <Tag color={KIND_COLOR[e.kind]}>{KIND_LABEL[e.kind]}</Tag>
                        <Tag color={e.color}>{e.catLabel}</Tag>
                      </div>
                    </td>
                    <td className="text-soft px-3 py-3 align-middle text-[0.82rem] whitespace-nowrap max-md:hidden">
                      {formatDate(e.date, { weekday: "short", month: "short", day: "numeric" })}
                      {e.date === today ? " · Today" : ""}
                    </td>
                    <td className={cx("num px-3 py-3 text-right align-middle text-[0.94rem] font-semibold whitespace-nowrap", e.amount >= 0 && "text-[color-mix(in_srgb,#1d8a62_85%,var(--c-text))]")}>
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
  );
}
