import { Check, Clock, Ellipsis, Pencil, RotateCcw, Trash, TriangleExclamationPoint } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { useWishPurchase } from "../components/forms/useWishPurchase";
import { Checkbox, Segmented } from "../components/ui/Controls";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { deleteQuestion, markUnpaidQuestion } from "../components/ui/confirmations";
import { EmptyState, IconBadge, Tag } from "../components/ui/Misc";
import { Menu } from "../components/ui/Overlay";
import { Countdown } from "../components/widgets/shared";
import { AGENDA_KINDS, agendaItems, pastAgendaItems, type AgendaItem, type AgendaKind } from "../data/agenda";
import { PRIORITY } from "../data/meta";
import { ACTION_LABEL, completionLabel } from "../data/options";
import { getState, patch, payBill, remove, reopenBill, setTaskCompleted, toggleTask, useAppState } from "../data/store";
import { formatDate, formatTime, fromISO, relativeDay, todayISO } from "../lib/date";
import { cx } from "../lib/format";

/** Opens the editor (or detail route) for any scheduled agenda entry. */
export function useOpenAgendaItem() {
  const s = useAppState();
  const edit = useEditor();
  const nav = useNavigate();

  return (it: AgendaItem) => {
    if (it.kind === "event") {
      const e = s.events.find((x) => x.id === it.refId);
      if (e) edit("event", { item: e });
    } else if (it.kind === "reminder") {
      const r = s.reminders.find((x) => x.id === it.refId);
      if (r) edit("reminder", { item: r });
    } else if (it.kind === "bill") {
      const b = s.bills.find((x) => x.id === it.refId);
      if (b) edit("bill", { item: b });
    } else if (it.kind === "task") {
      const t = s.tasks.find((x) => x.id === it.refId);
      if (t) edit("task", { item: t });
    } else if (it.kind === "wish") {
      const w = s.wishlist.find((x) => x.id === it.refId);
      if (w) edit("wish", { item: w });
    } else {
      nav(`/plans?tab=savings&focus=${it.refId}`);
    }
  };
}

const KIND_STORE = {
  event: "events",
  reminder: "reminders",
  bill: "bills",
  task: "tasks",
  wish: "wishlist",
  savings: "savings",
} as const;

export function AgendaRow({ it, today, onOpen, showDate }: { it: AgendaItem; today: string; onOpen: (it: AgendaItem) => void; showDate?: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { togglePurchased } = useWishPurchase();
  const isDone = Boolean(it.done);

  const toggleCompletion = async () => {
    if (it.kind === "task") {
      const r = toggleTask(it.refId);
      toast({
        title: r.completed ? "Task done" : "Task reopened",
        body: r.completed && r.next?.dueDate ? `Next one scheduled for ${formatDate(r.next.dueDate)}` : it.title,
        action: r.completed ? { label: "Undo", onClick: () => setTaskCompleted(it.refId, false) } : undefined,
      });
    } else if (it.kind === "reminder") {
      patch("reminders", it.refId, { done: !isDone });
      toast({ title: isDone ? "Reminder reopened" : "Reminder done", body: it.title });
    } else if (it.kind === "bill") {
      if (isDone) {
        if (!(await confirm(markUnpaidQuestion(getState().bills.find((b) => b.id === it.refId))))) return;
        reopenBill(it.refId);
        toast({ title: `${it.title} marked unpaid`, tone: "info" });
      } else {
        payBill(it.refId);
        toast({ title: `${it.title} paid`, action: { label: "Undo", onClick: () => reopenBill(it.refId) } });
      }
    } else if (it.kind === "wish") {
      togglePurchased(it.refId);
    }
  };

  return (
    <li className={cx("list-row row-enter group flex min-w-0 items-center gap-3 rounded-[var(--r-sm)] px-2 py-2", isDone && "opacity-65")}>
      {it.kind === "task" || it.kind === "reminder" ? (
        <Checkbox
          checked={isDone}
          color={it.color}
          label={`Mark "${it.title}" ${isDone ? "not done" : "done"}`}
          onChange={toggleCompletion}
        />
      ) : (
        <IconBadge icon={it.icon} color={it.color} size={34} />
      )}
      <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(it)}>
        <span className={cx("block break-words font-medium leading-snug", isDone && "done-text font-normal")}>{it.title}</span>
        <span className="text-soft flex flex-wrap items-center gap-x-2 text-[0.78rem]">
          {showDate && !it.overdue && (
            <span className="font-medium">
              {relativeDay(it.date, today)} · {formatDate(it.date, { month: "short", day: "numeric" })}
            </span>
          )}
          {it.time && (
            <span className="flex items-center gap-1">
              <Clock size={11} /> {formatTime(it.time)}
              {it.endTime ? `–${formatTime(it.endTime)}` : ""}
            </span>
          )}
          {it.overdue && <span className="font-medium text-[#c0444b]">Overdue · {formatDate(it.date)}</span>}
          {it.detail && <span className="break-words">{it.detail}</span>}
        </span>
      </button>
      <span className="flex flex-none items-center gap-1.5">
        {it.priority === "high" && (
          <span className="max-sm:hidden">
            <Tag color={PRIORITY.high.color}>High</Tag>
          </span>
        )}
        <span className="max-sm:hidden">
          <Tag color={it.color}>{it.label}</Tag>
        </span>
        {it.kind === "bill" && !isDone && (
          <>
            <Countdown date={it.date} today={today} />
            <button
              className="btn btn-tint btn-sm max-sm:!w-8 max-sm:!px-0"
              aria-label={`Mark ${it.title} paid`}
              onClick={toggleCompletion}
            >
              <Check size={14} />
              <span className="max-sm:hidden">Paid</span>
            </button>
          </>
        )}
        <Menu
          label={`Actions for ${it.title}`}
          trigger={(p) => (
            <button {...p} className="btn btn-ghost btn-icon btn-sm flex-none opacity-60 group-hover:opacity-100">
              <Ellipsis size={16} />
            </button>
          )}
          items={[
            { label: ACTION_LABEL.edit, icon: Pencil, onSelect: () => onOpen(it) },
            {
              label: completionLabel(it.kind, isDone),
              icon: isDone ? RotateCcw : Check,
              hidden: it.kind === "event" || it.kind === "savings",
              onSelect: toggleCompletion,
            },
            {
              label: ACTION_LABEL.delete,
              icon: Trash,
              danger: true,
              onSelect: async () => {
                if (await confirm(deleteQuestion(it.kind, it.title))) {
                  remove(KIND_STORE[it.kind], it.refId);
                  toast({ title: "Scheduled item deleted", tone: "info" });
                }
              },
            },
          ]}
        />
      </span>
    </li>
  );
}

