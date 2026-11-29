import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import type { Bill, CalendarEvent, Expense, Goal, Note, Reminder, SavingsGoal, Task, WishItem } from "../../data/types";
import {
  BillEditor,
  ContributionEditor,
  EventEditor,
  ExpenseEditor,
  GoalEditor,
  NoteEditor,
  ReminderEditor,
  SavingsEditor,
  TaskEditor,
  WishEditor,
} from "./Editors";

type KindMap = {
  task: Task;
  event: CalendarEvent;
  reminder: Reminder;
  bill: Bill;
  expense: Expense;
  savings: SavingsGoal;
  contribution: { goalId: string; mode?: "add" | "take" };
  wish: WishItem;
  goal: Goal;
  note: Note;
};
export type EditorKind = keyof KindMap;

interface OpenOpts<K extends EditorKind> {
  item?: KindMap[K];
  defaults?: Partial<KindMap[K]>;
  onSaved?: (item: KindMap[K]) => void;
}

type OpenFn = <K extends EditorKind>(kind: K, opts?: OpenOpts<K>) => void;

const Ctx = createContext<OpenFn>(() => {});
export const useEditor = () => useContext(Ctx);

const COMPONENTS: { [K in EditorKind]: React.ComponentType<any> } = {
  task: TaskEditor,
  event: EventEditor,
  reminder: ReminderEditor,
  bill: BillEditor,
  expense: ExpenseEditor,
  savings: SavingsEditor,
  contribution: ContributionEditor,
  wish: WishEditor,
  goal: GoalEditor,
  note: NoteEditor,
};

/** One place that owns every create/edit modal, so any screen can open them. */
export function EditorProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ kind: EditorKind; opts: OpenOpts<EditorKind>; key: number; open: boolean } | null>(null);
  const counter = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const open = useCallback<OpenFn>((kind, opts) => {
    window.clearTimeout(timer.current);
    counter.current += 1;
    setState({ kind, opts: (opts ?? {}) as OpenOpts<EditorKind>, key: counter.current, open: true });
  }, []);

  const close = useCallback(() => {
    setState((s) => (s ? { ...s, open: false } : s));
    timer.current = window.setTimeout(() => setState((s) => (s && !s.open ? null : s)), 260);
  }, []);

  const C = state ? COMPONENTS[state.kind] : null;
  return (
    <Ctx.Provider value={open}>
      {children}
      {state && C && <C key={state.key} open={state.open} onClose={close} item={state.opts.item} defaults={state.opts.defaults} onSaved={state.opts.onSaved} />}
    </Ctx.Provider>
  );
}
