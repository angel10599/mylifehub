import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CircleCheck,
  HandCoins,
  Heart,
  ListTodo,
  NotebookPen,
  PiggyBank,
  Plus,
  ReceiptText,
  Target,
  Wallet,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  achievedAfterEdit,
  achievedAfterEntry,
  addContribution,
  getFileSizeForImage,
  patch,
  remove,
  saveItemImage,
  getState,
  savedAmount,
  setMonthBudget,
  upsert,
  useAppState,
} from "../../data/store";
import { checkExpenseBudget, type ExpenseBudgetCheck } from "../../data/budgets";
import {
  defaultReminderConfig,
  resolveBillReminder,
  resolveEventReminder,
  resolveTaskReminder,
} from "../../data/alarms";
import {
  BILL_CATS,
  EVENT_CATS,
  EXPENSE_CATS,
  GOAL_CATS,
  GOAL_STATUS,
  MOOD_PAPER,
  MOODS,
  NOTE_COLORS,
  PRIORITY,
  SAVINGS_COLORS,
  SAVINGS_ICONS,
  TASK_CATS,
  WISH_CATS,
} from "../../data/meta";
import { PRIORITY_OPTIONS, metaOptions, repeatOptions } from "../../data/options";
import type {
  Bill,
  CalendarEvent,
  Expense,
  Goal,
  Milestone,
  Mood,
  Note,
  Priority,
  SavingsGoal,
  Task,
  WishItem,
} from "../../data/types";
import { isValidISO, monthLabel, todayISO } from "../../lib/date";
import { cx, money, uid } from "../../lib/format";
import {
  MAX_HISTORY,
  MAX_LONG_TEXT,
  MAX_MILESTONES,
  MAX_NOTE_BODY,
  MAX_NOTE_TAGS,
  MAX_SHORT_TEXT,
  isWebLink,
  linkTooLong,
  linkTooLongMessage,
  normalizeLinkScheme,
  recordTooLarge,
  recordTooLargeMessage,
  tooLong,
  tooLongMessage,
  tooMuchMoney,
  tooMuchMoneyMessage,
  withPictureAsFile,
} from "../../data/limits";
import { MoodFace } from "../illustrations/Shapes";
import { firstOccurrenceFrom, normalizeRepeatRule } from "../../data/taskLifecycle";
import { Field, MoneyInput, OffsetPicker, Range, Segmented, SwatchPicker, SwitchRow, TagInput, TimeInput, parseMoney } from "../ui/Controls";
import { useToast } from "../ui/Feedback";
import { ImagePicker } from "../ui/Misc";
import { Select } from "../ui/Overlay";
import { FormModal } from "./FormModal";
import { ReminderConfigSection } from "./ReminderConfigSection";
import { TaskRepeatField, repeatErrors } from "./RepeatFields";

export interface EditorProps<T> {
  open: boolean;
  onClose: () => void;
  item?: T;
  defaults?: Partial<T>;
  onSaved?: (item: T) => void;
}

const PRIORITY_OPTS = (["low", "medium", "high"] as Priority[]).map((p) => ({ value: p, label: PRIORITY[p].label }));

function useErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const check = (rules: [string, boolean, string][]) => {
    const e: Record<string, string> = {};
    rules.forEach(([k, bad, msg]) => {
      if (bad && !e[k]) e[k] = msg;
    });
    setErrors(e);
    if (Object.keys(e).length) {
      window.setTimeout(() => document.querySelector<HTMLElement>('.modal [aria-invalid="true"]')?.focus(), 30);
    }
    return Object.keys(e).length === 0;
  };
  return { errors, check };
}

/*
 * Checks that a field fits what the cloud accepts (see data/limits.ts). Without them a too-long
 * text or too-large amount would be saved here but refused by the cloud.
 */
type Rule = [string, boolean, string];
const fits = (key: string, label: string, text: string | undefined, max: number): Rule => [key, tooLong(text, max), tooLongMessage(label, text ?? "", max)];
const fitsMoney = (key: string, label: string, amount: number | null): Rule => [key, tooMuchMoney(amount), tooMuchMoneyMessage(label)];

/* ------------------------------------------------------------------ */