/** The chronological schedule of dated activities, bills, deadlines and events. */
export function AgendaView({ embedded = false, excludeKinds = [] }: { embedded?: boolean; excludeKinds?: AgendaKind[] }) {
  const s = useAppState();
  const open = useOpenAgendaItem();
  const today = todayISO();
  const [range, setRange] = useState<"7" | "30" | "90" | "past">("30");
  const availableKinds = useMemo(
    () => AGENDA_KINDS.filter((k) => !excludeKinds.includes(k.kind)),
    [excludeKinds],
  );
  const [kinds, setKinds] = useState<Set<AgendaKind>>(() => new Set(availableKinds.map((k) => k.kind)));

  const all = useMemo(
    () => (range === "past" ? pastAgendaItems(s, today) : agendaItems(s, Number(range), today)),
    [s, range, today],
  );
  const items = all.filter((i) => kinds.has(i.kind) && !excludeKinds.includes(i.kind));
  const overdue = range === "past" ? [] : items.filter((i) => i.overdue);
  const groups = useMemo(() => {
    const m = new Map<string, AgendaItem[]>();
    items.filter((i) => !i.overdue).forEach((i) => m.set(i.date, [...(m.get(i.date) ?? []), i]));
    return [...m.entries()];
  }, [items]);

  return (
    <section className={embedded ? "" : "glass panel-pad"}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          value={range}
          onChange={setRange}
          ariaLabel="Schedule time range"
          options={[
            { value: "7", label: "Next 7 days" },
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
            { value: "past", label: "Past & done" },
          ]}
        />
        <span className="text-soft text-sm">{items.length === 1 ? "1 thing" : `${items.length} things`} {range === "past" ? "past or completed" : "on the schedule"}</span>
      </div>
      <div className="mb-5 flex flex-wrap gap-1.5">
        {availableKinds.map((k) => {
          const on = kinds.has(k.kind);
          const n = all.filter((i) => i.kind === k.kind).length;
          return (
            <button
              key={k.kind}
              className="chip"
              aria-pressed={on}
              onClick={() =>
                setKinds((prev) => {
                  const next = new Set(prev);
                  if (on) next.delete(k.kind);
                  else next.add(k.kind);
                  return next;
                })
              }
            >
              {k.label} <span className="opacity-60">{n}</span>
            </button>
          );
        })}
      </div>

      {items.length === 0 ? (
        <EmptyState art="calendar" title={range === "past" ? "No past or completed items" : "Nothing on the schedule"} body={kinds.size < availableKinds.length ? "Some types are hidden — turn them back on above." : "Events, bills and deadlines will line up here."} />
      ) : (
        <div className="grid gap-5">
          {overdue.length > 0 && (
            <div className="rounded-[var(--r-md)] bg-[color-mix(in_srgb,#d9574f_8%,transparent)] p-3">
              <p className="mb-1 flex items-center gap-1.5 px-2 text-[0.85rem] font-semibold text-[#c0444b]">
                <TriangleExclamationPoint size={15} /> Needs attention
              </p>
              <ul className="grid gap-0.5">
                {overdue.map((it) => (
                  <AgendaRow key={it.id} it={it} today={today} onOpen={open} />
                ))}
              </ul>
            </div>
          )}
          {groups.map(([d, list]) => (
            <div key={d} className="grid gap-x-4 gap-y-1 sm:grid-cols-[88px_minmax(0,1fr)]">
              <div className="flex items-baseline gap-2 px-2 sm:block sm:px-0 sm:pt-1.5">
                <span className={cx("num text-[1.6rem] leading-none font-semibold", d === today && "text-primary")}>{fromISO(d).getDate()}</span>
                <span className="text-soft text-[0.78rem] font-semibold sm:mt-1 sm:block">
                  {formatDate(d, { weekday: "short" })}, {formatDate(d, { month: "short" })} · {relativeDay(d, today)}
                </span>
              </div>
              <ul className="grid gap-0.5 border-[var(--line)] sm:border-l sm:pl-3">
                {list.map((it) => (
                  <AgendaRow key={it.id} it={it} today={today} onOpen={open} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
