import { HandCoins, Heart, PiggyBank, Plus, Target } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { EmptyState, PageHeader } from "../components/ui/Misc";
import { Select } from "../components/ui/Overlay";
import { GOAL_CATS, GOAL_STATUS } from "../data/meta";
import { ALL_LABEL, SORT_ICON, SORT_LABEL, metaOptions, withAll, withCounts } from "../data/options";
import { goalProgress, savingsProgress } from "../data/selectors";
import { savedAmount, useAppState } from "../data/store";
import type { Goal, GoalCategory, GoalStatus, SavingsGoal, WishCategory, WishItem } from "../data/types";
import { compareDeadlines } from "../lib/date";
import { money } from "../lib/format";
import { GoalCard } from "../sections/GoalsView";
import { HistoryModal, SavingsGoalCard } from "../sections/SavingsView";
import { WishCard } from "../sections/WishlistView";

type PlanTypeFilter = "all" | "goals" | "savings" | "wishlist";
type StatusFilter = "all" | GoalStatus;
type AreaFilter = "all" | GoalCategory;
type PlanSort = "deadline" | "progress" | "newest";

const VALID_TYPES = new Set<PlanTypeFilter>(["all", "goals", "savings", "wishlist"]);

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
  | { id: string; planType: "goals"; status: GoalStatus; area: GoalCategory; targetDate?: string; progress: number; createdAt: string; goal: Goal }
  | { id: string; planType: "savings"; status: GoalStatus; area: GoalCategory; targetDate?: string; progress: number; createdAt: string; savings: SavingsGoal }
  | { id: string; planType: "wishlist"; status: GoalStatus; area: GoalCategory; targetDate?: string; progress: number; createdAt: string; wish: WishItem };