export function TaskEditor({ open, onClose, item, defaults, onSaved }: EditorProps<Task>) {
  const s = useAppState();
  const toast = useToast();
  const [f, setF] = useState<Task>(() => ({
    id: uid("t_"),
    title: "",
    description: "",
    priority: "medium",
    dueDate: todayISO(),
    dueTime: "",
    category: "personal",
    recurring: "none",
    completed: false,
    createdAt: new Date().toISOString(),
    ...defaults,
    ...item,
  }));
  const [reminderCfg, setReminderCfg] = useState(() => resolveTaskReminder({ ...f }, s.settings.alarms));
  const [reminderTouched, setReminderTouched] = useState(() => !!item?.reminder || !!defaults?.reminder);
  const { errors, check } = useErrors();
  const set = <K extends keyof Task>(k: K, v: Task[K]) => setF((x) => ({ ...x, [k]: v }));

  const onTimeChange = (t: string) => {
    set("dueTime", t || undefined);
    // Auto-enable scheduled-time main alarm by default when a task receives a clock time
    if (t && !reminderTouched) {
      setReminderCfg(
        defaultReminderConfig(s.settings.alarms, {
          enabled: true,
          minutesBefore: [],
        }),
      );
    }
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? "Edit task" : "New task"}
      icon={ListTodo}
      accent={TASK_CATS[f.category].color}
      submitLabel={item ? "Save changes" : "Add task"}
      onSubmit={() => {
        const repeatProblem = repeatErrors(f.recurring, f.repeatRule, f.dueDate).repeat;
        if (
          !check([
            ["title", !f.title.trim(), "Give the task a name."],
            fits("title", "The name", f.title.trim(), MAX_SHORT_TEXT),
            fits("description", "The details", f.description, MAX_LONG_TEXT),
            ["dueDate", f.recurring !== "none" && !f.dueDate, "Repeating tasks need a due date."],
            ["repeat", !!repeatProblem, repeatProblem ?? ""],
          ])
        )
          return;
        const repeatRule = f.recurring === "custom" ? normalizeRepeatRule(f.repeatRule) : undefined;
        const saved: Task = {
          ...f,
          title: f.title.trim(),
          // Weekdays and weekly custom repeats start on their first matching day.
          dueDate: f.dueDate && f.recurring !== "none" ? firstOccurrenceFrom(f.dueDate, f.recurring, repeatRule) : f.dueDate,
          dueTime: f.dueTime || undefined,
          repeatRule,
          reminder: reminderTouched || f.dueTime ? reminderCfg : undefined,
        };
        if (!repeatRule) delete saved.repeatRule;
        upsert("tasks", saved);
        toast({ title: item ? "Task updated" : "Task added", body: saved.title });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("tasks", item.id), toast({ title: "Task deleted", tone: "info" }), onClose()) : undefined}
      deleteConfirm={{ title: "Are you sure you want to delete this task?", confirmLabel: "Delete Task", body: `"${item?.title}" will be removed for good.` }}
    >
      <Field label="Task" error={errors.title} htmlFor="t-title">
        <input id="t-title" className="input" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="What needs doing?" aria-invalid={!!errors.title || undefined} />
      </Field>
      <Field label="Details" htmlFor="t-desc" hint="Optional" error={errors.description}>
        <textarea id="t-desc" className="input" value={f.description ?? ""} onChange={(e) => set("description", e.target.value)} placeholder="Notes, links, steps…" aria-invalid={!!errors.description || undefined} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Due date" error={errors.dueDate} htmlFor="t-due">
          <input id="t-due" type="date" className="input" value={f.dueDate ?? ""} onChange={(e) => set("dueDate", e.target.value || undefined)} aria-invalid={!!errors.dueDate || undefined} />
        </Field>
        <Field label="Time" hint="Optional · rings an alarm at this time" htmlFor="t-time">
          <TimeInput id="t-time" label="Time" value={f.dueTime} onChange={onTimeChange} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <Select value={f.category} onChange={(v) => set("category", v)} options={metaOptions(TASK_CATS)} ariaLabel="Category" />
        </Field>
        <Field label="Priority">
          <Segmented value={f.priority} onChange={(v) => set("priority", v)} options={PRIORITY_OPTS} className="w-full [&>button]:flex-1" ariaLabel="Priority" />
        </Field>
      </div>
      <TaskRepeatField
        value={f.recurring}
        rule={f.repeatRule}
        dueDate={f.dueDate}
        keep={item?.recurring}
        error={errors.repeat}
        onChange={(recurring, repeatRule) => setF((x) => ({ ...x, recurring, repeatRule }))}
      />
      <ReminderConfigSection
        kind="task"
        value={reminderCfg}
        onChange={(next) => {
          setReminderTouched(true);
          setReminderCfg(next);
        }}
        hasClockTime={!!f.dueTime}
        isRecurring={f.recurring !== "none"}
      />
    </FormModal>
  );
}

/* ------------------------------------------------------------------ */

export function EventEditor({ open, onClose, item, defaults, onSaved }: EditorProps<CalendarEvent>) {
  const s = useAppState();
  const toast = useToast();
  const [f, setF] = useState<CalendarEvent>(() => ({
    id: uid("e_"),
    title: "",
    date: todayISO(),
    allDay: false,
    startTime: "09:00",
    endTime: "10:00",
    category: "personal",
    location: "",
    notes: "",
    ...defaults,
    ...item,
  }));
  const [reminderCfg, setReminderCfg] = useState(() => resolveEventReminder({ ...f }, s.settings.alarms));
  const { errors, check } = useErrors();
  const set = <K extends keyof CalendarEvent>(k: K, v: CalendarEvent[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? "Edit event" : "New event"}
      icon={CalendarDays}
      accent={EVENT_CATS[f.category].color}
      submitLabel={item ? "Save changes" : "Add event"}
      onSubmit={() => {
        if (
          !check([
            ["title", !f.title.trim(), "Give the event a name."],
            fits("title", "The name", f.title.trim(), MAX_SHORT_TEXT),
            ["date", !isValidISO(f.date), "Pick a date."],
            fits("location", "The place", f.location, MAX_SHORT_TEXT),
            fits("notes", "The notes", f.notes, MAX_LONG_TEXT),
            ["endTime", !f.allDay && !!f.startTime && !!f.endTime && f.endTime <= f.startTime, "End time must be after the start time."],
          ])
        )
          return;
        const saved: CalendarEvent = { ...f, title: f.title.trim(), reminder: reminderCfg };
        upsert("events", saved);
        toast({ title: item ? "Event updated" : "Event added", body: saved.title });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("events", item.id), toast({ title: "Event deleted", tone: "info" }), onClose()) : undefined}
      deleteConfirm={{ title: "Are you sure you want to delete this event?", confirmLabel: "Delete Event", body: `"${item?.title}" will be removed from your calendar.` }}
    >
      <Field label="Event" error={errors.title} htmlFor="e-title">
        <input id="e-title" className="input" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Dinner, class, check-up…" aria-invalid={!!errors.title || undefined} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" error={errors.date} htmlFor="e-date">
          <input id="e-date" type="date" className="input" value={f.date} onChange={(e) => set("date", e.target.value)} aria-invalid={!!errors.date || undefined} />
        </Field>
        <Field label="Category">
          <Select value={f.category} onChange={(v) => set("category", v)} options={metaOptions(EVENT_CATS)} ariaLabel="Category" />
        </Field>
      </div>
      <SwitchRow checked={f.allDay} onChange={(v) => set("allDay", v)} label="All day" />
      {!f.allDay && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts" htmlFor="e-start">
            <TimeInput id="e-start" label="Starts" value={f.startTime} onChange={(v) => set("startTime", v)} clearable={false} />
          </Field>
          <Field label="Ends" error={errors.endTime} htmlFor="e-end">
            <TimeInput id="e-end" label="Ends" value={f.endTime} onChange={(v) => set("endTime", v)} invalid={!!errors.endTime} />
          </Field>
        </div>
      )}
      <Field label="Place" hint="Optional" htmlFor="e-loc" error={errors.location}>
        <input id="e-loc" className="input" value={f.location ?? ""} onChange={(e) => set("location", e.target.value)} placeholder="Where is it?" aria-invalid={!!errors.location || undefined} />
      </Field>
      <Field label="Notes" hint="Optional" htmlFor="e-notes" error={errors.notes}>
        <textarea id="e-notes" className="input" value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} aria-invalid={!!errors.notes || undefined} />
      </Field>
      <ReminderConfigSection kind="event" value={reminderCfg} onChange={setReminderCfg} hasClockTime={!f.allDay && !!f.startTime} />
    </FormModal>
  );
}

/* ------------------------------------------------------------------ */

