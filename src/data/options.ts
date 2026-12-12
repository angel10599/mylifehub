/**
 * Dropdown vocabulary: the one place MyLifeHub's dropdown options and their wording come from.
 *
 * The standard every dropdown follows (the <Select> in components/ui/Overlay.tsx draws them all):
 *
 * Wording
 * - Sentence case everywhere: "Due date", "All categories", never "Due Date".
 * - The catch-all option comes first and names what it covers (ALL_LABEL):
 *   "All categories", "All statuses", "All types", "All areas", "All priorities", "All time".
 * - "Category" is the colored, icon-tagged grouping on a record (tasks, events, reminders,
 *   bills, expenses, wishlist). "Type" is the kind of record (transaction type, plan type).
 *   Goals are grouped by "Area".
 * - Categories, statuses and priorities come from their record in meta.ts (via metaOptions),
 *   so a label, color and icon read the same in forms, filters and cards.
 * - Repeat choices use REPEAT_LABEL and sort choices use SORT_LABEL.
 * - Action menus (the ⋯ buttons) use ACTION_LABEL for actions that exist on more than one page.
 *
 * Behavior
 * - Filter options carry a count (withCounts): how many results that choice gives with the
 *   other filters as they are now, so the number always matches what the list shows.
 * - No two options in one dropdown share a label.
 *
 * Size and layout
 * - Form fields use the default size, the same height as text inputs.
 * - Toolbars and filter rows use `compact`, the same height as search fields there, inside a
 *   `.filter-select` wrapper: full width on phones, one fixed width from 640px up.
 * - Sort dropdowns pass `icon={SORT_ICON}` so they read as sorting, not filtering.
 */
import { ArrowUpDown, type LucideIcon } from "lucide-react";
import type { Option } from "../components/ui/Overlay";
import { fromISO } from "../lib/date";
import { PRIORITY } from "./meta";
import type { Priority } from "./types";

export const SORT_ICON = ArrowUpDown;

export const ALL_LABEL = {
  categories: "All categories",
  statuses: "All statuses",
  types: "All types",
  areas: "All areas",
  priorities: "All priorities",
  time: "All time",
} as const;

type MetaLike = { label: string; color?: string; icon?: LucideIcon };

/** Options from a meta record (label, color, icon), in the record's order unless `keys` is given. */
export function metaOptions<K extends string>(rec: Record<K, MetaLike>, keys: readonly K[] = Object.keys(rec) as K[]): Option<K>[] {
  return keys.map((k) => ({ value: k, label: rec[k].label, color: rec[k].color, icon: rec[k].icon }));
}

/** Puts the catch-all "all" option first. */
export function withAll<K extends string>(label: string, options: Option<K>[]): Option<K | "all">[] {
  return [{ value: "all", label }, ...options];
}

/** Adds a result count to each option. */
export function withCounts<K extends string>(options: Option<K>[], count: (value: K) => number): Option<K>[] {
  return options.map((o) => ({ ...o, count: count(o.value) }));
}

/** Most important first, everywhere a priority is chosen from a list. */
export const PRIORITY_ORDER: readonly Priority[] = ["high", "medium", "low"];
export const PRIORITY_OPTIONS: Option<Priority>[] = metaOptions(PRIORITY, PRIORITY_ORDER);

export const REPEAT_LABEL = {
  none: "Doesn't repeat",
  once: "Doesn't repeat",
  daily: "Every day",
  weekly: "Every week",
  weekdays: "Weekdays (Monday–Friday)",
  custom: "Custom repeat",
  monthly: "Every month",
  quarterly: "Every 3 months",
  yearly: "Every year",
} as const;

export function repeatOptions<K extends keyof typeof REPEAT_LABEL>(values: readonly K[]): Option<K>[] {
  return values.map((v) => ({ value: v, label: REPEAT_LABEL[v] }));
}

export const SORT_LABEL = {
  due: "Due date",
  date: "Date",
  target: "Target date",
  planned: "Planned date",
  progress: "Progress",
  priority: "Priority",
  newest: "Newest first",
  alpha: "Alphabetical",
  priceAsc: "Price: low to high",
  priceDesc: "Price: high to low",
} as const;

/** Status wording for lists of things you finish (tasks, reminders). */
export const LIST_STATUS_LABEL = {
  today: "Today",
  upcoming: "Upcoming",
  active: "Active",
  completed: "Completed",
} as const;

/** Wording for actions that appear in more than one ⋯ menu. */
export const ACTION_LABEL = {
  edit: "Edit",
  delete: "Delete",
  history: "View history",
  markDone: "Mark as done",
  markNotDone: "Mark as not done",
  markPaid: "Mark as paid",
  markUnpaid: "Mark as unpaid",
  markPurchased: "Mark as purchased",
  markNotPurchased: "Move back to wishlist",
} as const;

/** ⋯ menu wording for finishing an item, or undoing that, by the kind of item. */
export function completionLabel(kind: string, completed: boolean): string {
  if (kind === "bill") return completed ? ACTION_LABEL.markUnpaid : ACTION_LABEL.markPaid;
  if (kind === "wish") return completed ? ACTION_LABEL.markNotPurchased : ACTION_LABEL.markPurchased;
  return completed ? ACTION_LABEL.markNotDone : ACTION_LABEL.markDone;
}

/** "Nov 2026": how a month reads in every month dropdown. */
export function monthLabel(month: string) {
  return fromISO(month + "-01").toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

export function monthOptions(months: readonly string[]): Option<string>[] {
  return months.map((m) => ({ value: m, label: monthLabel(m) }));
}

/** Relative ranges offered before individual months in a date-range filter. */
export const DATE_RANGE_OPTIONS: Option<string>[] = [
  { value: "all", label: ALL_LABEL.time },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
];
