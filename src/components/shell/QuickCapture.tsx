import { ArrowRightLeft, CalendarDays, Heart, Inbox, Lightbulb, ListTodo, NotebookPen, ReceiptText, Target, Trash, type LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { MAX_CAPTURES, MAX_SHORT_TEXT, tooLong, tooLongMessage, workspaceTooLarge } from "../../data/limits";
import { WORKSPACE_FIELDS } from "../../data/pendingChanges";
import { getState, remove, setState, upsert, useAppState } from "../../data/store";
import type { Capture } from "../../data/types";
import { uid } from "../../lib/format";
import { useEditor, type EditorKind } from "../forms/EditorContext";
import { Sparkle } from "../illustrations/Shapes";
import { useConfirm, useToast } from "../ui/Feedback";
import { EmptyState } from "../ui/Misc";
import { Menu, Modal } from "../ui/Overlay";

type Destination = { kind: EditorKind; label: string; icon: LucideIcon; field: string };
const TASK: Destination = { kind: "task", label: "Task", icon: ListTodo, field: "title" };
const EVENT: Destination = { kind: "event", label: "Event", icon: CalendarDays, field: "title" };
const WISH: Destination = { kind: "wish", label: "Wishlist item", icon: Heart, field: "name" };
const BILL: Destination = { kind: "bill", label: "Bill", icon: ReceiptText, field: "name" };
const GOAL: Destination = { kind: "goal", label: "Goal", icon: Target, field: "title" };
const NOTE: Destination = { kind: "note", label: "Note", icon: NotebookPen, field: "body" };
const TARGETS = [TASK, EVENT, WISH, BILL, GOAL, NOTE];

/** A light guess at where a thought belongs, from the words in it. */
function suggest(text: string) {
  const t = text.toLowerCase();
  if (/\b(pay|bill|due|rent|subscription|installment)\b/.test(t)) return BILL;
  // Birthdays, deadlines and "remind me" things are tasks with a date (and an alarm if wanted)
  if (/\b(birthday|anniversary|sale|remind|renew|deadline|expires?)\b/.test(t)) return TASK;
  if (/\b(meet|meeting|appointment|dinner|party|class|check-?up|concert)\b/.test(t)) return EVENT;
  if (/\b(want|wish|gadget|shoes|dress|earbuds)\b/.test(t)) return WISH;
  if (/\b(idea|thought|recipe|list|remember that)\b/.test(t)) return NOTE;
  if (/\b(learn|someday|goal|start a|get better)\b/.test(t)) return GOAL;
  return TASK;
}

function newCaptures(lines: string[]): Capture[] {
  const now = new Date().toISOString();
  return lines.map((l) => ({ id: uid("c_"), text: l, createdAt: now }));
}

export function addCaptures(lines: string[]) {
  const added = newCaptures(lines);
  setState((st) => ({ ...st, captures: [...added, ...st.captures] }));
}

/**
 * Why these lines can't be added (the cloud would refuse them), or "" when they can. Each line
 * becomes a title later, so it's limited like one; the brain dump is kept in the account's
 * workspace document, whose size the cloud limits too.
 */
export function captureProblem(lines: string[]): string {
  const long = lines.find((l) => tooLong(l, MAX_SHORT_TEXT));
  if (long) return tooLongMessage(lines.length > 1 ? "One line" : "This", long, MAX_SHORT_TEXT);
  const st = getState();
  if (st.captures.length + lines.length > MAX_CAPTURES) {
    return `Quick capture holds up to ${MAX_CAPTURES.toLocaleString("en-US")} items. Sort or delete some first.`;
  }
  if (workspaceTooLarge({ ...st, captures: [...newCaptures(lines), ...st.captures] }, WORKSPACE_FIELDS)) {
    return "That's more than quick capture can hold. Sort or delete some items first.";
  }
  return "";
}

function CaptureRow({ c }: { c: Capture }) {
  const edit = useEditor();
  const toast = useToast();
  const confirm = useConfirm();
  const s = suggest(c.text);
  const move = (target: Destination) =>
    edit(target.kind, {
      defaults: { [target.field]: c.text } as never,
      // The editor confirms the save with its own message
      onSaved: () => remove("captures", c.id),
    });
  return (
    <li className="glass-soft row-enter !rounded-[var(--r-md)] p-3">
      <p className="flex items-start gap-2 text-[0.93rem]">
        <Sparkle size={12} color="var(--c-secondary)" className="mt-1.5 flex-none" />
        <span className="min-w-0 flex-1">{c.text}</span>
      </p>
      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
        <button className="btn btn-tint btn-sm" onClick={() => move(s)} title={`Suggested: ${s.label}`}>
          <s.icon size={14} /> Make it a {s.label.toLowerCase()}
        </button>
        <Menu
          label="Move to"
          trigger={(p) => (
            <button {...p} className="btn btn-sm">
              <ArrowRightLeft size={14} /> Move to
            </button>
          )}
          items={TARGETS.map((t) => ({ label: t.label, icon: t.icon, onSelect: () => move(t) }))}
        />
        <button
          className="btn btn-ghost btn-icon btn-sm"
          aria-label={`Delete "${c.text}"`}
          onClick={async () => {
            if (!(await confirm({ title: "Are you sure you want to delete this captured item?", body: `"${c.text}" will be removed without being moved anywhere.`, confirmLabel: "Delete Item" }))) return;
            remove("captures", c.id);
            toast({ title: "Deleted", tone: "info", action: { label: "Undo", onClick: () => upsert("captures", c) } });
          }}
        >
          <Trash size={14} />
        </button>
      </div>
    </li>
  );
}

const Ctx = createContext<{ open: () => void }>({ open: () => {} });
export const useCapture = () => useContext(Ctx);

/** Brain dump as a panel that opens over any page. */
export function CaptureProvider({ children }: { children: ReactNode }) {
  const s = useAppState();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const close = useCallback(() => setOpen(false), []);
  const save = () => {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    const problem = captureProblem(lines);
    setError(problem);
    if (problem) return;
    addCaptures(lines);
    setText("");
    toast({ title: lines.length === 1 ? "Caught it" : `Caught ${lines.length} things` });
  };

  return (
    <Ctx.Provider value={{ open: useCallback(() => setOpen(true), []) }}>
      {children}
      <Modal
        open={open}
        onClose={close}
        icon={Lightbulb}
        title="Quick capture"
        description="Empty your head here. Sort things into the right place whenever you're ready."
        footer={
          s.captures.length > 0 ? (
            <>
              <span className="text-soft flex-1 text-sm">{s.captures.length} waiting to be sorted</span>
              <button
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  if (await confirm({ title: "Are you sure you want to clear everything you've captured?", body: `All ${s.captures.length} items will be deleted without being moved anywhere.`, confirmLabel: "Clear All" })) {
                    setState((st) => ({ ...st, captures: [] }));
                    toast({ title: "Quick capture cleared", tone: "info" });
                  }
                }}
              >
                <Trash size={14} /> Clear all
              </button>
            </>
          ) : undefined
        }
      >
        <div className="mb-5">
          <label htmlFor="capture-text" className="sr-only">
            What's on your mind?
          </label>
          <textarea
            id="capture-text"
            data-autofocus
            className="input !min-h-[96px]"
            placeholder={"One thing per line, for example:\nbuy batteries\npay the water bill on Friday"}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                save();
              }
            }}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? "capture-error" : undefined}
          />
          {error && (
            <p id="capture-error" className="field-error">
              {error}
            </p>
          )}
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-soft text-xs">Ctrl + Enter saves. Each line becomes its own item.</span>
            <button className="btn btn-primary btn-sm" onClick={save} disabled={!text.trim()}>
              <Inbox size={15} /> Save
            </button>
          </div>
        </div>
        {s.captures.length === 0 ? (
          <EmptyState art="cloud" compact title="All sorted" body="Nothing's waiting. Your head is lighter already." />
        ) : (
          <ul className="grid gap-2">
            {s.captures.map((c) => (
              <CaptureRow key={c.id} c={c} />
            ))}
          </ul>
        )}
      </Modal>
    </Ctx.Provider>
  );
}
