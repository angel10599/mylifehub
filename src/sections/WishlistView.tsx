import { ArrowDownRight, CalendarDays, Check, Ellipsis, ExternalLink, Flag, Pencil, PiggyBank, Plus, RotateCcw, Search, ShoppingBag, Trash } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { Heart } from "../components/illustrations/Shapes";
import { Segmented } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { EmptyState, ExpandableText, SoftImage, Tag } from "../components/ui/Misc";
import { Menu, Select } from "../components/ui/Overlay";
import { ProgressBar } from "../components/ui/Progress";
import { WishArt } from "../components/widgets/shared";
import { PRIORITY, WISH_CATS } from "../data/meta";
import { ACTION_LABEL, ALL_LABEL, PRIORITY_OPTIONS, PRIORITY_ORDER, SORT_ICON, SORT_LABEL, completionLabel, withAll, withCounts } from "../data/options";
import { savingsProgress } from "../data/selectors";
import { patch, remove, useAppState } from "../data/store";
import type { Priority, WishCategory, WishItem } from "../data/types";
import { compareDeadlines, daysUntil, formatDate, relativeDay, todayISO } from "../lib/date";
import { money } from "../lib/format";

type Sort = "date" | "priority" | "price-asc" | "price-desc" | "newest";

export function WishCard({ w, i }: { w: WishItem; i: number }) {
  const s = useAppState();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const today = todayISO();
  const goal = w.savingsGoalId ? s.savings.find((g) => g.id === w.savingsGoalId) : undefined;
  const dropped = w.previousPrice !== undefined && w.previousPrice > w.price;
  const n = w.plannedDate ? daysUntil(w.plannedDate, today) : null;
  const overdue = !w.purchased && n !== null && n < 0;
  return (
    <article className="glass sheen group flex flex-col overflow-hidden transition-transform duration-500 hover:-translate-y-1" style={{ ["--i" as string]: i }}>
      <div className="relative">
        <SoftImage src={w.image} alt={w.name} className="aspect-[4/3]" fallback={<WishArt category={w.category} className="aspect-[4/3]" />} />
        <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
          <span className="tag !bg-[color-mix(in_srgb,var(--c-glass)_88%,transparent)]" style={{ ["--tag" as string]: PRIORITY[w.priority].color }}>
            <span className="dot" /> {PRIORITY[w.priority].label}
          </span>
          {dropped && (
            <span className="tag !bg-[color-mix(in_srgb,var(--c-glass)_88%,transparent)]" style={{ ["--tag" as string]: "#22a876" }}>
              <ArrowDownRight size={12} /> Price dropped
            </span>
          )}
        </div>
        {w.purchased && (
          <div className="absolute inset-0 grid place-items-center bg-[color-mix(in_srgb,var(--c-glass)_55%,transparent)] backdrop-blur-[2px]">
            <span className="tag !px-3 !py-1.5 text-sm" style={{ ["--tag" as string]: "#22a876" }}>
              <Check size={14} /> Bought {w.purchasedOn ? formatDate(w.purchasedOn) : ""}
            </span>
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start gap-2">
          <button className="min-w-0 flex-1 text-left" onClick={() => edit("wish", { item: w })}>
            <h3 className="h-card break-words leading-snug">{w.name}</h3>
            <p className="text-soft text-[0.78rem]">{WISH_CATS[w.category].label}</p>
          </button>
          <Menu
            label={`Actions for ${w.name}`}
            trigger={(p) => (
              <button {...p} className="btn btn-ghost btn-icon btn-sm -mt-1 -mr-1 flex-none">
                <Ellipsis size={16} />
              </button>
            )}
            items={[
              { label: ACTION_LABEL.edit, icon: Pencil, onSelect: () => edit("wish", { item: w }) },
              ...PRIORITY_ORDER
                .filter((p) => p !== w.priority)
                .map((p) => ({
                  label: `Set ${PRIORITY[p].label.toLowerCase()} priority`,
                  icon: Flag,
                  onSelect: () => {
                    patch("wishlist", w.id, { priority: p });
                    toast({ title: `Priority set to ${PRIORITY[p].label.toLowerCase()}`, body: w.name });
                  },
                })),
              {
                label: completionLabel("wish", w.purchased),
                icon: w.purchased ? RotateCcw : ShoppingBag,
                onSelect: () => patch("wishlist", w.id, { purchased: !w.purchased, purchasedOn: w.purchased ? undefined : today }),
              },
              {
                label: ACTION_LABEL.delete,
                icon: Trash,
                danger: true,
                onSelect: async () => {
                  if (await confirm({ title: "Delete this item?", body: `"${w.name}" will be taken off your wishlist.` })) {
                    remove("wishlist", w.id);
                    toast({ title: "Deleted from wishlist", tone: "info" });
                  }
                },
              },
            ]}
          />
        </div>
        <p className="mt-2 flex items-baseline gap-2">
          <span className="num text-[1.4rem] leading-none font-[560]">{money(w.price, { decimals: !Number.isInteger(w.price) })}</span>
          {w.previousPrice !== undefined && w.previousPrice !== w.price && <span className="num text-soft text-sm line-through">{money(w.previousPrice, { decimals: false })}</span>}
        </p>
        <div className="text-soft mt-2 grid gap-1.5 text-[0.78rem]">
          {w.plannedDate && !w.purchased && (
            <div>
              <Tag color={overdue ? "#d9574f" : n === 0 ? "var(--c-primary)" : "#9a93b0"} icon={CalendarDays}>
                {overdue ? `Past target · ${formatDate(w.plannedDate)}` : `Buy ${relativeDay(w.plannedDate, today).toLowerCase()} · ${formatDate(w.plannedDate)}`}
              </Tag>
            </div>
          )}
          {w.notes && <ExpandableText text={w.notes} lines={2} className="leading-relaxed" />}
        </div>
        {goal && !w.purchased && (
          <div className="glass-soft mt-3 !rounded-[var(--r-sm)] p-2.5">
            <p className="mb-1.5 flex items-center gap-1.5 text-[0.76rem] font-medium">
              <PiggyBank size={13} style={{ color: goal.color }} /> Saving from {goal.name} · {Math.round(savingsProgress(goal))}%
            </p>
            <ProgressBar value={savingsProgress(goal)} color={goal.color} thin label={`${goal.name} progress`} />
          </div>
        )}
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          {!w.purchased ? (
            <button
              className="btn btn-primary btn-sm flex-1"
              onClick={() => {
                patch("wishlist", w.id, { purchased: true, purchasedOn: today });
                toast({ title: "Marked as purchased", body: w.name, tone: "celebrate", action: { label: "Undo", onClick: () => patch("wishlist", w.id, { purchased: false, purchasedOn: undefined }) } });
              }}
            >
              <ShoppingBag size={15} /> Bought it
            </button>
          ) : (
            <button className="btn btn-sm flex-1" onClick={() => patch("wishlist", w.id, { purchased: false, purchasedOn: undefined })}>
              <RotateCcw size={14} /> Back to wishlist
            </button>
          )}
          {w.link && (
            <a className="btn btn-sm" href={w.link} target="_blank" rel="noreferrer noopener" aria-label={`Open product page for ${w.name}`}>
              <ExternalLink size={14} /> Shop
            </a>
          )}
        </div>
      </div>
    </article>
  );
}

export function WishlistView() {
  const s = useAppState();
  const edit = useEditor();
  const today = todayISO();
  const [tab, setTab] = useState<"wanted" | "bought">("wanted");
  const [cat, setCat] = useState<WishCategory | "all">("all");
  const [pri, setPri] = useState<Priority | "all">("all");
  const [sort, setSort] = useState<Sort>("date");
  const [q, setQ] = useState("");

  const wanted = s.wishlist.filter((w) => !w.purchased);
  /** Whether an item shows with the current tab, category and search, at priority `p`. */
  const matches = (w: WishItem, p: Priority | "all") => {
    const needle = q.trim().toLowerCase();
    return (
      (tab === "wanted" ? !w.purchased : w.purchased) &&
      (cat === "all" || w.category === cat) &&
      (p === "all" || w.priority === p) &&
      (!needle || `${w.name} ${w.notes ?? ""}`.toLowerCase().includes(needle))
    );
  };
  const priCount = (p: Priority | "all") => s.wishlist.filter((w) => matches(w, p)).length;
  const list = useMemo(() => {
    const l = s.wishlist.filter((w) => matches(w, pri));
    const sorters: Record<Sort, (a: WishItem, b: WishItem) => number> = {
      date: (a, b) => compareDeadlines({ date: a.plannedDate }, { date: b.plannedDate }) || PRIORITY[a.priority].rank - PRIORITY[b.priority].rank,
      priority: (a, b) => PRIORITY[a.priority].rank - PRIORITY[b.priority].rank || compareDeadlines({ date: a.plannedDate }, { date: b.plannedDate }),
      "price-asc": (a, b) => a.price - b.price,
      "price-desc": (a, b) => b.price - a.price,
      newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
    };
    return l.sort(tab === "bought" ? (a, b) => (b.purchasedOn ?? "").localeCompare(a.purchasedOn ?? "") : sorters[sort]);
  }, [s.wishlist, tab, cat, pri, q, sort]);

  const total = wanted.reduce((a, w) => a + w.price, 0);
  const thisMonth = wanted.filter((w) => w.plannedDate && w.plannedDate.slice(0, 7) === today.slice(0, 7));
  const drops = wanted.filter((w) => w.previousPrice !== undefined && w.previousPrice > w.price);

  return (
    <div>

      <section className="mb-4 grid gap-3 sm:grid-cols-3">
        {[
          { label: "Total of your wishlist", value: money(total, { decimals: false }), sub: `${wanted.length} items` },
          { label: "Planned this month", value: money(thisMonth.reduce((a, w) => a + w.price, 0), { decimals: false }), sub: thisMonth.length ? thisMonth.map((w) => w.name).slice(0, 2).join(", ") : "Nothing planned yet" },
          { label: "Price drops", value: String(drops.length), sub: drops.length ? `Save ${money(drops.reduce((a, w) => a + (w.previousPrice! - w.price), 0), { decimals: false })}` : "Update prices as you check them" },
        ].map((x, i) => (
          <div key={x.label} className="glass-soft relative overflow-hidden !rounded-[var(--r-md)] p-4">
            {i === 0 && <Heart size={30} className="absolute -right-1 -bottom-1 rotate-12 opacity-40" />}
            <p className="text-soft text-sm">{x.label}</p>
            <p className="num text-[1.7rem] leading-tight font-[560]">{x.value}</p>
            <p className="text-soft truncate text-[0.78rem]">{x.sub}</p>
          </div>
        ))}
      </section>

      <section className="glass-soft mb-4 grid gap-3 !rounded-[var(--r-md)] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={tab}
            onChange={setTab}
            ariaLabel="Which items"
            options={[
              { value: "wanted", label: `Wanted · ${wanted.length}` },
              { value: "bought", label: `Purchased · ${s.wishlist.length - wanted.length}` },
            ]}
          />
          <div className="relative min-w-[170px] flex-1">
            <Search size={16} className="text-soft absolute top-1/2 left-3 -translate-y-1/2" />
            <input className="input !min-h-[38px] !py-1 !pl-9 text-sm" placeholder="Search wishlist" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search wishlist" />
          </div>
          <div className="filter-select">
            <Select compact value={pri} onChange={setPri} ariaLabel="Priority" options={withCounts(withAll(ALL_LABEL.priorities, PRIORITY_OPTIONS), priCount)} />
          </div>
          {tab === "wanted" && (
            <div className="filter-select">
              <Select
                compact
                icon={SORT_ICON}
                value={sort}
                onChange={setSort}
                ariaLabel="Sort by"
                options={[
                  { value: "date", label: SORT_LABEL.planned },
                  { value: "priority", label: SORT_LABEL.priority },
                  { value: "price-asc", label: SORT_LABEL.priceAsc },
                  { value: "price-desc", label: SORT_LABEL.priceDesc },
                  { value: "newest", label: SORT_LABEL.newest },
                ]}
              />
            </div>
          )}
        </div>
        <div className="scroll-x flex gap-1.5">
          <button className="chip" aria-pressed={cat === "all"} onClick={() => setCat("all")}>
            {ALL_LABEL.categories}
          </button>
          {(Object.keys(WISH_CATS) as WishCategory[]).map((c) => {
            const I = WISH_CATS[c].icon;
            return (
              <button key={c} className="chip" aria-pressed={cat === c} style={{ ["--tag" as string]: WISH_CATS[c].color }} onClick={() => setCat(cat === c ? "all" : c)}>
                <I size={14} /> {WISH_CATS[c].label}
              </button>
            );
          })}
        </div>
      </section>

      {list.length === 0 ? (
        <section className="glass panel-pad">
          <EmptyState
            art="bag"
            title={s.wishlist.length === 0 ? "Your wishlist is empty" : tab === "bought" ? "Nothing purchased yet" : "Nothing matches"}
            body={s.wishlist.length === 0 ? "Save things you want, add a price and a date, and plan for them." : tab === "bought" ? "Items you mark as bought land here." : "Try a different filter or search."}
            action={
              s.wishlist.length === 0 ? (
                <button className="btn btn-primary" onClick={() => edit("wish")}>
                  <Plus size={16} /> Add your first item
                </button>
              ) : tab === "wanted" ? (
                <button className="btn btn-tint btn-sm" onClick={() => (setCat("all"), setPri("all"), setQ(""))}>
                  Clear filters
                </button>
              ) : undefined
            }
          />
        </section>
      ) : (
        <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {list.map((w, i) => (
            <WishCard key={w.id} w={w} i={i} />
          ))}
        </div>
      )}
    </div>
  );
}
