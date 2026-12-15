import type { ReactNode } from "react";
import { cx } from "../lib/format";

/**
 * Pieces every Money tab shares, so the three look and read the same: the numbers strip at the top
 * (each cell a label, the number, and a helper line) and the card heading.
 */

/** One cell of a numbers strip: a label, the value, and a helper line (or link) under it. */
export function Cell({ label, value, hint, valueClass }: { label: string; value: ReactNode; hint: ReactNode; valueClass?: string }) {
  return (
    <div className="money-cell">
      <p className="money-cell-label">{label}</p>
      <p className={cx("money-cell-value num", valueClass)}>{value}</p>
      <div className="money-cell-hint">{hint}</div>
    </div>
  );
}

/** The boxed row of key numbers. Four cells become two rows of two on a tablet; all stack on a phone. */
export function Strip({ cells, label, className, children }: { cells: number; label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cx("money-strip glass-soft", `cols-${cells}`, className)} role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** A card's heading row: the title and a one-line description, with an action or switch on the right. */
export function CardHead({ id, title, desc, aside }: { id: string; title: ReactNode; desc: ReactNode; aside?: ReactNode }) {
  return (
    <div className="money-card-head">
      <div className="min-w-0">
        <h2 id={id} className="money-card-title">
          {title}
        </h2>
        <p className="text-soft text-small">{desc}</p>
      </div>
      {aside}
    </div>
  );
}