export function BillEditor({ open, onClose, item, defaults, onSaved }: EditorProps<Bill>) {
  const s = useAppState();
  const toast = useToast();
  const [f, setF] = useState<Bill>(() => ({
    id: uid("b_"),
    name: "",
    amount: 0,
    dueDate: todayISO(),
    dueTime: "",
    category: "other",
    frequency: "monthly",
    offsets: [5, 2, 0],
    notes: "",
    history: [],
    ...defaults,
    ...item,
  }));
  const [amount, setAmount] = useState(item?.amount ? String(item.amount) : defaults?.amount ? String(defaults.amount) : "");
  const [reminderCfg, setReminderCfg] = useState(() => resolveBillReminder({ ...f }, s.settings.alarms));
  const { errors, check } = useErrors();
  const set = <K extends keyof Bill>(k: K, v: Bill[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? "Edit bill" : "New bill"}
      icon={ReceiptText}
      accent={BILL_CATS[f.category].color}
      submitLabel={item ? "Save changes" : "Add bill"}
      onSubmit={() => {
        const a = parseMoney(amount);
        if (
          !check([
            ["name", !f.name.trim(), "Name the bill."],
            fits("name", "The name", f.name.trim(), MAX_SHORT_TEXT),
            ["amount", a === null || a <= 0, "Enter an amount above zero."],
            fitsMoney("amount", "The amount", a),
            ["dueDate", !isValidISO(f.dueDate), "Pick a due date."],
            fits("notes", "The notes", f.notes, MAX_LONG_TEXT),
          ])
        )
          return;
        const saved: Bill = { ...f, name: f.name.trim(), amount: a!, dueTime: f.dueTime || undefined, reminder: reminderCfg };
        upsert("bills", saved);
        toast({ title: item ? "Bill updated" : "Bill added", body: `${saved.name} · ${money(saved.amount)}` });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("bills", item.id), toast({ title: "Bill deleted", tone: "info" }), onClose()) : undefined}
      deleteConfirm={{ title: "Are you sure you want to delete this record?", confirmLabel: "Delete Bill", body: `"${item?.name}" and its payment history will be removed.` }}
    >
      <Field label="Bill" error={errors.name} htmlFor="b-name">
        <input id="b-name" className="input" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Electricity, rent, streaming…" aria-invalid={!!errors.name || undefined} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount" error={errors.amount} htmlFor="b-amt">
          <MoneyInput id="b-amt" value={amount} onChange={setAmount} invalid={!!errors.amount} />
        </Field>
        <Field label="Due date" error={errors.dueDate} htmlFor="b-due">
          <input id="b-due" type="date" className="input" value={f.dueDate} onChange={(e) => set("dueDate", e.target.value)} aria-invalid={!!errors.dueDate || undefined} />
        </Field>
        <Field label="Time" hint="Optional alarm" htmlFor="b-time">
          <TimeInput id="b-time" label="Time" value={f.dueTime} onChange={(v) => set("dueTime", v || undefined)} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <Select value={f.category} onChange={(v) => set("category", v)} options={metaOptions(BILL_CATS)} ariaLabel="Category" />
        </Field>
        <Field label="Repeats">
          <Select
            value={f.frequency}
            onChange={(v) => set("frequency", v)}
            ariaLabel="Repeats"
            options={repeatOptions(["once", "weekly", "monthly", "quarterly", "yearly"])}
          />
        </Field>
      </div>
      <Field label="Remind me" hint="Bills also show as due soon a few days ahead (set in Settings).">
        <OffsetPicker offsets={f.offsets} onChange={(v) => set("offsets", v)} />
      </Field>
      <ReminderConfigSection kind="bill" value={reminderCfg} onChange={setReminderCfg} hasClockTime={!!f.dueTime} isRecurring={f.frequency !== "once"} />
      <Field label="Notes" hint="Optional" htmlFor="b-notes" error={errors.notes}>
        <textarea id="b-notes" className="input" value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} placeholder="Account number, where to pay…" aria-invalid={!!errors.notes || undefined} />
      </Field>
    </FormModal>
  );
}

/* ------------------------------------------------------------------ */

/** Declined because it would take its month over budget (see checkExpenseBudget). */
type OverBudget = Extract<ExpenseBudgetCheck, { ok: false }>;

/**
 * Shown in the expense form when saving would go over the month's budget. Nothing is saved; the
 * user lowers the amount, or changes that month's budget here on purpose (never automatically).
 */
function OverBudgetNotice({ over, amount, onBudgetSaved }: { over: OverBudget; amount: number; onBudgetSaved: (v: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(over.budget));
  const [error, setError] = useState("");
  const name = monthLabel(`${over.month}-01`);
  const needed = over.spent + amount;
  const save = () => {
    const v = parseMoney(value);
    if (v === null || v <= 0) return setError("Enter a budget above zero.");
    if (tooMuchMoney(v)) return setError(tooMuchMoneyMessage("The budget"));
    setMonthBudget(over.month, v);
    onBudgetSaved(v);
  };
  return (
    <div className="budget-alert" role="alert">
      <p className="font-medium">This expense exceeds your remaining budget. Please adjust your expense amount or update your monthly budget.</p>
      <p className="text-small">
        {over.spent > over.budget
          ? `${name} has already used ${money(over.spent)} of its ${money(over.budget)} budget.`
          : `${money(over.left)} is left of your ${money(over.budget)} budget for ${name}.`}
      </p>
      {editing ? (
        <div className="grid gap-1.5">
          <label className="field-label !mb-0" htmlFor="x-budget">
            Budget for {name}
          </label>
          {/* Enter saves the budget here, not the expense form around it */}
          <div className="flex gap-2" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())}>
            <div className="min-w-0 flex-1">
              <MoneyInput
                id="x-budget"
                value={value}
                onChange={(v) => (setValue(v), setError(""))}
                invalid={!!error}
              />
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={save}>
              Save budget
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
          {error ? <p className="field-error !mt-0">{error}</p> : <p className="field-hint !mt-0">This expense needs a budget of at least {money(needed)}. Only {name} changes.</p>}
        </div>
      ) : (
        <div>
          <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
            Update the {name} budget
          </button>
        </div>
      )}
    </div>
  );
}

