import { RotateCcw, type LucideIcon } from "lucide-react";
import { formatFull } from "../../lib/date";
import { money } from "../../lib/format";
import type { Bill } from "../../data/types";
import type { ConfirmInput } from "./Feedback";

/**
 * The confirmation questions that several pages share, so the same action is always asked about
 * in the same words. Page-specific questions are written next to their button.
 */

type ItemKind = "task" | "event" | "reminder" | "bill" | "expense" | "wish" | "savings" | "goal" | "note";

const DELETE: Record<ItemKind, { title: string; confirmLabel: string }> = {
  task: { title: "Are you sure you want to delete this task?", confirmLabel: "Delete Task" },
  event: { title: "Are you sure you want to delete this event?", confirmLabel: "Delete Event" },
  reminder: { title: "Are you sure you want to delete this reminder?", confirmLabel: "Delete Reminder" },
  bill: { title: "Are you sure you want to delete this record?", confirmLabel: "Delete Bill" },
  expense: { title: "Are you sure you want to delete this record?", confirmLabel: "Delete Expense" },
  wish: { title: "Are you sure you want to remove this item from your wishlist?", confirmLabel: "Remove Item" },
  savings: { title: "Are you sure you want to delete this savings goal?", confirmLabel: "Delete Savings Goal" },
  goal: { title: "Are you sure you want to delete this goal?", confirmLabel: "Delete Goal" },
  note: { title: "Are you sure you want to delete this note?", confirmLabel: "Delete Note" },
};

/** "Are you sure you want to delete this task?" … for a record of any kind. */
export function deleteQuestion(kind: ItemKind, name: string, consequence = "It will be removed for good."): ConfirmInput {
  return { ...DELETE[kind], body: name ? `"${name}". ${consequence}` : consequence };
}

/** Marking a paid bill as unpaid removes the payment recorded for its current due date. */
export function markUnpaidQuestion(bill: Bill | undefined): ConfirmInput {
  const payment = bill?.history.find((h) => h.forDue === bill.dueDate);
  const detail = payment ? `The payment of ${money(payment.amount)} recorded on ${formatFull(payment.paidOn)}` : "The payment recorded for this due date";
  return {
    title: "Are you sure you want to mark this bill as unpaid?",
    body: `${detail} will be removed from "${bill?.name ?? "this bill"}"'s payment history.`,
    confirmLabel: "Mark Unpaid",
    icon: RotateCcw as LucideIcon,
  };
}

/** Putting the Home widgets back in their default order (and showing hidden ones). */
export const RESET_LAYOUT_QUESTION: ConfirmInput = {
  title: "Are you sure you want to reset your Home layout?",
  body: "Widgets go back to their default order and any hidden ones appear again.",
  confirmLabel: "Reset Layout",
  icon: RotateCcw,
};
