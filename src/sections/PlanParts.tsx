import { ArrowLeft, Heart, PiggyBank, Target, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { IconBadge, SeeAll } from "../components/ui/Misc";
import { cx } from "../lib/format";

/**
 * Shared pieces of the Plans page. Every plan card (goal, savings jar, wish) has the same shell —
 * a picture tile on the left and up to four rows on the right — built from the app's usual parts:
 * .glass cards, .h-section / .h-card headings, .tag chips and the standard buttons.
 */
export type PlanKind = "goal" | "jar" | "wish";

/** `type`: the section's own list, /plans?type=… ("See all"). `empty`: shown when there's nothing in it yet; it points at the header's add button. */
export const PLAN_KIND: Record<PlanKind, { title: string; add: string; type: string; icon: LucideIcon; none: string; empty: string }> = {
  goal: { title: "Goals", add: "New goal", type: "goals", icon: Target, none: "No goals match these filters.", empty: "No goals yet. Use New goal at the top to add one." },
  jar: { title: "Savings jars", add: "New jar", type: "savings", icon: PiggyBank, none: "No savings jars match these filters.", empty: "No savings jars yet. Use New jar at the top to start one." },
  wish: { title: "Wishlist", add: "Add wish", type: "wishlist", icon: Heart, none: "No wishes match these filters.", empty: "Your wishlist is empty. Use Add wish at the top to save something." },
};

/**
 * A section: icon, title and a short summary, then its cards. On the overview it ends with "See all", which opens
 * this section's full list; when the section is shown alone (`back`), that place holds the way back to all plans.
 */
export function PlanSection({ kind, summary, back, children }: { kind: PlanKind; summary: string; back?: boolean; children: ReactNode }) {
  const m = PLAN_KIND[kind];
  const headingId = `plan-section-${kind}`;
  return (
    <section className="plan-section" data-type={kind} aria-labelledby={headingId}>
      <div className="mb-3 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <IconBadge icon={m.icon} color="var(--c-primary)" size={32} />
        <h2 id={headingId} className="h-section">
          {m.title}
        </h2>
        <span className="plan-summary text-soft num text-sm font-medium">{summary}</span>
        {back ? (
          <Link to="/plans" className="btn btn-ghost btn-sm text-soft ml-auto">
            <ArrowLeft size={14} aria-hidden="true" /> All plans
          </Link>
        ) : (
          <SeeAll to={`/plans?type=${m.type}`} ariaLabel={`See all ${m.title.toLowerCase()}`} className="ml-auto" />
        )}
      </div>
      {children}
    </section>
  );
}

/**
 * One plan card: a square picture tile, then title (with its right-hand item), subtitle, an optional extra row, and meta + actions.
 * `linked`: the title is a link whose click area is stretched over the whole card (CSS), so clicking the card opens it;
 * the right-hand item and the actions sit above that area and keep their own behavior.
 */
export function PlanCard({
  tile,
  tileColor,
  title,
  right,
  sub,
  row3,
  meta,
  actions,
  id,
  className,
  style,
  done,
  linked,
}: {
  tile: ReactNode;
  /** tints the tile (a category, jar or priority color); photos cover it */
  tileColor?: string;
  title: ReactNode;
  right?: ReactNode;
  sub?: ReactNode;
  row3?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  id?: string;
  className?: string;
  style?: CSSProperties;
  done?: boolean;
  linked?: boolean;
}) {
  return (
    <article id={id} className={cx("glass plan-card", done && "is-done", linked && "is-linked", className)} style={style}>
      <div className="plan-tile" style={tileColor ? ({ ["--tile" as string]: tileColor } as CSSProperties) : undefined}>
        {tile}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 items-start gap-2">
          <h3 className="h-card min-w-0 flex-1 break-words leading-snug">{title}</h3>
          {right && <div className="plan-over flex flex-none items-start gap-2">{right}</div>}
        </div>
        {sub && <p className="plan-sub text-soft text-[0.84rem]">{sub}</p>}
        {row3}
        {(meta || actions) && (
          <div className="mt-auto flex flex-wrap items-center gap-x-2.5 gap-y-2 pt-1.5">
            {meta && <span className="text-soft min-w-0 text-[0.78rem]">{meta}</span>}
            {actions && <div className="plan-over ml-auto flex flex-wrap items-center justify-end gap-1.5">{actions}</div>}
          </div>
        )}
      </div>
    </article>
  );
}
