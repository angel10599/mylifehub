import { useCallback } from "react";
import { checkExpenseBudget } from "../../data/budgets";
import { EXPENSE_CATS } from "../../data/meta";
import {
  createExpenseForWish,
  getState,
  linkExpenseToWish,
  linkedWishExpense,
  markWishPurchased,
  unmarkWishPurchased,
  wishExpenseDraft,
} from "../../data/store";
import { todayISO } from "../../lib/date";
import { money } from "../../lib/format";
import { useConfirm, useToast } from "../ui/Feedback";
import { useEditor } from "./EditorContext";

/**
 * Marking a wishlist item purchased, from any screen (Wishlist, Tasks, Agenda):
 * - the item is marked bought today, then the user is asked whether to log it as an expense
 *   (prefilled with its name, price, today's date and a matching category);
 * - returning a bought item to the wishlist asks whether to also remove the expense it was
 *   logged as, and removes it only if the user confirms.
 */
export function useWishPurchase() {
  const confirm = useConfirm();
  const toast = useToast();
  const edit = useEditor();

  const returnToWishlist = useCallback(
    async (id: string) => {
      const w = getState().wishlist.find((x) => x.id === id);
      if (!w || !w.purchased) return;
      const expense = linkedWishExpense(w);
      let removeExpense = false;
      if (expense) {
        removeExpense = await confirm({
          title: `Also remove the ${money(expense.amount)} expense?`,
          body: `It was logged when "${w.name}" was marked as bought. Remove it from your spending too, or keep it.`,
          confirmLabel: "Remove expense",
          cancelLabel: "Keep expense",
        });
      }
      unmarkWishPurchased(id, { removeExpense });
      toast({ title: "Returned to wishlist", body: removeExpense ? `${w.name} · expense removed` : w.name, tone: "info" });
    },
    [confirm, toast],
  );

  const markPurchased = useCallback(
    async (id: string) => {
      const before = getState().wishlist.find((x) => x.id === id);
      if (!before || before.purchased) return;
      markWishPurchased(id, todayISO());
      const w = getState().wishlist.find((x) => x.id === id) ?? before;
      const draft = wishExpenseDraft(w);
      const catLabel = EXPENSE_CATS[draft.category]?.label ?? "Other";
      const hasPrice = w.price > 0;
      const undo = { label: "Undo", onClick: () => void returnToWishlist(id) };

      const create = await confirm({
        title: "Create an expense?",
        body: hasPrice
          ? `Log ${money(w.price)} for "${w.name}" under ${catLabel}, dated today, so it counts toward this month's spending.`
          : `"${w.name}" has no price yet. Enter what you paid to log it under ${catLabel}.`,
        confirmLabel: hasPrice ? "Create expense" : "Enter amount",
        cancelLabel: "No, just mark bought",
        tone: "default",
      });

      if (!create) {
        toast({ title: "Marked as purchased", body: w.name, tone: "celebrate", action: undo });
        return;
      }
      // Over the month's budget: nothing is logged; the expense form opens with the price filled in
      // and says why, so the user can lower the amount or change the budget
      if (hasPrice && !checkExpenseBudget(getState(), { id: "", amount: w.price, date: draft.date }).ok) {
        edit("expense", { defaults: draft, onSaved: (x) => linkExpenseToWish(id, x.id) });
        return;
      }
      if (hasPrice) {
        const expense = createExpenseForWish(id);
        toast({
          title: expense ? "Purchased · expense logged" : "Marked as purchased",
          body: expense ? `${w.name} · ${money(expense.amount)}` : w.name,
          tone: "celebrate",
          action: undo,
        });
      } else {
        edit("expense", { defaults: draft, onSaved: (x) => linkExpenseToWish(id, x.id) });
      }
    },
    [confirm, toast, edit, returnToWishlist],
  );

  const togglePurchased = useCallback(
    (id: string) => {
      const w = getState().wishlist.find((x) => x.id === id);
      if (!w) return;
      void (w.purchased ? returnToWishlist(id) : markPurchased(id));
    },
    [markPurchased, returnToWishlist],
  );

  return { markPurchased, returnToWishlist, togglePurchased };
}