export function ExpenseEditor({ open, onClose, item, defaults, onSaved }: EditorProps<Expense>) {
  const toast = useToast();
  const [f, setF] = useState<Expense>(() => ({ id: uid("x_"), title: "", amount: 0, category: "food", date: todayISO(), note: "", ...defaults, ...item }));
  const [amount, setAmount] = useState(item?.amount ? String(item.amount) : defaults?.amount ? String(defaults.amount) : "");
  // Set when saving would go over the month's budget; cleared as soon as the amount or date changes
  const [over, setOver] = useState<OverBudget | null>(() => {
    if (item || !defaults?.amount || !(defaults.amount > 0)) return null;
    const c = checkExpenseBudget(getState(), { id: "", amount: defaults.amount, date: defaults.date ?? todayISO() });
    return c.ok ? null : c;
  });
  const { errors, check } = useErrors();
  const set = <K extends keyof Expense>(k: K, v: Expense[K]) => setF((x) => ({ ...x, [k]: v }));
  const changeAmount = (v: string) => (setAmount(v), setOver(null));
  const cats = Object.entries(EXPENSE_CATS).filter(([k]) => k !== "bills") as [Expense["category"], (typeof EXPENSE_CATS)["food"]][];
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? "Edit expense" : "Log an expense"}
      icon={Wallet}
      accent={EXPENSE_CATS[f.category].color}
      submitLabel={item ? "Save changes" : "Log expense"}
      onSubmit={() => {
        const a = parseMoney(amount);
        if (
          !check([
            ["title", !f.title.trim(), "What was it for?"],
            fits("title", "The name", f.title.trim(), MAX_SHORT_TEXT),
            ["amount", a === null || a <= 0, "Enter an amount above zero."],
            fitsMoney("amount", "The amount", a),
            ["date", !isValidISO(f.date), "Pick a date."],
            fits("note", "The note", f.note, MAX_LONG_TEXT),
          ])
        )
          return;
        const saved = { ...f, title: f.title.trim(), amount: a! };
        // The month's budget is a limit: an expense that would go over it isn't saved
        const room = checkExpenseBudget(getState(), saved);
        if (!room.ok) return setOver(room);
        upsert("expenses", saved);
        toast({ title: item ? "Expense updated" : "Expense logged", body: `${saved.title} · ${money(saved.amount)}` });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("expenses", item.id), toast({ title: "Expense deleted", tone: "info" }), onClose()) : undefined}
      deleteConfirm={{ title: "Are you sure you want to delete this record?", confirmLabel: "Delete Expense", body: "It will be removed from this month's spending." }}
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_170px]">
        <Field label="What for" error={errors.title} htmlFor="x-title">
          <input id="x-title" className="input" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Lunch, groceries, fare…" aria-invalid={!!errors.title || undefined} />
        </Field>
        <Field label="Amount" error={errors.amount} htmlFor="x-amt">
          <MoneyInput id="x-amt" value={amount} onChange={changeAmount} invalid={!!errors.amount || !!over} />
        </Field>
      </div>
      {over && (
        <OverBudgetNotice
          key={`${over.month}-${over.budget}`}
          over={over}
          amount={parseMoney(amount) ?? 0}
          onBudgetSaved={(v) => {
            const a = parseMoney(amount) ?? 0;
            const room = checkExpenseBudget(getState(), { id: f.id, amount: a, date: f.date });
            setOver(room.ok ? null : room);
            toast({ title: `Budget for ${monthLabel(`${over.month}-01`)} saved`, body: room.ok ? `${money(v)} · you can log this expense now` : money(v) });
          }}
        />
      )}
      <Field label="Category">
        <div className="flex flex-wrap gap-1.5">
          {cats.map(([k, m]) => (
            <button key={k} type="button" className="chip" aria-pressed={f.category === k} style={{ ["--tag" as string]: m.color }} onClick={() => set("category", k)}>
              <m.icon size={14} /> {m.label}
            </button>
          ))}
        </div>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" error={errors.date} htmlFor="x-date">
          <input id="x-date" type="date" className="input" value={f.date} onChange={(e) => (set("date", e.target.value), setOver(null))} aria-invalid={!!errors.date || undefined} />
        </Field>
        <Field label="Note" hint="Optional" htmlFor="x-note" error={errors.note}>
          <input id="x-note" className="input" value={f.note ?? ""} onChange={(e) => set("note", e.target.value)} aria-invalid={!!errors.note || undefined} />
        </Field>
      </div>
    </FormModal>
  );
}

/* ------------------------------------------------------------------ */

