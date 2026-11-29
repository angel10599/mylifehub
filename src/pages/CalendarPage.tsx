import { ArrowLeft, ArrowRight, BellRing, Plus } from "lucide-react";
import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useEditor } from "../components/forms/EditorContext";
import { EmptyState, PageHeader } from "../components/ui/Misc";
import { useAppState } from "../data/store";
import { compareDeadlines, daysUntil, todayISO } from "../lib/date";
import { plural } from "../lib/format";
import { CalendarView } from "../sections/CalendarView";
import { ReminderCard, RemindersView } from "../sections/RemindersView";

export default function CalendarPage() {
  const s = useAppState();
  const edit = useEditor();
  const [params, setParams] = useSearchParams();
  const today = todayISO();

  const viewParam = params.get("view") || params.get("tab");
  const showAllReminders = viewParam === "reminders";

  const setView = (next: "overview" | "reminders") => {
    setParams(
      (p) => {
        p.delete("tab");
        if (next === "overview") p.delete("view");
        else p.set("view", next);
        return p;
      },
      { replace: true },
    );
  };

  const eventsToday = s.events.filter((e) => e.date === today).length;
  const activeReminders = useMemo(
    () =>
      s.reminders
        .filter((r) => !r.done)
        .sort((a, b) => compareDeadlines({ date: a.date, time: a.time }, { date: b.date, time: b.time })),
    [s.reminders],
  );
  const weekReminders = activeReminders.filter((r) => daysUntil(r.date, today) >= 0 && daysUntil(r.date, today) <= 7).length;
  const previewReminders = activeReminders.slice(0, 3);

  return (
    <div>
      <PageHeader
        title="Calendar"
        subtitle={`${eventsToday ? plural(eventsToday, "event") + " today" : "Nothing scheduled today"} · ${weekReminders ? plural(weekReminders, "reminder") + " this week" : "no reminders this week"}`}
        actions={
          <>
            <button className="btn" onClick={() => edit("reminder")}>
              <BellRing size={16} /> New reminder
            </button>
            <button className="btn btn-primary" onClick={() => edit("event")}>
              <Plus size={17} /> New event
            </button>
          </>
        }
      />

      {showAllReminders ? (
        <div className="swap-enter">
          <div className="mb-4 flex items-center justify-between gap-3">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("overview")}>
              <ArrowLeft size={15} /> Back to calendar
            </button>
            <span className="text-soft text-xs font-medium">{activeReminders.length} active reminders</span>
          </div>
          <RemindersView />
        </div>
      ) : (
        <div className="grid gap-5">
          <CalendarView />

          <section className="glass panel-pad">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="h-card">Upcoming reminders</h2>
                <p className="text-soft mt-0.5 text-sm">Birthdays, important dates, and heads-ups synced with notifications</p>
              </div>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-[var(--r-xs)] px-2 py-1 text-[0.82rem] font-semibold text-primary transition-colors hover:bg-[var(--tint)]"
                onClick={() => setView("reminders")}
              >
                View all ({activeReminders.length}) <ArrowRight size={14} />
              </button>
            </div>

            {previewReminders.length === 0 ? (
              <EmptyState
                art="envelope"
                compact
                title="No active reminders"
                body="Birthdays, deadlines, and sales — set a heads-up and it will show here and on the calendar."
                action={
                  <button className="btn btn-tint btn-sm" onClick={() => edit("reminder")}>
                    <Plus size={14} /> New reminder
                  </button>
                }
              />
            ) : (
              <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                {previewReminders.map((r) => (
                  <ReminderCard key={r.id} r={r} today={today} />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
