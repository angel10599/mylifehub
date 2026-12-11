/**
 * Reminders are now tasks. This turns every saved reminder into a task, keeping its title,
 * notes, date, time, repeat, alarm settings and heads-ups, and removes the reminder.
 *
 * Safe to run any number of times, on any device:
 * - the task's id comes from the reminder's id (`rem-<id>`), so a reminder is never turned into
 *   two tasks; if that task already exists (an earlier run whose reminder delete didn't reach
 *   the cloud), the task is kept as it is and only the leftover reminder goes;
 * - tasks are uploaded before reminders are deleted (see DOMAIN_COLLECTIONS), so an interrupted
 *   upload leaves both copies, never neither, and the next run finishes the job;
 * - reminders made later by an older version of the app (another device) are converted when
 *   they arrive.
 */
import { addMonths, addYears, diffDays, type ISODate } from "../lib/date";
import { migrateReminderConfig, resolveReminderConfig, type LegacyReminderInput } from "./alarms";
import type { AlarmInstanceState, AppState, Reminder, ReminderCategory, ReminderConfig, Task, TaskCategory } from "./types";

/** The id of the task a reminder becomes. */
export const reminderTaskId = (reminderId: string) => `rem-${reminderId}`;

/** Reminder categories have no task equivalent; the same mapping the Tasks list already used. */
export const REMINDER_TO_TASK_CATEGORY: Record<ReminderCategory, TaskCategory> = {
  bill: "home",
  birthday: "personal",
  appointment: "health",
  sale: "errands",
  purchase: "errands",
  deadline: "school",
  savings: "errands",
  important: "other",
  personal: "personal",
};

const MAX_ADVANCE = 100; // the rules' limit on a reminder setting's list of lead times

/**
 * The reminder's alarm settings as a task's: the same lead times it rang with before. Its extra
 * heads-up dates (`customDates`) rang at 09:00 on those days for reminders without a time, which
 * is what "N days before" does on a task without a time; for timed reminders they never rang.
 */
function taskReminderConfig(r: Reminder, settings: AppState["settings"]["alarms"]): ReminderConfig {
  const base = r.reminder ? migrateReminderConfig(r.reminder as LegacyReminderInput, settings) : resolveReminderConfig(r, settings);
  if (r.time || !r.customDates?.length) return base;
  const extra = r.customDates.map((d) => diffDays(d, r.date) * 1440).filter((m) => m > 0);
  if (!extra.length) return base;
  const minutesBefore = [...new Set([...base.minutesBefore, ...extra])].sort((a, b) => b - a).slice(0, MAX_ADVANCE);
  return { ...base, enabled: true, minutesBefore };
}

/** The date a repeating reminder moves to after `date`. */
const nextRepeat = (date: ISODate, repeat: Reminder["repeat"]) => (repeat === "yearly" ? addYears(date, 1) : addMonths(date, 1));

export function reminderToTask(r: Reminder, settings: AppState["settings"]["alarms"], nowIso: string): Task {
  const repeating = r.repeat === "monthly" || r.repeat === "yearly";
  // A repeating reminder ticked off for this time was waiting to come back on its next date; as a
  // task it is that next occurrence, still to do (a completed repeating task would end the series).
  const doneRepeating = repeating && r.done;
  const dueDate = doneRepeating ? nextRepeat(r.date, r.repeat) : r.date;
  const anchor = Number(r.date.slice(8, 10));
  const task: Task = {
    id: reminderTaskId(r.id),
    title: r.title,
    priority: "medium",
    dueDate,
    category: REMINDER_TO_TASK_CATEGORY[r.category] ?? "other",
    recurring: repeating ? r.repeat : "none",
    completed: r.done && !doneRepeating,
    createdAt: nowIso,
    reminder: taskReminderConfig(r, settings),
  };
  if (r.notes) task.description = r.notes;
  if (r.time) task.dueTime = r.time;
  if (repeating && anchor >= 1 && anchor <= 31) task.anchorDay = anchor;
  return task;
}

/**
 * Alarm progress saved for a reminder's occurrences (what already rang, snoozes, dismissals),
 * moved to the task, so nothing rings a second time. Its extra-date heads-ups were recorded as
 * `custom:<date>`; on the task they are `adv:<minutes>`.
 */
function moveAlarmStates(states: AppState["alarmStates"], r: Reminder, taskId: string): AppState["alarmStates"] {
  const prefix = `reminder:${r.id}:`;
  let out: AppState["alarmStates"] | null = null;
  for (const [key, inst] of Object.entries(states)) {
    if (!key.startsWith(prefix)) continue;
    out ??= { ...states };
    delete out[key];
    const newKey = `task:${taskId}:${key.slice(prefix.length)}`;
    const date = key.slice(prefix.length).split(":")[0];
    let firedTriggers = inst.firedTriggers;
    if (firedTriggers && Object.keys(firedTriggers).some((k) => k.startsWith("custom:"))) {
      firedTriggers = {} as Record<string, true>;
      for (const [k, v] of Object.entries(inst.firedTriggers ?? {})) {
        if (k.startsWith("custom:")) {
          const mins = diffDays(k.slice(7), date) * 1440;
          if (mins > 0) firedTriggers[`adv:${mins}`] = v;
        } else firedTriggers[k] = v;
      }
    }
    const moved: AlarmInstanceState = { ...inst, key: newKey, firedTriggers };
    if (!out[newKey]) out[newKey] = moved;
  }
  return out ?? states;
}

/** Turns every reminder into a task (see the file comment). Returns `s` itself when there are none. */
export function absorbReminders(s: AppState, nowMs = Date.now()): AppState {
  if (!s.reminders?.length) return s;
  const nowIso = new Date(nowMs).toISOString();
  const taskIds = new Set(s.tasks.map((t) => t.id));
  const tasks = [...s.tasks];
  let alarmStates = s.alarmStates ?? {};
  for (const r of s.reminders) {
    const id = reminderTaskId(r.id);
    if (!taskIds.has(id)) {
      tasks.push(reminderToTask(r, s.settings.alarms, nowIso));
      taskIds.add(id);
    }
    alarmStates = moveAlarmStates(alarmStates, r, id);
  }
  return { ...s, tasks, reminders: [], alarmStates };
}