export function SavingsEditor({ open, onClose, item, defaults, onSaved }: EditorProps<SavingsGoal>) {
  const toast = useToast();
  const [f, setF] = useState<SavingsGoal>(() => ({
    id: uid("sg_"),
    name: "",
    target: 0,
    targetDate: "",
    description: "",
    color: SAVINGS_COLORS[0],
    icon: "piggy",
    history: [],
    achieved: false,
    createdAt: new Date().toISOString(),
    ...defaults,
    ...item,
  }));
  const [target, setTarget] = useState(item?.target ? String(item.target) : "");
  const [start, setStart] = useState("");
  const { errors, check } = useErrors();
  const set = <K extends keyof SavingsGoal>(k: K, v: SavingsGoal[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? "Edit savings goal" : "New savings goal"}
      icon={PiggyBank}
      accent={f.color}
      wide
      submitLabel={item ? "Save changes" : "Create goal"}
      onSubmit={async () => {
        const t = parseMoney(target);
        const s0 = parseMoney(start);
        if (
          !check([
            ["name", !f.name.trim(), "Name what you're saving for."],
            fits("name", "The name", f.name.trim(), MAX_SHORT_TEXT),
            ["target", t === null || t <= 0, "Enter a target above zero."],
            fitsMoney("target", "The target", t),
            ["start", s0 !== null && s0 < 0, "Starting amount can't be negative."],
            fitsMoney("start", "The starting amount", s0),
            fits("description", "The description", f.description, MAX_LONG_TEXT),
          ])
        )
          return;
        let image: string | undefined;
        try {
          image = await saveItemImage({
            parentKind: "savings",
            parentId: f.id,
            prevImage: item?.image,
            nextImage: f.image,
            label: f.name.trim(),
          });
        } catch (err) {
          toast({
            title: "Couldn't save image",
            body: err instanceof Error ? err.message : "Not enough cloud storage.",
            tone: "error",
          });
          return;
        }
        let saved: SavingsGoal = { ...f, name: f.name.trim(), image, target: t!, targetDate: f.targetDate || undefined };
        if (!item && s0) saved = { ...saved, history: [{ id: uid("se_"), date: todayISO(), amount: s0, note: "Starting amount" }] };
        saved.achieved = achievedAfterEdit(item, saved);
        upsert("savings", saved);
        toast({ title: item ? "Goal updated" : "Savings goal created", body: saved.name });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("savings", item.id), toast({ title: "Savings goal deleted", tone: "info" }), onClose()) : undefined}
      deleteConfirm={{ title: "Are you sure you want to delete this savings goal?", confirmLabel: "Delete Savings Goal", body: `"${item?.name}" and its savings history will be removed. Wishlist items linked to it stay.` }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Saving for" error={errors.name} htmlFor="s-name">
          <input id="s-name" className="input" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Trip, laptop, rainy day…" aria-invalid={!!errors.name || undefined} />
        </Field>
        <Field label="Target amount" error={errors.target} htmlFor="s-target">
          <MoneyInput id="s-target" value={target} onChange={setTarget} invalid={!!errors.target} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Target date" hint="Optional" htmlFor="s-date">
          <input id="s-date" type="date" className="input" value={f.targetDate ?? ""} onChange={(e) => set("targetDate", e.target.value)} />
        </Field>
        {!item && (
          <Field label="Already saved" hint="Optional" error={errors.start} htmlFor="s-start">
            <MoneyInput id="s-start" value={start} onChange={setStart} invalid={!!errors.start} />
          </Field>
        )}
      </div>
      <Field label="Description" hint="Optional" htmlFor="s-desc" error={errors.description}>
        <textarea id="s-desc" className="input !min-h-[72px]" value={f.description ?? ""} onChange={(e) => set("description", e.target.value)} aria-invalid={!!errors.description || undefined} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Jar color">
          <SwatchPicker value={f.color} onChange={(v) => set("color", v)} colors={SAVINGS_COLORS} label="Jar color" />
        </Field>
        <Field label="Icon">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Icon">
            {Object.entries(SAVINGS_ICONS).map(([k, I]) => (
              <button key={k} type="button" role="radio" aria-checked={f.icon === k} aria-label={k} className="chip !px-2" aria-pressed={f.icon === k} onClick={() => set("icon", k)}>
                <I size={16} />
              </button>
            ))}
          </div>
        </Field>
      </div>
      <ImagePicker value={f.image} onChange={(v) => set("image", v)} label="Picture (optional)" replacedBytes={getFileSizeForImage(item?.image)} />
    </FormModal>
  );
}

/** A jar with one more savings entry (an estimate of what saving the contribution stores). */
const withEntry = (goal: SavingsGoal, note: string): SavingsGoal => ({
  ...goal,
  history: [...goal.history, { id: "se_xxxxxxxxxxxx", date: todayISO(), amount: 0, note: note.trim() || undefined }],
});

export function ContributionEditor({ open, onClose, defaults }: EditorProps<{ goalId: string; mode?: "add" | "take" }>) {
  const s = useAppState();
  const toast = useToast();
  const goals = s.savings;
  const [goalId, setGoalId] = useState(defaults?.goalId ?? goals.find((g) => !g.achieved)?.id ?? goals[0]?.id ?? "");
  const [mode, setMode] = useState<"add" | "take">(defaults?.mode ?? "add");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const { errors, check } = useErrors();
  const goal = goals.find((g) => g.id === goalId);
  const current = goal ? savedAmount(goal) : 0;
  const quick = [100, 500, 1000, 2000];

  if (!goals.length)
    return (
      <FormModal open={open} onClose={onClose} title="Add savings" icon={HandCoins} submitLabel="Close" onSubmit={onClose}>
        <p className="text-soft">Create a savings goal first, then you can add money to it.</p>
      </FormModal>
    );

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={mode === "add" ? "Add to savings" : "Take out or correct"}
      icon={HandCoins}
      accent={goal?.color}
      submitLabel={mode === "add" ? "Add savings" : "Record change"}
      onSubmit={() => {
        const a = parseMoney(amount);
        if (
          !check([
            ["goal", !goal, "Choose a goal."],
            ["goal", !!goal && goal.history.length >= MAX_HISTORY, `This jar already keeps ${MAX_HISTORY.toLocaleString("en-US")} entries, the most one jar can hold.`],
            ["amount", a === null || a <= 0, "Enter an amount above zero."],
            fitsMoney("amount", "The amount", a),
            ["amount", mode === "take" && a !== null && a > current, `You can take out up to ${money(current)}.`],
            ["date", !isValidISO(date), "Pick a date."],
            ["note", !!goal && recordTooLarge(withEntry(goal, note)), goal ? recordTooLargeMessage("savings goal", withEntry(goal, note)) : ""],
          ])
        )
          return;
        const signed = mode === "add" ? a! : -a!;
        // Reaching the target marks the jar achieved only the first time (see achievedAfterEntry).
        const marks = !goal!.achieved && achievedAfterEntry(goal!, signed);
        const crossed = addContribution(goalId, signed, note.trim() || undefined, date);
        if (crossed === 100)
          toast({
            title: marks ? `${goal!.name} reached its target!` : `${goal!.name} is fully funded!`,
            body: marks
              ? "It's marked as achieved. You can reopen it from the jar anytime."
              : goal!.achieved
                ? "It's already marked as achieved."
                : "It stays open until you mark it as achieved.",
            tone: "celebrate",
          });
        else if (crossed) toast({ title: `${goal!.name} reached ${crossed}%`, body: `${money(a!)} added.`, tone: "celebrate" });
        else toast({ title: mode === "add" ? "Savings added" : "Savings updated", body: `${mode === "add" ? "+" : "−"}${money(a!)} · ${goal!.name}` });
        onClose();
      }}
    >
      <Segmented
        value={mode}
        onChange={setMode}
        className="w-full [&>button]:flex-1"
        options={[
          { value: "add", label: "Add money" },
          { value: "take", label: "Take out / correct" },
        ]}
      />
      <Field label="Goal" error={errors.goal}>
        <Select value={goalId} onChange={setGoalId} options={goals.map((g) => ({ value: g.id, label: g.name, color: g.color, hint: `${money(savedAmount(g))} of ${money(g.target)}` }))} ariaLabel="Goal" />
      </Field>
      <Field label="Amount" error={errors.amount} htmlFor="c-amt">
        <MoneyInput id="c-amt" value={amount} onChange={setAmount} invalid={!!errors.amount} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {quick.map((q) => (
            <button key={q} type="button" className="chip" onClick={() => setAmount(String(q))}>
              {money(q)}
            </button>
          ))}
          {goal && mode === "add" && goal.target - current > 0 && (
            <button type="button" className="chip" onClick={() => setAmount(String(Math.round((goal.target - current) * 100) / 100))}>
              Fill it up · {money(goal.target - current)}
            </button>
          )}
        </div>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" error={errors.date} htmlFor="c-date">
          <input id="c-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Note" hint="Optional" htmlFor="c-note" error={errors.note}>
          <input id="c-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === "add" ? "Payday, side gig…" : "Reason"} aria-invalid={!!errors.note || undefined} />
        </Field>
      </div>
    </FormModal>
  );
}