export default function PlansPage() {
  const s = useAppState();
  const edit = useEditor();
  const [params, setParams] = useSearchParams();

  const rawType = (params.get("type") || params.get("tab") || "all") as PlanTypeFilter;
  const planType: PlanTypeFilter = VALID_TYPES.has(rawType) ? rawType : "all";
  const focus = params.get("focus");

  const setPlanType = (next: PlanTypeFilter) => {
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete("tab");
        n.delete("focus");
        if (next === "all") n.delete("type");
        else n.set("type", next);
        return n;
      },
      { replace: true },
    );
  };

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

  const allItems = useMemo<PlanItem[]>(() => {
    const items: PlanItem[] = [
      ...s.goals.map((g) => ({
        id: g.id,
        planType: "goals" as const,
        status: g.status,
        area: g.category,
        targetDate: g.targetDate,
        progress: goalProgress(g),
        createdAt: g.createdAt,
        goal: g,
      })),
      ...s.savings.map((g) => ({
        id: g.id,
        planType: "savings" as const,
        status: (g.achieved ? "done" : savedAmount(g) > 0 ? "active" : "planned") as GoalStatus,
        area: savingsArea(g),
        targetDate: g.targetDate,
        progress: savingsProgress(g),
        createdAt: g.createdAt,
        savings: g,
      })),
      ...s.wishlist.map((w) => ({
        id: w.id,
        planType: "wishlist" as const,
        status: (w.purchased ? "done" : w.savingsGoalId ? "active" : "planned") as GoalStatus,
        area: WISH_AREA[w.category],
        targetDate: w.plannedDate,
        progress: w.purchased ? 100 : 0,
        createdAt: w.createdAt,
        wish: w,
      })),
    ];
    return items;
  }, [s.goals, s.savings, s.wishlist]);

  const matchesType = (x: PlanItem, t: PlanTypeFilter) => t === "all" || x.planType === t;
  const matchesStatus = (x: PlanItem, st: StatusFilter) => st === "all" || x.status === st;
  const matchesArea = (x: PlanItem, ar: AreaFilter) => ar === "all" || x.area === ar;

  const filtered = useMemo(() => {
    const out = allItems.filter((x) => matchesType(x, planType) && matchesStatus(x, status) && matchesArea(x, area));
    return [...out].sort((a, b) => {
      if (status === "all" && (a.status === "done") !== (b.status === "done")) {
        return Number(a.status === "done") - Number(b.status === "done");
      }
      if (sort === "progress") return b.progress - a.progress || compareDeadlines({ date: a.targetDate }, { date: b.targetDate });
      if (sort === "newest") return b.createdAt.localeCompare(a.createdAt);
      return compareDeadlines({ date: a.targetDate }, { date: b.targetDate }) || b.progress - a.progress;
    });
  }, [allItems, planType, status, area, sort]);

  // Dynamic faceted counts reflecting active sibling filters
  const typeCount = (t: PlanTypeFilter) => allItems.filter((x) => matchesType(x, t) && matchesStatus(x, status) && matchesArea(x, area)).length;
  const statusCount = (st: StatusFilter) => allItems.filter((x) => matchesType(x, planType) && matchesStatus(x, st) && matchesArea(x, area)).length;
  const areaCount = (ar: AreaFilter) => allItems.filter((x) => matchesType(x, planType) && matchesStatus(x, status) && matchesArea(x, ar)).length;

  const totalSaved = s.savings.reduce((a, g) => a + savedAmount(g), 0);
  const activeItems = status === "all" ? filtered.filter((x) => x.status !== "done") : filtered;
  const doneItems = status === "all" ? filtered.filter((x) => x.status === "done") : [];
  const hasFilters = planType !== "all" || status !== "all" || area !== "all";

  const renderCard = (item: PlanItem, i: number) => {
    if (item.planType === "goals") return <GoalCard key={`g-${item.id}`} g={item.goal} i={i} />;
    if (item.planType === "savings") {
      return (
        <SavingsGoalCard
          key={`s-${item.id}`}
          g={item.savings}
          focused={focus === item.id}
          onHistory={() => {
            setHistoryFor(item.savings);
            setHistoryOpen(true);
          }}
        />
      );
    }
    return <WishCard key={`w-${item.id}`} w={item.wish} i={i} />;
  };

  return (
    <div>
      <PageHeader
        title="Plans"
        subtitle={`${filtered.length} ${filtered.length === 1 ? "plan" : "plans"} shown · ${money(totalSaved, { decimals: false })} saved across ${s.savings.length} jars`}
        actions={
          <div className="flex flex-wrap gap-2">
            {s.savings.length > 0 && (
              <button className="btn btn-sm sm:min-h-[38px]" onClick={() => edit("contribution")}>
                <HandCoins size={15} /> Add savings
              </button>
            )}
            <button className="btn btn-sm sm:min-h-[38px]" onClick={() => edit("savings")}>
              <PiggyBank size={15} /> New jar
            </button>
            <button className="btn btn-sm sm:min-h-[38px]" onClick={() => edit("wish")}>
              <Heart size={15} /> Add wish
            </button>
            <button className="btn btn-primary btn-sm sm:min-h-[38px]" onClick={() => edit("goal")}>
              <Plus size={16} /> New goal
            </button>
          </div>
        }
      />

      {/* Filter row: plan type, status, area, sort */}
      <section className="glass-soft mb-5 flex flex-wrap items-center gap-3 !rounded-[var(--r-md)] p-3.5" aria-label="Plan filters">
        <div className="filter-select">
          <Select<PlanTypeFilter>
            compact
            value={planType}
            onChange={setPlanType}
            ariaLabel="Plan type"
            options={withCounts<PlanTypeFilter>(
              [
                { value: "all", label: ALL_LABEL.types },
                { value: "goals", label: "Goals", icon: Target },
                { value: "savings", label: "Savings", icon: PiggyBank },
                { value: "wishlist", label: "Wishlist", icon: Heart },
              ],
              typeCount,
            )}
          />
        </div>
        <div className="filter-select">
          <Select<StatusFilter> compact value={status} onChange={setStatus} ariaLabel="Status" options={withCounts(STATUS_OPTIONS, statusCount)} />
        </div>
        <div className="filter-select">
          <Select<AreaFilter> compact value={area} onChange={setArea} ariaLabel="Area" options={withCounts(AREA_OPTIONS, areaCount)} />
        </div>
        <div className="filter-select">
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
      </section>

      {filtered.length === 0 ? (
        <section className="glass panel-pad">
          <EmptyState
            art="target"
            title={hasFilters ? "No matching plans" : "No plans yet"}
            body={hasFilters ? "Try a different plan type, status or area." : "Start with a goal, savings jar, or wishlist item."}
            action={
              hasFilters ? (
                <button
                  type="button"
                  className="btn btn-tint btn-sm"
                  onClick={() => {
                    setPlanType("all");
                    setStatus("all");
                    setArea("all");
                  }}
                >
                  Reset filters
                </button>
              ) : (
                <button type="button" className="btn btn-tint btn-sm" onClick={() => edit("goal")}>
                  <Plus size={14} /> New goal
                </button>
              )
            }
          />
        </section>
      ) : (
        <div className="grid gap-7">
          {activeItems.length > 0 && (
            <div className="stagger plans-grid grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {activeItems.map((item, i) => renderCard(item, i))}
            </div>
          )}
          {doneItems.length > 0 && (
            <div>
              <h2 className="h-section mb-4">Achieved · {doneItems.length}</h2>
              <div className="stagger plans-grid grid grid-cols-1 gap-4 opacity-90 sm:grid-cols-2 xl:grid-cols-4">
                {doneItems.map((item, i) => renderCard(item, i))}
              </div>
            </div>
          )}
        </div>
      )}

      <HistoryModal goal={s.savings.find((g) => g.id === historyFor?.id) ?? historyFor} open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </div>
  );
}
