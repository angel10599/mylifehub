import { CalendarDays, CornerDownLeft, Heart, Lightbulb, ListTodo, NotebookPen, PiggyBank, ReceiptText, Search, Target, BellRing, Wallet, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useAppState } from "../../data/store";
import { formatDate } from "../../lib/date";
import { cx, money } from "../../lib/format";
import { useEditor } from "../forms/EditorContext";
import { EmptyState } from "../ui/Misc";
import { usePresence } from "../ui/Overlay";
import { DESTINATIONS } from "./nav";
import { useCapture } from "./QuickCapture";

interface Result {
  id: string;
  group: string;
  title: string;
  sub?: string;
  icon: LucideIcon;
  run: () => void;
  text: string;
}

function score(text: string, q: string) {
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 3;
  if (t.includes(" " + q)) return 2;
  if (t.includes(q)) return 1;
  // all words present
  return q.split(/\s+/).every((w) => t.includes(w)) ? 0.5 : 0;
}

function Highlight({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-[3px] bg-[color-mix(in_srgb,var(--c-secondary)_35%,transparent)] text-inherit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useAppState();
  const nav = useNavigate();
  const edit = useEditor();
  const capture = useCapture();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open, 180);

  useEffect(() => {
    if (open) {
      setQ("");
      setActive(0);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const all = useMemo<Result[]>(() => {
    const go = (path: string, then?: () => void) => () => {
      onClose();
      nav(path);
      if (then) window.setTimeout(then, 60);
    };
    return [
      ...DESTINATIONS.map((n) => ({ id: "p" + n.to, group: "Pages", title: n.label, icon: n.icon, run: go(n.to), text: `${n.label} ${n.keywords ?? ""}` })),
      ...s.tasks.map((t) => ({ id: t.id, group: "Tasks", title: t.title, sub: t.completed ? "Completed" : t.dueDate ? `Due ${formatDate(t.dueDate)}` : "No due date", icon: ListTodo, run: go("/tasks", () => edit("task", { item: t })), text: `${t.title} ${t.description ?? ""}` })),
      ...s.events.map((e) => ({ id: e.id, group: "Events", title: e.title, sub: formatDate(e.date, { weekday: "short", month: "short", day: "numeric" }), icon: CalendarDays, run: go(`/calendar?tab=calendar&date=${e.date}`, () => edit("event", { item: e })), text: `${e.title} ${e.location ?? ""} ${e.notes ?? ""}` })),
      ...s.reminders.map((r) => ({ id: r.id, group: "Reminders", title: r.title, sub: formatDate(r.date), icon: BellRing, run: go("/calendar?tab=reminders", () => edit("reminder", { item: r })), text: `${r.title} ${r.notes ?? ""}` })),
      ...s.bills.map((b) => ({ id: b.id, group: "Bills", title: b.name, sub: `${money(b.amount)} · due ${formatDate(b.dueDate)}`, icon: ReceiptText, run: go("/money?tab=bills", () => edit("bill", { item: b })), text: `${b.name} ${b.notes ?? ""} ${b.category}` })),
      ...s.savings.map((g) => ({ id: g.id, group: "Savings", title: g.name, sub: money(g.target), icon: PiggyBank, run: go(`/plans?tab=savings&focus=${g.id}`), text: `${g.name} ${g.description ?? ""}` })),
      ...s.wishlist.map((w) => ({ id: w.id, group: "Wishlist", title: w.name, sub: money(w.price), icon: Heart, run: go("/plans?tab=wishlist", () => edit("wish", { item: w })), text: `${w.name} ${w.notes ?? ""} ${w.category}` })),
      ...s.goals.map((g) => ({ id: g.id, group: "Goals", title: g.title, sub: g.description, icon: Target, run: go(`/plans/goals/${g.id}`), text: `${g.title} ${g.description ?? ""}` })),
      ...s.notes.map((n) => ({ id: n.id, group: n.kind === "journal" ? "Journal" : "Notes", title: n.title, sub: n.body.slice(0, 60), icon: NotebookPen, run: go(`/journal?tab=${n.kind === "journal" ? "journal" : "notes"}`, () => edit("note", { item: n })), text: `${n.title} ${n.body} ${n.tags.join(" ")}` })),
      ...s.expenses.map((x) => ({ id: x.id, group: "Expenses", title: x.title, sub: `${money(x.amount)} · ${formatDate(x.date)}`, icon: Wallet, run: go("/money?tab=spending", () => edit("expense", { item: x })), text: `${x.title} ${x.note ?? ""} ${x.category}` })),
      ...s.captures.map((c) => ({
        id: c.id,
        group: "Quick capture",
        title: c.text,
        icon: Lightbulb,
        run: () => {
          onClose();
          window.setTimeout(capture.open, 120);
        },
        text: c.text,
      })),
    ];
  }, [s, nav, edit, onClose, capture]);

  const query = q.trim().toLowerCase();
  const results = useMemo(() => {
    if (!query) return all.filter((r) => r.group === "Pages");
    return all
      .map((r) => ({ r, sc: score(r.text, query) + (score(r.title, query) > 0 ? 2 : 0) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 40)
      .map((x) => x.r);
  }, [all, query]);

  const groups = useMemo(() => {
    const m = new Map<string, Result[]>();
    results.forEach((r) => m.set(r.group, [...(m.get(r.group) ?? []), r]));
    return [...m.entries()];
  }, [results]);
  const flat = groups.flatMap(([, rs]) => rs);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!mounted) return null;
  let idx = -1;
  return createPortal(
    <>
      <div className={cx("scrim", closing && "closing")} onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className={cx("popover glass-strong !fixed left-1/2 top-[10vh] flex w-[min(620px,calc(100vw-24px))] -translate-x-1/2 flex-col !rounded-[var(--r-lg)]", closing && "closing")}
        style={{ maxHeight: "min(620px, 78dvh)", zIndex: 75 }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(flat.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            flat[active]?.run();
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-3">
          <Search size={20} className="text-primary" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search tasks, bills, notes, goals…"
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[1.05rem] outline-none"
            aria-label="Search everything"
            aria-controls="search-results"
            aria-activedescendant={flat[active] ? `sr-${flat[active].id}` : undefined}
          />
          <span className="kbd">Esc</span>
        </div>
        <div ref={listRef} id="search-results" role="listbox" className="min-h-0 flex-1 overflow-y-auto p-2">
          {flat.length === 0 ? (
            <EmptyState art="cloud" compact title={`Nothing matches "${q}"`} body="Try a shorter word, or check the spelling." />
          ) : (
            groups.map(([g, rs]) => (
              <div key={g} className="mb-1">
                <p className="text-soft px-2.5 pt-2 pb-1 text-xs font-semibold">{query ? g : "Jump to"}</p>
                {rs.map((r) => {
                  idx++;
                  const i = idx;
                  return (
                    <div
                      key={r.id}
                      id={`sr-${r.id}`}
                      data-i={i}
                      role="option"
                      aria-selected={i === active}
                      data-active={i === active}
                      className="menu-item cursor-pointer"
                      onMouseEnter={() => setActive(i)}
                      onClick={r.run}
                    >
                      <r.icon size={17} className="flex-none text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">
                          <Highlight text={r.title} q={query} />
                        </span>
                        {r.sub && <span className="text-soft block truncate text-xs">{r.sub}</span>}
                      </span>
                      {i === active && <CornerDownLeft size={14} className="text-soft" />}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}