/* ------------------------------------------------------------------ */

export function WishEditor({ open, onClose, item, defaults, onSaved }: EditorProps<WishItem>) {
  const s = useAppState();
  const toast = useToast();
  const [f, setF] = useState<WishItem>(() => ({
    id: uid("w_"),
    name: "",
    price: 0,
    link: "",
    category: "other",
    priority: "medium",
    plannedDate: "",
    notes: "",
    purchased: false,
    createdAt: new Date().toISOString(),
    ...defaults,
    ...item,
  }));
  const [price, setPrice] = useState(item?.price ? String(item.price) : "");
  const { errors, check } = useErrors();
  const set = <K extends keyof WishItem>(k: K, v: WishItem[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? "Edit wishlist item" : "Add to wishlist"}
      icon={Heart}
      accent={WISH_CATS[f.category].color}
      wide
      submitLabel={item ? "Save changes" : "Add item"}
      onSubmit={async () => {
        const p = parseMoney(price);
        const link = f.link?.trim() ? normalizeLinkScheme(f.link.trim()) : undefined;
        if (
          !check([
            ["name", !f.name.trim(), "Name the item."],
            fits("name", "The name", f.name.trim(), MAX_SHORT_TEXT),
            ["price", p === null || p < 0, "Enter a price (0 is fine for gifts you'll receive)."],
            fitsMoney("price", "The price", p),
            ["link", !!link && (!/^https?:\/\/\S+\.\S+/i.test(link) || !isWebLink(link)), "Links start with http:// or https://"],
            ["link", !!link && linkTooLong(link), linkTooLongMessage(link ?? "")],
            fits("notes", "The notes", f.notes, MAX_LONG_TEXT),
          ])
        )
          return;
        let image: string | undefined;
        try {
          image = await saveItemImage({
            parentKind: "wishlist",
            parentId: f.id,
            prevImage: item?.image,
            nextImage: f.image,
            label: f.name.trim(),
          });
        } catch (err) {
          toast({
            title: "Couldn't save image",
            body: err instanceof Error ? err.message : "Not enough cloud storage.",
            tone: "error",
          });
          return;
        }
        const saved: WishItem = {
          ...f,
          name: f.name.trim(),
          image,
          price: p!,
          link: link || undefined,
          plannedDate: f.plannedDate || undefined,
          previousPrice: item && item.price !== p ? item.price : f.previousPrice,
        };
        upsert("wishlist", saved);
        toast({ title: item ? "Item updated" : "Added to wishlist", body: saved.name });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("wishlist", item.id), toast({ title: "Removed from wishlist", tone: "info" }), onClose()) : undefined}
      deleteLabel="Remove"
      deleteConfirm={{ title: "Are you sure you want to remove this item from your wishlist?", confirmLabel: "Remove Item", body: `"${item?.name}" will be taken off your wishlist.` }}
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
        <Field label="Item" error={errors.name} htmlFor="w-name">
          <input id="w-name" className="input" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="What do you want?" aria-invalid={!!errors.name || undefined} />
        </Field>
        <Field label="Price" error={errors.price} htmlFor="w-price" hint={item && item.price !== parseMoney(price) && parseMoney(price) !== null ? `Was ${money(item.price)}` : undefined}>
          <MoneyInput id="w-price" value={price} onChange={setPrice} invalid={!!errors.price} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Category">
          <Select value={f.category} onChange={(v) => set("category", v)} options={metaOptions(WISH_CATS)} ariaLabel="Category" />
        </Field>
        <Field label="Priority">
          <Select value={f.priority} onChange={(v) => set("priority", v)} options={PRIORITY_OPTIONS} ariaLabel="Priority" />
        </Field>
        <Field label="Plan to buy on" hint="Optional" htmlFor="w-date">
          <input id="w-date" type="date" className="input" value={f.plannedDate ?? ""} onChange={(e) => set("plannedDate", e.target.value)} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Product link" hint="Optional" error={errors.link} htmlFor="w-link">
          <input id="w-link" className="input" value={f.link ?? ""} onChange={(e) => set("link", e.target.value)} placeholder="https://…" aria-invalid={!!errors.link || undefined} />
        </Field>
        <Field label="Saving from" hint="Optional — links this to a savings jar">
          <Select
            value={f.savingsGoalId ?? "none"}
            onChange={(v) => set("savingsGoalId", v === "none" ? undefined : v)}
            options={[{ value: "none", label: "Not linked" }, ...s.savings.map((g) => ({ value: g.id, label: g.name, color: g.color }))]}
            ariaLabel="Savings goal"
          />
        </Field>
      </div>
      <ImagePicker value={f.image} onChange={(v) => set("image", v)} label="Product image (optional)" replacedBytes={getFileSizeForImage(item?.image)} />
      <Field label="Notes" hint="Optional" htmlFor="w-notes" error={errors.notes}>
        <textarea id="w-notes" className="input !min-h-[72px]" value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} placeholder="Size, color, wait for a sale…" aria-invalid={!!errors.notes || undefined} />
      </Field>
    </FormModal>
  );
}

/* ------------------------------------------------------------------ */

