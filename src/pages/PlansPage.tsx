import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { PageHeader } from "../components/ui/Misc";
import { Select, type Option } from "../components/ui/Overlay";
import { GOAL_CATS, GOAL_STATUS } from "../data/meta";
import { ALL_LABEL, SORT_ICON, SORT_LABEL, metaOptions, withAll, withCounts } from "../data/options";
import { goalProgress, savingsProgress } from "../data/selectors";
import { savedAmount, useAppState } from "../data/store";
import type { Goal, GoalCategory, GoalStatus, SavingsGoal, WishCategory, WishItem } from "../data/types";
import { compareDeadlines, fromISO, toISO, todayISO } from "../lib/date";
import { cx, money } from "../lib/format";
import { GoalCard } from "../sections/GoalsView";
import { PLAN_KIND, PlanSection, type PlanKind } from "../sections/PlanParts";
import { HistoryModal, SavingsGoalCard } from "../sections/SavingsView";
import { WishCard } from "../sections/WishlistView";

type PlanTypeParam = "all" | "goals" | "savings" | "wishlist";
/** A status belongs to one kind of plan: goals have their own statuses, a jar is saving or reached, a wish is wanted or bought. */
type StatusKey = `goal:${GoalStatus}` | "jar:saving" | "jar:reached" | "wish:wanted" | "wish:bought";
type StatusFilter = "all" | StatusKey;
type AreaFilter = "all" | GoalCategory;
type PlanSort = "deadline" | "progress" | "newest";

const VALID_TYPES = new Set<PlanTypeParam>(["all", "goals", "savings", "wishlist"]);
const KIND_OF: Record<Exclude<PlanTypeParam, "all">, PlanKind> = { goals: "goal", savings: "jar", wishlist: "wish" };
const SECTION_ORDER: PlanKind[] = ["goal", "jar", "wish"];

/** Status choices, listed under each section's heading. Labels follow the cards' own wording and never repeat. */
const STATUS_BY_KIND: Record<PlanKind, Option<StatusKey>[]> = {
  goal: metaOptions(GOAL_STATUS).map((o) => ({ ...o, value: `goal:${o.value}` as StatusKey })),
  jar: [
    { value: "jar:saving", label: "Saving", color: GOAL_STATUS.active.color },
    { value: "jar:reached", label: "Reached", color: GOAL_STATUS.done.color },
  ],
  wish: [
    { value: "wish:wanted", label: "Wanted", color: GOAL_STATUS.active.color },
    { value: "wish:bought", label: "Bought", color: GOAL_STATUS.done.color },
  ],
};
const statusKind = (st: StatusKey) => st.slice(0, st.indexOf(":")) as PlanKind;
const AREA_OPTIONS = withAll(ALL_LABEL.areas, metaOptions(GOAL_CATS));

function savingsArea(g: SavingsGoal): GoalCategory {
  if (g.icon === "plane") return "travel";
  if (g.icon === "school") return "education";
  if (g.icon === "laptop" || g.icon === "camera") return "project";
  return "financial";
}

const WISH_AREA: Record<WishCategory, GoalCategory> = {
  electronics: "project",
  clothing: "personal",
  beauty: "health",
  home: "personal",
  school: "education",
  hobbies: "personal",
  gifts: "personal",
  other: "financial",
};

/** How many of each kind the overview shows; "See all" opens the rest. */
const PREVIEW_COUNT = 2;

