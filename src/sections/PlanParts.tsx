import { Heart, PiggyBank, Plus, Target, type LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAnimatedValue } from "../components/ui/Progress";
import { clamp, cx } from "../lib/format";

/**
 * Shared pieces of the Plans page: every plan card (goal, savings jar, wish) uses the same
 * shell, tile and rows, and each type is told apart by its icon, label and accent.
 * The accents (--accent, --tint, --on-tint, --track, --dash) are set per type in index.css.
 */
export type PlanKind = "goal" | "jar" | "wish";

export const PLAN_KIND: Record<PlanKind, { title: string; add: string; icon: LucideIcon; param: "goals" | "savings" | "wishlist"; none: string }> = {
  goal: { title: "Goals", add: "New goal", icon: Target, param: "goals", none: "No goals match these filters" },
  jar: { title: "Savings jars", add: "New jar", icon: PiggyBank, param: "savings", none: "No savings jars match these filters" },
  wish: { title: "Wishlist", add: "Add wish", icon: Heart, param: "wishlist", none: "No wishes match these filters" },
};

/** Line icons on the Plans page: 18px, 1.8 stroke. */
export const ICON = { size: 18, strokeWidth: 1.8 } as const;

export function PlanSection({ kind, summary, seeAll, children }: { kind: PlanKind; summary: string; seeAll: { to: string; label: string }; children: ReactNode }) {
  const m = PLAN_KIND[kind];
  const headingId = `plan-section-${kind}`;
  return (
    <section className="plan-section" data-type={kind} aria-labelledby={headingId}>
      <div className="plan-section-head">
        <span className="plan-section-icon" aria-hidden="true">
          <m.icon {...ICON} />
        </span>
        <h2 id={headingId}>{m.title}</h2>
        <span className="plan-chip plan-chip-type">{summary}</span>
        <Link to={seeAll.to} className="plan-see-all">
          {seeAll.label}
        </Link>
      </div>
      {children}
    </section>
  );
}

/** The dashed card that ends every section's grid. */
export function AddCard({ kind, onClick }: { kind: PlanKind; onClick: () => void }) {
  return (
    <button type="button" className="plan-add-card" onClick={onClick}>
      <Plus {...ICON} aria-hidden="true" /> {PLAN_KIND[kind].add}
    </button>
  );
}

/** One plan card: a 112×112 tile on the left and four rows on the right. */
export function PlanCard({
  tile,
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
}: {
  tile: ReactNode;
  title: ReactNode;
  right?: ReactNode;
  sub?: ReactNode;
  row3?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  id?: string;
  className?: string;
  style?: React.CSSProperties;
  done?: boolean;
}) {
  return (
    <article id={id} className={cx("glass plan-card", done && "is-done", className)} style={style}>
      <div className="plan-tile">{tile}</div>
      <div className="plan-body">
        <div className="plan-row-1">
          <h3>{title}</h3>
          {right}
        </div>
        {sub && <p className="plan-sub">{sub}</p>}
        {row3}
        <div className="plan-row-4">
          {meta && <span className="plan-meta">{meta}</span>}
          {actions && <div className="plan-actions">{actions}</div>}
        </div>
      </div>
    </article>
  );
}

export function PlanBar({ value, label }: { value: number; label: string }) {
  const v = useAnimatedValue(clamp(value, 0, 100));
  return (
    <div className="plan-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamp(value, 0, 100))} aria-label={label}>
      <div className="plan-bar-fill" style={{ width: `${v}%` }} />
    </div>
  );
}

/** A goal's progress ring: radius 34 in a 96 box, starting at the top, percent in the middle. */
export function GoalRing({ value }: { value: number }) {
  const pct = Math.round(clamp(value, 0, 100));
  const v = useAnimatedValue(pct);
  const c = 2 * Math.PI * 34;
  return (
    <svg width="80" height="80" viewBox="0 0 96 96" aria-hidden="true" className="plan-ring">
      <circle cx="48" cy="48" r="34" fill="none" stroke="var(--track)" strokeWidth="9" />
      <circle
        cx="48"
        cy="48"
        r="34"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={`${(c * v) / 100} ${c}`}
        transform="rotate(-90 48 48)"
        style={{ transition: "stroke-dasharray 1s var(--ease-out)", opacity: v > 0 ? 1 : 0 }}
      />
      <text x="48" y="54" textAnchor="middle" fontSize="18" fontWeight="800" fill="currentColor">
        {pct}%
      </text>
    </svg>
  );
}

/** A small, smiling jar in the savings accent that fills up as the jar does. */
export function CuteJar({ value }: { value: number }) {
  const v = useAnimatedValue(clamp(value, 0, 100));
  const clip = `plan-jar-${useId().replace(/:/g, "")}`;
  // Body runs from y=20 to y=76; the liquid rises from the bottom.
  const top = 22;
  const bottom = 76;
  const level = bottom - ((bottom - top) * v) / 100;
  return (
    <svg width="66" height="80" viewBox="0 0 66 80" aria-hidden="true" className="plan-jar">
      <defs>
        <clipPath id={clip}>
          <rect x="7" y="20" width="52" height="57" rx="17" />
        </clipPath>
      </defs>
      {/* body */}
      <rect x="7" y="20" width="52" height="57" rx="17" fill="var(--c-glass)" stroke="var(--accent)" strokeWidth="2.5" />
      <g clipPath={`url(#${clip})`}>
        <rect x="0" y={level} width="66" height="80" fill="var(--accent)" opacity="0.38" style={{ transition: "y 1s var(--ease-out)" }} />
      </g>
      {/* lid */}
      <rect x="13" y="6" width="40" height="13" rx="5" fill="var(--accent)" />
      <rect x="17" y="8.5" width="14" height="3" rx="1.5" fill="var(--c-glass)" opacity="0.55" />
      {/* face */}
      <circle cx="25" cy="46" r="2.8" fill="var(--on-tint)" />
      <circle cx="41" cy="46" r="2.8" fill="var(--on-tint)" />
      <path d="M28 53 q5 5 10 0" fill="none" stroke="var(--on-tint)" strokeWidth="2.2" strokeLinecap="round" />
      <ellipse cx="20" cy="53" rx="3.4" ry="2" fill="var(--accent)" opacity="0.45" />
      <ellipse cx="46" cy="53" rx="3.4" ry="2" fill="var(--accent)" opacity="0.45" />
      {/* shine */}
      <path d="M15 34 q0-6 5-9" fill="none" stroke="var(--c-glass)" strokeWidth="3" strokeLinecap="round" opacity="0.9" />
    </svg>
  );
}