export function GoalEditor({ open, onClose, item, defaults, onSaved }: EditorProps<Goal>) {
  const toast = useToast();
  const [f, setF] = useState<Goal>(() => ({
    id: uid("g_"),
    title: "",
    description: "",
    category: "personal",
    startDate: todayISO(),
    targetDate: "",
    milestones: [],
    manualProgress: 0,
    status: "active",
    notes: "",
    createdAt: new Date().toISOString(),
    ...defaults,
    ...item,
  }));
  const [draft, setDraft] = useState("");
  const { errors, check } = useErrors();
  const set = <K extends keyof Goal>(k: K, v: Goal[K]) => setF((x) => ({ ...x, [k]: v }));
  const addMs = () => {
    if (!draft.trim() || f.milestones.length >= MAX_MILESTONES) return;
    set("milestones", [...f.milestones, { id: uid("m_"), title: draft.trim(), done: false }]);
    setDraft("");
  };
  const moveMs = (i: number, d: number) => {
    const ms = [...f.milestones];
    const j = i + d;
    if (j < 0 || j >= ms.length) return;
    [ms[i], ms[j]] = [ms[j], ms[i]];
    set("milestones", ms);
  };
  const setMs = (id: string, changes: Partial<Milestone>) => set("milestones", f.milestones.map((m) => (m.id === id ? { ...m, ...changes } : m)));
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? "Edit goal" : "New goal"}
      icon={Target}
      accent={GOAL_CATS[f.category].color}
      wide
      submitLabel={item ? "Save changes" : "Create goal"}
      onSubmit={async () => {
        const withDraft = draft.trim() ? [...f.milestones, { id: uid("m_"), title: draft.trim(), done: false }] : f.milestones;
        const longStep = withDraft.find((m) => tooLong(m.title, MAX_SHORT_TEXT));
        // A newly chosen picture is uploaded as a file of its own; an unchanged one stays as it is.
        const sized = { ...f, milestones: withDraft };
        const measured = f.image === item?.image ? sized : withPictureAsFile(sized);
        if (
          !check([
            ["title", !f.title.trim(), "Name your goal."],
            fits("title", "The name", f.title.trim(), MAX_SHORT_TEXT),
            fits("description", "The description", f.description, MAX_LONG_TEXT),
            ["startDate", !isValidISO(f.startDate), "Pick a start date."],
            ["targetDate", !!f.targetDate && f.targetDate < f.startDate, "Target date can't be before the start date."],
            ["milestones", withDraft.length > MAX_MILESTONES, `A goal can have up to ${MAX_MILESTONES.toLocaleString("en-US")} milestones.`],
            ["milestones", !!longStep, tooLongMessage("A milestone", longStep?.title ?? "", MAX_SHORT_TEXT)],
            fits("notes", "The notes", f.notes, MAX_LONG_TEXT),
            ["milestones", recordTooLarge(measured), recordTooLargeMessage("goal", measured)],
          ])
        )
          return;
        let image: string | undefined;
        try {
          image = await saveItemImage({
            parentKind: "goals",
            parentId: f.id,
            prevImage: item?.image,
            nextImage: f.image,
            label: f.title.trim(),
          });
        } catch (err) {
          toast({
            title: "Couldn't save image",
            body: err instanceof Error ? err.message : "Not enough cloud storage.",
            tone: "error",
          });
          return;
        }
        const saved = { ...f, title: f.title.trim(), image, targetDate: f.targetDate || undefined, milestones: withDraft };
        upsert("goals", saved);
        toast({ title: item ? "Goal updated" : "Goal created", body: saved.title });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("goals", item.id), toast({ title: "Goal deleted", tone: "info" }), onClose()) : undefined}
      deleteConfirm={{ title: "Are you sure you want to delete this goal?", confirmLabel: "Delete Goal", body: `"${item?.title}" and its milestones will be removed.` }}
    >
      <Field label="Goal" error={errors.title} htmlFor="g-title">
        <input id="g-title" className="input" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Something you're working toward" aria-invalid={!!errors.title || undefined} />
      </Field>
      <Field label="Why it matters" hint="Optional" htmlFor="g-desc" error={errors.description}>
        <textarea id="g-desc" className="input !min-h-[72px]" value={f.description ?? ""} onChange={(e) => set("description", e.target.value)} aria-invalid={!!errors.description || undefined} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Area">
          <Select value={f.category} onChange={(v) => set("category", v)} options={metaOptions(GOAL_CATS)} ariaLabel="Area" />
        </Field>
        <Field label="Status">
          <Select value={f.status} onChange={(v) => set("status", v)} options={metaOptions(GOAL_STATUS)} ariaLabel="Status" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Start" error={errors.startDate} htmlFor="g-start">
          <input id="g-start" type="date" className="input" value={f.startDate} onChange={(e) => set("startDate", e.target.value)} />
        </Field>
        <Field label="Target date" hint="Optional" error={errors.targetDate} htmlFor="g-target">
          <input id="g-target" type="date" className="input" value={f.targetDate ?? ""} onChange={(e) => set("targetDate", e.target.value)} aria-invalid={!!errors.targetDate || undefined} />
        </Field>
      </div>
      <div>
        <span className="field-label">Milestones</span>
        {f.milestones.length > 0 && (
          <ul className="mb-2 grid gap-1.5">
            {f.milestones.map((m, i) => (
              <li key={m.id} className="glass-soft flex items-center gap-2 !rounded-[var(--r-xs)] px-2 py-1.5">
                <button type="button" className={cx("grid size-6 place-items-center rounded-full border", m.done ? "border-transparent bg-[var(--c-primary)] text-white" : "border-[var(--line-strong)]")} aria-label={m.done ? "Mark not done" : "Mark done"} onClick={() => setMs(m.id, { done: !m.done, doneOn: !m.done ? todayISO() : undefined })}>
                  {m.done && <CircleCheck size={14} />}
                </button>
                <input className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" value={m.title} onChange={(e) => setMs(m.id, { title: e.target.value })} aria-label="Milestone name" />
                <label className="hit-44 flex flex-none max-sm:hidden">
                  <input type="date" className="input !min-h-[30px] w-[150px] !py-0.5 text-xs" value={m.due ?? ""} onChange={(e) => setMs(m.id, { due: e.target.value || undefined })} aria-label="Milestone due date" />
                </label>
                <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Move up" onClick={() => moveMs(i, -1)} disabled={i === 0}>
                  <ArrowUp size={14} />
                </button>
                <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Move down" onClick={() => moveMs(i, 1)} disabled={i === f.milestones.length - 1}>
                  <ArrowDown size={14} />
                </button>
                <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Remove milestone" onClick={() => set("milestones", f.milestones.filter((x) => x.id !== m.id))}>
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <input
            className="input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add a step, then press Enter"
            aria-label="New milestone"
            aria-invalid={!!errors.milestones || undefined}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addMs();
              }
            }}
          />
          <button type="button" className="btn btn-tint" onClick={addMs} disabled={!draft.trim() || f.milestones.length >= MAX_MILESTONES}>
            <Plus size={16} /> Add
          </button>
        </div>
        {errors.milestones ? (
          <p className="field-error">{errors.milestones}</p>
        ) : (
          f.milestones.length >= MAX_MILESTONES && <p className="field-hint">A goal can have up to {MAX_MILESTONES.toLocaleString("en-US")} milestones.</p>
        )}
        {!f.milestones.length && (
          <div className="mt-3">
            <Range label="Progress so far" value={f.manualProgress} onChange={(v) => set("manualProgress", v)} min={0} max={100} step={5} format={(v) => `${v}%`} />
            <p className="field-hint">Without milestones, you set progress yourself.</p>
          </div>
        )}
      </div>
      <ImagePicker value={f.image} onChange={(v) => set("image", v)} label="Cover picture (optional)" replacedBytes={getFileSizeForImage(item?.image)} />
      <Field label="Notes" hint="Optional" htmlFor="g-notes" error={errors.notes}>
        <textarea id="g-notes" className="input !min-h-[72px]" value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} aria-invalid={!!errors.notes || undefined} />
      </Field>
    </FormModal>
  );
}