/** Milliseconds of an ISO time; 0 when it's missing or unreadable. */
const msOf = (iso: string | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/**
 * When a plan last changed, as far as its record tells (goals, jars and wishes keep no edit time of their own): its
 * creation time, or a later day of dated activity, counted at that day's end; future-dated activity doesn't count.
 * `later`: a jar's contributions or a goal's milestones — dated the day the plan was made they may come from its create
 * form, so they count from the next day on. `any`: always a change (a wish's purchase).
 */
function lastActivity(created: number, today: string, { later = [], any = [] }: { later?: (string | undefined)[]; any?: (string | undefined)[] }): number {
  const createdDay = created ? toISO(new Date(created)) : "";
  let at = created;
  const count = (d: string | undefined, after: string) => {
    if (!d || d <= after || d > today) return;
    const endOfDay = fromISO(d).getTime() + 86_399_999;
    if (!Number.isNaN(endOfDay)) at = Math.max(at, endOfDay);
  };
  later.forEach((d) => count(d, createdDay));
  any.forEach((d) => count(d, ""));
  return at;
}

type PlanBase = {
  id: string;
  status: StatusKey;
  done: boolean;
  area: GoalCategory;
  targetDate?: string;
  progress: number;
  createdAt: string;
  /** creation time and last activity in ms, for the overview's "latest first" (see lastActivity) */
  created: number;
  recent: number;
};
type PlanItem = (PlanBase & { kind: "goal"; goal: Goal }) | (PlanBase & { kind: "jar"; savings: SavingsGoal }) | (PlanBase & { kind: "wish"; wish: WishItem });

/** Latest activity first, then newest created; ties go by id, so the order is the same on every device and after a reload. */
const latestFirst = (a: PlanItem, b: PlanItem) => b.recent - a.recent || b.created - a.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const inView = (x: PlanItem, only: PlanKind | null) => !only || x.kind === only;
const matchesStatus = (x: PlanItem, st: StatusFilter) => st === "all" || x.status === st;
const matchesArea = (x: PlanItem, ar: AreaFilter) => ar === "all" || x.area === ar;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const whole = (n: number) => money(n, { decimals: false });

export default function PlansPage() {
  const s = useAppState();
  const edit = useEditor();
  const [params] = useSearchParams();

  // ?type= (or the older ?tab=) shows one section on its own: it's where "See all" and links from Home go.
  const rawType = (params.get("type") || params.get("tab") || "all") as PlanTypeParam;
  const only: PlanKind | null = VALID_TYPES.has(rawType) && rawType !== "all" ? KIND_OF[rawType] : null;
  const focus = params.get("focus");

  const [status, setStatus] = useState<StatusFilter>("all");
  const [area, setArea] = useState<AreaFilter>("all");
  const [sort, setSort] = useState<PlanSort>("deadline");
  const [historyFor, setHistoryFor] = useState<SavingsGoal | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    if (focus) {
      window.setTimeout(() => document.getElementById(`goal-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 250);
    }
  }, [focus]);

  // A status from another kind of plan doesn't apply when one section is shown on its own, so it's cleared.
  if (status !== "all" && only && statusKind(status) !== only) setStatus("all");
  const statusOptions = useMemo(
    () =>
      withAll(
        ALL_LABEL.statuses,
        (only ? [only] : SECTION_ORDER).flatMap((k) => STATUS_BY_KIND[k].map((o) => ({ ...o, group: only ? undefined : PLAN_KIND[k].title }))),
      ),
    [only],
  );

  const today = todayISO();
  const allItems = useMemo<PlanItem[]>(
    () => [
      ...s.goals.map((g) => ({
        created: msOf(g.createdAt),
        recent: lastActivity(msOf(g.createdAt), today, { later: g.milestones.map((x) => x.doneOn) }),
        id: g.id,
        kind: "goal" as const,
        status: `goal:${g.status}` as StatusKey,
        done: g.status === "done",
        area: g.category,
        targetDate: g.targetDate,
        progress: goalProgress(g),
        createdAt: g.createdAt,
        goal: g,
      })),
      ...s.savings.map((g) => ({
        created: msOf(g.createdAt),
        recent: lastActivity(msOf(g.createdAt), today, { later: g.history.map((e) => e.date) }),
        id: g.id,
        kind: "jar" as const,
        status: (g.achieved ? "jar:reached" : "jar:saving") as StatusKey,
        done: g.achieved,
        area: savingsArea(g),
        targetDate: g.targetDate,
        progress: savingsProgress(g),
        createdAt: g.createdAt,
        savings: g,
      })),
      ...s.wishlist.map((w) => ({
        created: msOf(w.createdAt),
        recent: lastActivity(msOf(w.createdAt), today, { any: [w.purchased ? w.purchasedOn : undefined] }),
        id: w.id,
        kind: "wish" as const,
        status: (w.purchased ? "wish:bought" : "wish:wanted") as StatusKey,
        done: w.purchased,
        area: WISH_AREA[w.category],
        targetDate: w.plannedDate,
        progress: w.purchased ? 100 : 0,
        createdAt: w.createdAt,
        wish: w,
      })),
    ],
    [s.goals, s.savings, s.wishlist, today],
  );

  // Filters apply inside every section; the sort orders items within a section (finished ones last).
  const filtered = useMemo(() => {
    const out = allItems.filter((x) => inView(x, only) && matchesStatus(x, status) && matchesArea(x, area));
    return out.sort((a, b) => {
      if (status === "all" && a.done !== b.done) return Number(a.done) - Number(b.done);
      if (sort === "progress") return b.progress - a.progress || compareDeadlines({ date: a.targetDate }, { date: b.targetDate });
      if (sort === "newest") return b.createdAt.localeCompare(a.createdAt);
      return compareDeadlines({ date: a.targetDate }, { date: b.targetDate }) || b.progress - a.progress;
    });
  }, [allItems, only, status, area, sort]);

  // Faceted counts that reflect the other active filter
  const statusCount = (st: StatusFilter) => allItems.filter((x) => inView(x, only) && matchesStatus(x, st) && matchesArea(x, area)).length;
  const areaCount = (ar: AreaFilter) => allItems.filter((x) => inView(x, only) && matchesStatus(x, status) && matchesArea(x, ar)).length;
  const hasFilters = status !== "all" || area !== "all";

  const totalSaved = s.savings.reduce((a, g) => a + savedAmount(g), 0);
  const totalTarget = s.savings.reduce((a, g) => a + g.target, 0);
  const wanted = s.wishlist.filter((w) => !w.purchased);
  const summary: Record<PlanKind, string> = {
    goal: `${s.goals.filter((g) => g.status === "active").length} in progress`,
    jar: `${whole(totalSaved)} of ${whole(totalTarget)} saved`,
    wish: `${whole(wanted.reduce((a, w) => a + w.price, 0))} total`,
  };
  const create: Record<PlanKind, () => void> = {
    goal: () => edit("goal"),
    jar: () => edit("savings"),
    wish: () => edit("wish"),
  };

  const renderCard = (item: PlanItem, i: number): ReactNode => {
    if (item.kind === "goal") return <GoalCard key={item.id} g={item.goal} i={i} />;
    if (item.kind === "jar") {
      return (
        <SavingsGoalCard
          key={item.id}
          g={item.savings}
          i={i}
          focused={focus === item.id}
          onHistory={() => {
            setHistoryFor(item.savings);
            setHistoryOpen(true);
          }}
        />
      );
    }
    return <WishCard key={item.id} w={item.wish} i={i} />;
  };

  // A status belongs to one kind of plan, so picking one shows only that kind's section.
  const sections = status !== "all" ? [statusKind(status)] : only ? [only] : SECTION_ORDER;

  return (
    <div>
      <PageHeader
        title="Plans"
        subtitle={only ? `${plural(filtered.length, "plan", "plans")} shown` : `${plural(filtered.length, "plan", "plans")}${hasFilters ? (filtered.length === 1 ? " matches these filters" : " match these filters") : ""}`}
        actionsClassName="plans-actions"
        actions={SECTION_ORDER.map((kind) => {
          const m = PLAN_KIND[kind];
          return (
            <button key={kind} type="button" className={cx("btn", kind === "goal" && "btn-primary")} onClick={create[kind]}>
              <m.icon size={16} aria-hidden="true" /> {m.add}
            </button>
          );
        })}
      />

      <section className="glass-soft mb-6 flex flex-wrap items-center gap-3 !rounded-[var(--r-md)] p-3.5" aria-label="Plan filters">
        <div className="filter-select">
          <Select<StatusFilter> compact value={status} onChange={setStatus} ariaLabel="Status" options={withCounts(statusOptions, statusCount)} />
        </div>
        <div className="filter-select">
          <Select<AreaFilter> compact value={area} onChange={setArea} ariaLabel="Area" options={withCounts(AREA_OPTIONS, areaCount)} />
        </div>
        {hasFilters && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setStatus("all");
              setArea("all");
            }}
          >
            Reset filters
          </button>
        )}
        {/* The overview always shows each section's latest items; sorting applies to a section's full list */}
        {only && (
          <div className="filter-select plans-sort">
            <Select<PlanSort>
              compact
              icon={SORT_ICON}
              value={sort}
              onChange={setSort}
              ariaLabel="Sort by"
              options={[
                { value: "deadline", label: SORT_LABEL.target },
                { value: "progress", label: SORT_LABEL.progress },
                { value: "newest", label: SORT_LABEL.newest },
              ]}
            />
          </div>
        )}
      </section>

      <div className="grid gap-8">
        {sections.map((kind) => {
          const items = filtered.filter((x) => x.kind === kind);
          // The overview previews the latest few; the full list keeps the chosen sort.
          const shown = only ? items : [...items].sort(latestFirst).slice(0, PREVIEW_COUNT);
          const hasAny = allItems.some((x) => x.kind === kind);
          return (
            <PlanSection key={kind} kind={kind} summary={summary[kind]} back={!!only}>
              {shown.length === 0 ? (
                <p className="plan-empty glass-soft text-soft text-sm">{hasAny ? PLAN_KIND[kind].none : PLAN_KIND[kind].empty}</p>
              ) : (
                <div className={cx("plan-grid stagger", !only && "is-preview")}>{shown.map((item, i) => renderCard(item, i))}</div>
              )}
            </PlanSection>
          );
        })}
      </div>

      <HistoryModal goal={s.savings.find((g) => g.id === historyFor?.id) ?? historyFor} open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </div>
  );
}
