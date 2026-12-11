import { HandCoins, Heart, PiggyBank, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { Select } from "../components/ui/Overlay";
import { GOAL_CATS, GOAL_STATUS } from "../data/meta";
import { ALL_LABEL, SORT_ICON, SORT_LABEL, metaOptions, withAll, withCounts } from "../data/options";
import { goalProgress, savingsProgress } from "../data/selectors";
import { savedAmount, useAppState } from "../data/store";
import type { Goal, GoalCategory, GoalStatus, SavingsGoal, WishCategory, WishItem } from "../data/types";
import { compareDeadlines } from "../lib/date";
import { money } from "../lib/format";
import { GoalCard } from "../sections/GoalsView";
import { AddCard, ICON, PLAN_KIND, PlanSection, type PlanKind } from "../sections/PlanParts";
import { HistoryModal, SavingsGoalCard } from "../sections/SavingsView";
import { WishCard } from "../sections/WishlistView";

type PlanTypeParam = "all" | "goals" | "savings" | "wishlist";
type StatusFilter = "all" | GoalStatus;
type AreaFilter = "all" | GoalCategory;
type PlanSort = "deadline" | "progress" | "newest";

const VALID_TYPES = new Set<PlanTypeParam>(["all", "goals", "savings", "wishlist"]);
const KIND_OF: Record<Exclude<PlanTypeParam, "all">, PlanKind> = { goals: "goal", savings: "jar", wishlist: "wish" };
const SECTION_ORDER: PlanKind[] = ["goal", "jar", "wish"];

const STATUS_OPTIONS = withAll(ALL_LABEL.statuses, metaOptions(GOAL_STATUS));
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

type PlanItem =
  | { id: string; kind: "goal"; status: GoalStatus; area: GoalCategory; targetDate?: string; progress: number; createdAt: string; goal: Goal }
  | { id: string; kind: "jar"; status: GoalStatus; area: GoalCategory; targetDate?: string; progress: number; createdAt: string; savings: SavingsGoal }
  | { id: string; kind: "wish"; status: GoalStatus; area: GoalCategory; targetDate?: string; progress: number; createdAt: string; wish: WishItem };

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

  const allItems = useMemo<PlanItem[]>(
    () => [
      ...s.goals.map((g) => ({
        id: g.id,
        kind: "goal" as const,
        status: g.status,
        area: g.category,
        targetDate: g.targetDate,
        progress: goalProgress(g),
        createdAt: g.createdAt,
        goal: g,
      })),
      ...s.savings.map((g) => ({
        id: g.id,
        kind: "jar" as const,
        status: (g.achieved ? "done" : savedAmount(g) > 0 ? "active" : "planned") as GoalStatus,
        area: savingsArea(g),
        targetDate: g.targetDate,
        progress: savingsProgress(g),
        createdAt: g.createdAt,
        savings: g,
      })),
      ...s.wishlist.map((w) => ({
        id: w.id,
        kind: "wish" as const,
        status: (w.purchased ? "done" : w.savingsGoalId ? "active" : "planned") as GoalStatus,
        area: WISH_AREA[w.category],
        targetDate: w.plannedDate,
        progress: w.purchased ? 100 : 0,
        createdAt: w.createdAt,
        wish: w,
      })),
    ],
    [s.goals, s.savings, s.wishlist],
  );

  // Filters apply inside every section; the sort orders items within a section (finished ones last).
  const filtered = useMemo(() => {
    const out = allItems.filter((x) => inView(x, only) && matchesStatus(x, status) && matchesArea(x, area));
    return out.sort((a, b) => {
      if (status === "all" && (a.status === "done") !== (b.status === "done")) {
        return Number(a.status === "done") - Number(b.status === "done");
      }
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

  const sections = only ? [only] : SECTION_ORDER;

  return (
    <div className="plans-page">
      <header className="plans-head">
        <div className="plans-title">
          <h1>Plans</h1>
          <p>
            {plural(filtered.length, "plan", "plans")} shown · {whole(totalSaved)} saved across {plural(s.savings.length, "jar", "jars")}
          </p>
        </div>
        <div className="plans-head-actions">
          {s.savings.length > 0 && (
            <button type="button" className="btn" onClick={() => edit("contribution")}>
              <HandCoins {...ICON} aria-hidden="true" /> Add savings
            </button>
          )}
          <button type="button" className="btn" onClick={() => edit("savings")}>
            <PiggyBank {...ICON} aria-hidden="true" /> New jar
          </button>
          <button type="button" className="btn" onClick={() => edit("wish")}>
            <Heart {...ICON} aria-hidden="true" /> Add wish
          </button>
          <button type="button" className="btn btn-primary" onClick={() => edit("goal")}>
            <Plus {...ICON} aria-hidden="true" /> New goal
          </button>
        </div>
      </header>

      <div className="plans-filters" role="group" aria-label="Plan filters">
        <div className="filter-select">
          <Select<StatusFilter> compact value={status} onChange={setStatus} ariaLabel="Status" options={withCounts(STATUS_OPTIONS, statusCount)} />
        </div>
        <div className="filter-select">
          <Select<AreaFilter> compact value={area} onChange={setArea} ariaLabel="Area" options={withCounts(AREA_OPTIONS, areaCount)} />
        </div>
        {hasFilters && (
          <button
            type="button"
            className="btn btn-ghost plans-reset"
            onClick={() => {
              setStatus("all");
              setArea("all");
            }}
          >
            Reset filters
          </button>
        )}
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
      </div>

      {sections.map((kind) => {
        const items = filtered.filter((x) => x.kind === kind);
        const p = PLAN_KIND[kind];
        return (
          <PlanSection key={kind} kind={kind} summary={summary[kind]} seeAll={only ? { to: "/plans", label: "All plans" } : { to: `/plans?type=${p.param}`, label: "See all" }}>
            {items.length === 0 && hasFilters && <p className="plans-none">{p.none}</p>}
            <div className="plan-grid stagger">
              {items.map((item, i) => renderCard(item, i))}
              <AddCard kind={kind} onClick={create[kind]} />
            </div>
          </PlanSection>
        );
      })}

      <HistoryModal goal={s.savings.find((g) => g.id === historyFor?.id) ?? historyFor} open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </div>
  );
}