/* ------------------------------------------------------------------ */

export function NoteEditor({ open, onClose, item, defaults, onSaved }: EditorProps<Note>) {
  const toast = useToast();
  const now = new Date().toISOString();
  const [f, setF] = useState<Note>(() => ({
    id: uid("n_"),
    kind: "note",
    title: "",
    body: "",
    tags: [],
    pinned: false,
    color: "lilac",
    date: todayISO(),
    createdAt: now,
    updatedAt: now,
    ...defaults,
    ...item,
  }));
  const { errors, check } = useErrors();
  const set = <K extends keyof Note>(k: K, v: Note[K]) => setF((x) => ({ ...x, [k]: v }));
  const journal = f.kind === "journal";
  return (
    <FormModal
      open={open}
      onClose={onClose}
      title={item ? (journal ? "Edit journal entry" : "Edit note") : journal ? "New journal entry" : "New note"}
      icon={NotebookPen}
      wide
      submitLabel={item ? "Save changes" : journal ? "Save entry" : "Save note"}
      onSubmit={() => {
        const saved = { ...f, title: f.title.trim() || f.body.trim().split("\n")[0].slice(0, 48), updatedAt: new Date().toISOString() };
        if (
          !check([
            ["body", !f.body.trim() && !f.title.trim(), "Write something first."],
            fits("title", "The title", saved.title, MAX_SHORT_TEXT),
            ["date", !isValidISO(f.date), "Pick a date."],
            fits("body", journal ? "The entry" : "The note", f.body, MAX_NOTE_BODY),
            ["body", recordTooLarge(saved), recordTooLargeMessage(journal ? "journal entry" : "note", saved)],
            ["tags", f.tags.length > MAX_NOTE_TAGS, `Too many tags (${f.tags.length.toLocaleString("en-US")}). The most allowed is ${MAX_NOTE_TAGS}.`],
          ])
        )
          return;
        upsert("notes", saved);
        toast({ title: item ? "Saved" : journal ? "Journal entry saved" : "Note saved", body: saved.title });
        onSaved?.(saved);
        onClose();
      }}
      onDelete={item ? () => (remove("notes", item.id), toast({ title: "Deleted", tone: "info" }), onClose()) : undefined}
      deleteConfirm={{ title: journal ? "Are you sure you want to delete this journal entry?" : "Are you sure you want to delete this note?", confirmLabel: journal ? "Delete Entry" : "Delete Note", body: "This can't be undone." }}
    >
      {!item && (
        <Segmented
          value={f.kind}
          onChange={(v) => set("kind", v)}
          className="w-full [&>button]:flex-1"
          options={[
            { value: "note", label: "Note" },
            { value: "journal", label: "Journal entry" },
          ]}
        />
      )}
      {journal && (
        <Field label="How are you feeling?" hint="Your mood also sets the entry's color.">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Mood">
            {(Object.keys(MOODS) as Mood[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={f.mood === m}
                onClick={() => set("mood", f.mood === m ? undefined : m)}
                className={cx("mood-choice flex flex-col items-center gap-1 rounded-[var(--r-sm)] px-2.5 py-2 text-xs transition-all duration-[var(--t-med)]", f.mood === m ? "is-picked scale-105" : "opacity-70 hover:opacity-100")}
                style={{ ["--mood" as string]: MOOD_PAPER[m] }}
              >
                <MoodFace mood={m} size={34} />
                {MOODS[m].label}
              </button>
            ))}
          </div>
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_170px]">
        <Field label="Title" hint="Optional" htmlFor="n-title" error={errors.title}>
          <input id="n-title" className="input font-display text-lead" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder={journal ? "Today in a few words" : "Untitled"} aria-invalid={!!errors.title || undefined} />
        </Field>
        <Field label="Date" error={errors.date} htmlFor="n-date">
          <input id="n-date" type="date" className="input" value={f.date} onChange={(e) => set("date", e.target.value)} />
        </Field>
      </div>
      <Field label={journal ? "Entry" : "Note"} error={errors.body} htmlFor="n-body">
        <textarea id="n-body" className="input !min-h-[180px]" value={f.body} onChange={(e) => set("body", e.target.value)} placeholder={journal ? "What happened today? What's on your mind?" : "Write it down so you don't have to remember it."} aria-invalid={!!errors.body || undefined} />
      </Field>
      {/* Journal entries take their color from the mood picked above; only notes choose a paper color */}
      <div className={cx("grid gap-4", !journal && "sm:grid-cols-2")}>
        <Field label="Tags" htmlFor="n-tags" error={errors.tags}>
          <TagInput id="n-tags" value={f.tags} onChange={(v) => set("tags", v)} />
        </Field>
        {!journal && (
          <Field label="Paper color">
            <SwatchPicker value={NOTE_COLORS[f.color]} onChange={(hex) => set("color", (Object.entries(NOTE_COLORS).find(([, v]) => v === hex)?.[0] ?? "lilac") as Note["color"])} colors={Object.values(NOTE_COLORS)} label="Paper color" />
          </Field>
        )}
      </div>
      {!journal && <SwitchRow checked={f.pinned} onChange={(v) => set("pinned", v)} label="Pin to top" hint="Pinned notes stay first in your list." />}
    </FormModal>
  );
}

/** Mark-a-goal-done helper used from cards. */
export function toggleMilestone(goal: Goal, msId: string) {
  patch("goals", goal.id, {
    milestones: goal.milestones.map((m) => (m.id === msId ? { ...m, done: !m.done, doneOn: !m.done ? todayISO() : undefined } : m)),
  });
}
