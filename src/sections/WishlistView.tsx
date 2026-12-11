import { ArrowDownRight, Check, Ellipsis, ExternalLink, Flag, Heart as HeartIcon, Pencil, PiggyBank, Plus, RotateCcw, Search, ShoppingBag, Trash } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { useWishPurchase } from "../components/forms/useWishPurchase";
import { Heart } from "../components/illustrations/Shapes";
import { Segmented } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { EmptyState, SoftImage } from "../components/ui/Misc";
import { Menu, Select } from "../components/ui/Overlay";
import { PRIORITY, WISH_CATS } from "../data/meta";
import { ACTION_LABEL, ALL_LABEL, PRIORITY_OPTIONS, PRIORITY_ORDER, SORT_ICON, SORT_LABEL, completionLabel, withAll, withCounts } from "../data/options";
import { savingsProgress } from "../data/selectors";
import { patch, remove, useAppState } from "../data/store";
import type { Priority, WishCategory, WishItem } from "../data/types";
import { compareDeadlines, daysUntil, formatDate, relativeDay, todayISO } from "../lib/date";
import { cx, money } from "../lib/format";
import { PlanCard } from "./PlanParts";

type Sort = "date" | "priority" | "price-asc" | "price-desc" | "newest";

/** A wish on the Plans page: photo, name + price, category · note, priority chip, buy date + ⋯ and Bought it. */
export function WishCard({ w, i }: { w: WishItem; i: number }) {
  const s = useAppState();
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const { markPurchased, returnToWishlist, togglePurchased } = useWishPurchase();
  const today = todayISO();
  const goal = w.savingsGoalId ? s.savings.find((g) => g.id === w.savingsGoalId) : undefined;
  const dropped = w.previousPrice !== undefined && w.previousPrice > w.price;
  const n = w.plannedDate ? daysUntil(w.plannedDate, today) : null;
  const overdue = !w.purchased && n !== null && n < 0;
  const note = w.notes?.trim().replace(/\s+/g, " ");
  const sub = [WISH_CATS[w.category].label, note && `note: ${note}`].filter(Boolean).join(" · ");
  const when = w.purchased
    ? `Bought${w.purchasedOn ? ` ${formatDate(w.purchasedOn)}` : ""}`
    : !w.plannedDate
      ? "No date planned"
      : overdue
        ? `Past target · ${formatDate(w.plannedDate)}`
        : `Buy ${relativeDay(w.plannedDate, today).toLowerCase()} · ${formatDate(w.plannedDate)}`;
  const fallback = (
    <span className="plan-tile-icon" aria-hidden="true">
      <HeartIcon size={40} strokeWidth={1.8} />
    </span>
  );
  return (
    <PlanCard
      done={w.purchased}
      style={{ ["--i" as string]: i }}
      tile={
        <>
          <SoftImage src={w.image} alt={w.name} className="plan-tile-img" fallback={fallback} />
          {w.purchased && (
            <span className="plan-tile-badge" aria-hidden="true">
              <Check size={16} strokeWidth={2.4} />
            </span>
          )}
        </>
      }
      title={
        <button type="button" className="plan-title-link" onClick={() => edit("wish", { item: w })}>
          {w.name}
        </button>
      }
      right={
        <span className="plan-amount">
          <span className="num plan-amount-main">{money(w.price, { decimals: !Number.isInteger(w.price) })}</span>
        </span>
      }
      sub={<span title={sub}>{sub}</span>}
      row3={
        <div className="plan-chips">
          <span className="tag plan-chip" style={{ ["--tag" as string]: PRIORITY[w.priority].color }}>
            <span className="dot plan-dot" /> {PRIORITY[w.priority].label} priority
          </span>
          {dropped && (
            <span className="tag plan-chip" style={{ ["--tag" as string]: "#22a876" }} title={`Was ${money(w.previousPrice!, { decimals: false })}`}>
              <ArrowDownRight size={13} aria-hidden="true" /> Price dropped
            </span>
          )}
          {goal && !w.purchased && (
            <span className="tag plan-chip" style={{ ["--tag" as string]: goal.color }}>
              <PiggyBank size={13} aria-hidden="true" /> {goal.name} · {Math.round(savingsProgress(goal))}%
            </span>
          )}
        </div>
      }
      meta={<span className={cx(overdue && "plan-meta-alert")}>{when}</span>}
      actions={
        <>
          {w.link && (
            <a className="btn btn-icon" href={w.link} target="_blank" rel="noreferrer noopener" aria-label={`Open product page for ${w.name}`} title="Shop">
              <ExternalLink size={18} strokeWidth={1.8} aria-hidden="true" />
            </a>
          )}
          <Menu
            label={`Actions for ${w.name}`}
            trigger={(p) => (
              <button {...p} type="button" className="btn btn-icon">
                <Ellipsis size={18} strokeWidth={1.8} aria-hidden="true" />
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
                onSelect: () => togglePurchased(w.id),
              },
              {
                label: ACTION_LABEL.delete,
                icon: Trash,
                danger: true,
                onSelect: async () => {
                  if (await confirm({ title: "Are you sure you want to remove this item from your wishlist?", body: `"${w.name}" will be taken off your wishlist.`, confirmLabel: "Remove Item" })) {
                    remove("wishlist", w.id);
                    toast({ title: "Deleted from wishlist", tone: "info" });
                  }
                },
              },
            ]}
          />
          {!w.purchased ? (
            <button type="button" className="btn" onClick={() => void markPurchased(w.id)}>
              <ShoppingBag size={18} strokeWidth={1.8} aria-hidden="true" /> Bought it
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => void returnToWishlist(w.id)}>
              <RotateCcw size={18} strokeWidth={1.8} aria-hidden="true" /> Back to wishlist
            </button>
          )}
        </>
      }
    />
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
