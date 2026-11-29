import { addDays, formatDate, formatTime, fromISO, todayISO, type ISODate } from "../lib/date";
import type {
  AlarmEventStatus,
  AlarmPreset,
  AlarmSettings,
  AlarmTone,
  AppState,
  Bill,
  CalendarEvent,
  Priority,
  Reminder,
  ReminderConfig,
  Task,
} from "./types";

export type SchedulableKind = "task" | "event" | "bill" | "reminder";

export interface ActiveAlarmItem {
  occKey: string;
  triggerKey: string;
  kind: SchedulableKind;
  refId: string;
  title: string;
  description?: string;
  priority?: Priority;
  date: ISODate;
  time: string;
  scheduledAt: string; // ISO
  scheduledMs: number;
  triggerAtMs: number;
  leadMinutes: number;
  isSnoozed: boolean;
  snoozeCount: number;
  config: ReminderConfig;
  link: string;
}

export interface MissedAlarmItem {
  occKey: string;
  kind: SchedulableKind;
  refId: string;
  title: string;
  description?: string;
  priority?: Priority;
  date: ISODate;
  time: string;
  scheduledAt: string;
  scheduledMs: number;
  config: ReminderConfig;
  link: string;
}

export interface AdvanceAlertItem {
  occKey: string;
  triggerKey: string;
  kind: SchedulableKind;
  refId: string;
  title: string;
  message: string;
  date: ISODate;
  time?: string;
  scheduledAt: string;
  triggerAtMs: number;
  leadMinutes: number;
  config: ReminderConfig;
  link: string;
}

export const REMINDER_PRESETS: Record<AlarmPreset, { label: string; hint: string; soundEnabled: boolean; repeatAlarm: boolean }> = {
  gentle: { label: "Gentle", hint: "Silent visual alert only", soundEnabled: false, repeatAlarm: false },
  standard: { label: "Standard", hint: "Visual alert + soft chime", soundEnabled: true, repeatAlarm: false },
  persistent: { label: "Loud / Persistent", hint: "Repeating chime until acknowledged", soundEnabled: true, repeatAlarm: true },
};

export const ADVANCE_CHOICES: { minutes: number; label: string; short: string }[] = [
  { minutes: 2, label: "2 minutes before", short: "2m" },
  { minutes: 10, label: "10 minutes before", short: "10m" },
  { minutes: 15, label: "15 minutes before", short: "15m" },
  { minutes: 60, label: "1 hour before", short: "1h" },
  { minutes: 1440, label: "1 day before", short: "1d" },
  { minutes: 2880, label: "2 days before", short: "2d" },
  { minutes: 7200, label: "5 days before", short: "5d" },
];

export function parseLocalDateTime(date: ISODate, time = "09:00"): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0, 0);
}

export function occBaseKey(kind: SchedulableKind, id: string, date: ISODate, time?: string): string {
  return `${kind}:${id}:${date}:${time || "allday"}`;
}

export function defaultReminderConfig(settings: AlarmSettings, overrides?: Partial<ReminderConfig>): ReminderConfig {
  const preset = overrides?.preset ?? settings.defaultPreset;
  const p = REMINDER_PRESETS[preset];
  return {
    enabled: true,
    minutesBefore: [2],
    alarmEnabled: true,
    alarmLeadMinutes: 2,
    preset,
    soundEnabled: overrides?.soundEnabled ?? (settings.soundEnabled && p.soundEnabled),
    sound: overrides?.sound ?? settings.defaultTone,
    volume: overrides?.volume ?? settings.volume,
    snoozeMinutes: overrides?.snoozeMinutes ?? settings.defaultSnoozeMinutes,
    repeatAlarm: overrides?.repeatAlarm ?? p.repeatAlarm,
    ...overrides,
  };
}

export function applyPreset(cfg: ReminderConfig, preset: AlarmPreset): ReminderConfig {
  const p = REMINDER_PRESETS[preset];
  return {
    ...cfg,
    preset,
    soundEnabled: p.soundEnabled,
    repeatAlarm: p.repeatAlarm,
  };
}

export function resolveTaskReminder(t: Task, settings: AlarmSettings): ReminderConfig {
  if (t.reminder) return t.reminder;
  if (t.dueDate && t.dueTime) {
    return defaultReminderConfig(settings, {
      enabled: true,
      alarmEnabled: true,
      alarmLeadMinutes: 2,
      minutesBefore: [2],
    });
  }
  return defaultReminderConfig(settings, {
    enabled: false,
    alarmEnabled: false,
    minutesBefore: [],
  });
}

export function resolveEventReminder(e: CalendarEvent, settings: AlarmSettings): ReminderConfig {
  if (e.reminder) return e.reminder;
  if (!e.allDay && e.startTime) {
    return defaultReminderConfig(settings, {
      enabled: true,
      alarmEnabled: false, // Events default to advance reminder unless alarm opted in
      alarmLeadMinutes: 2,
      minutesBefore: [60, 15],
    });
  }
  return defaultReminderConfig(settings, {
    enabled: false,
    alarmEnabled: false,
    minutesBefore: [],
  });
}

export function resolveBillReminder(b: Bill, settings: AlarmSettings): ReminderConfig {
  if (b.reminder) return b.reminder;
  const mins = b.offsets.map((d) => d * 1440);
  return defaultReminderConfig(settings, {
    enabled: mins.length > 0,
    alarmEnabled: !!b.dueTime,
    alarmLeadMinutes: 2,
    minutesBefore: mins,
  });
}

export function resolveReminderConfig(r: Reminder, settings: AlarmSettings): ReminderConfig {
  if (r.reminder) return r.reminder;
  const mins = r.offsets.map((d) => d * 1440);
  if (r.time) mins.push(60);
  return defaultReminderConfig(settings, {
    enabled: mins.length > 0 || r.customDates.length > 0,
    alarmEnabled: !!r.time,
    alarmLeadMinutes: 2,
    minutesBefore: [...new Set(mins)].sort((a, b) => b - a),
  });
}

export function formatOffsetMinutes(minutes: number): string {
  if (minutes <= 0) return "At scheduled time";
  if (minutes < 60) return minutes === 1 ? "1 minute before" : `${minutes} minutes before`;
  if (minutes % 1440 === 0) {
    const d = minutes / 1440;
    return d === 1 ? "1 day before" : `${d} days before`;
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return h === 1 ? "1 hour before" : `${h} hours before`;
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${m}m before`;
}

export function formatCountdown(diffMs: number): string {
  const abs = Math.abs(Math.round(diffMs / 1000));
  if (abs <= 5) return "Starting now!";
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  if (diffMs < 0) {
    if (mins === 0) return `Started ${secs}s ago`;
    if (mins < 60) return `Started ${mins}m ${secs}s ago`;
    return `Started ${Math.floor(mins / 60)}h ${mins % 60}m ago`;
  }
  if (mins === 0) return `Starts in ${secs}s`;
  if (mins < 60) return `Starts in ${mins}m ${String(secs).padStart(2, "0")}s`;
  const hrs = Math.floor(mins / 60);
  return `Starts in ${hrs}h ${mins % 60}m`;
}

export function buildAdvanceMessage(kind: SchedulableKind, title: string, minutesBefore: number, date: ISODate, time?: string): string {
  const when = `${formatDate(date)}${time ? ` at ${formatTime(time)}` : ""}`;
  if (minutesBefore >= 1440) {
    const days = Math.round(minutesBefore / 1440);
    if (kind === "bill") return `${title} is due in ${days === 1 ? "1 day" : `${days} days`} (${when}).`;
    if (kind === "reminder") return `${title} is in ${days === 1 ? "1 day" : `${days} days`} (${when}).`;
    return `${title} is coming up in ${days === 1 ? "1 day" : `${days} days`} (${when}).`;
  }
  if (minutesBefore >= 60) {
    const hrs = Math.round(minutesBefore / 60);
    return `${title} starts in ${hrs === 1 ? "1 hour" : `${hrs} hours`} (${when}).`;
  }
  return `${title} starts in ${minutesBefore} ${minutesBefore === 1 ? "minute" : "minutes"}!`;
}

export const ALARM_STATUS_META: Record<AlarmEventStatus, { label: string; color: string }> = {
  upcoming: { label: "Upcoming reminder", color: "#3d85dc" },
  active: { label: "Active alarm", color: "#e0699c" },
  snoozed: { label: "Snoozed", color: "#e9a312" },
  missed: { label: "Missed", color: "#d9574f" },
  dismissed: { label: "Dismissed", color: "#9a93b0" },
  completed: { label: "Completed", color: "#22a876" },
  rescheduled: { label: "Rescheduled", color: "#7a68e0" },
};

/**
 * Evaluates all tasks, events, bills, and reminders at `nowMs`.
 * Pure & deterministic so snoozed, active, advance, and missed alerts never duplicate.
 */
export function evaluateAlarms(state: AppState, nowMs = Date.now()): {
  activeAlarms: ActiveAlarmItem[];
  missedAlarms: MissedAlarmItem[];
  advanceAlerts: AdvanceAlertItem[];
} {
  const settings = state.settings.alarms;
  if (!settings?.enabled) {
    return { activeAlarms: [], missedAlarms: [], advanceAlerts: [] };
  }

  const today = todayISO();
  const recentCutoff = addDays(today, -3);
  const activeAlarms: ActiveAlarmItem[] = [];
  const missedAlarms: MissedAlarmItem[] = [];
  const advanceAlerts: AdvanceAlertItem[] = [];

  const checkItem = (params: {
    kind: SchedulableKind;
    refId: string;
    title: string;
    description?: string;
    priority?: Priority;
    date: ISODate;
    time?: string;
    hasClockTime: boolean;
    config: ReminderConfig;
    link: string;
    customDates?: ISODate[];
  }) => {
    const { kind, refId, title, description, priority, date, time, hasClockTime, config, link, customDates } = params;
    if (!config.enabled) return;

    const effectiveTime = time || "09:00";
    const baseKey = occBaseKey(kind, refId, date, hasClockTime ? effectiveTime : undefined);
    const inst = state.alarmStates?.[baseKey];
    const scheduledDate = parseLocalDateTime(date, effectiveTime);
    const scheduledMs = scheduledDate.getTime();
    const scheduledIso = scheduledDate.toISOString();

    // Already finished or explicitly dismissed for this occurrence
    if (inst?.status === "completed" || inst?.status === "dismissed") return;

    // 1. Check active snooze first
    if (inst?.status === "snoozed" && inst.snoozedUntil) {
      const snoozeMs = Date.parse(inst.snoozedUntil);
      if (Number.isFinite(snoozeMs)) {
        if (nowMs >= snoozeMs) {
          activeAlarms.push({
            occKey: baseKey,
            triggerKey: `snooze:${inst.snoozeCount}`,
            kind,
            refId,
            title,
            description,
            priority,
            date,
            time: effectiveTime,
            scheduledAt: scheduledIso,
            scheduledMs,
            triggerAtMs: snoozeMs,
            leadMinutes: Math.max(0, Math.round((scheduledMs - nowMs) / 60_000)),
            isSnoozed: true,
            snoozeCount: inst.snoozeCount,
            config,
            link,
          });
        }
        // While snoozed (waiting or firing), skip original triggers & missed check
        return;
      }
    }

    // 2. Missed alarm detection for timed items whose start time has passed (> 2m past)
    const graceEndMs = scheduledMs + 2 * 60_000;
    if (hasClockTime && config.alarmEnabled && date >= recentCutoff && nowMs > graceEndMs) {
      if (!inst?.missedShown && !inst?.actedAt) {
        missedAlarms.push({
          occKey: baseKey,
          kind,
          refId,
          title,
          description,
          priority,
          date,
          time: effectiveTime,
          scheduledAt: scheduledIso,
          scheduledMs,
          config,
          link,
        });
      }
      return;
    }

    // 3. Active alarm window (e.g. 2 minutes before scheduled time through +2m grace)
    if (hasClockTime && config.alarmEnabled) {
      const lead = Math.max(0, config.alarmLeadMinutes);
      const alarmTriggerKey = `alarm:${lead}`;
      const alarmAtMs = scheduledMs - lead * 60_000;
      if (nowMs >= alarmAtMs && nowMs <= graceEndMs && !inst?.firedTriggers?.[alarmTriggerKey] && !inst?.actedAt) {
        activeAlarms.push({
          occKey: baseKey,
          triggerKey: alarmTriggerKey,
          kind,
          refId,
          title,
          description,
          priority,
          date,
          time: effectiveTime,
          scheduledAt: scheduledIso,
          scheduledMs,
          triggerAtMs: alarmAtMs,
          leadMinutes: lead,
          isSnoozed: false,
          snoozeCount: inst?.snoozeCount ?? 0,
          config,
          link,
        });
        return;
      }
    }

    // 4. Advance reminders (non-modal heads-up recorded in Notification Center + toast)
    const minutesList = [...new Set(config.minutesBefore)].sort((a, b) => b - a);
    for (const mins of minutesList) {
      if (hasClockTime && config.alarmEnabled && mins === config.alarmLeadMinutes) continue;
      const tKey = `adv:${mins}`;
      if (inst?.firedTriggers?.[tKey]) continue;
      const triggerAtMs = scheduledMs - mins * 60_000;
      // Fire if we're within [triggerAtMs, scheduledMs] (and not ancient history)
      if (nowMs >= triggerAtMs && nowMs < scheduledMs && date >= recentCutoff) {
        advanceAlerts.push({
          occKey: baseKey,
          triggerKey: tKey,
          kind,
          refId,
          title,
          message: buildAdvanceMessage(kind, title, mins, date, hasClockTime ? effectiveTime : undefined),
          date,
          time: hasClockTime ? effectiveTime : undefined,
          scheduledAt: scheduledIso,
          triggerAtMs,
          leadMinutes: mins,
          config,
          link,
        });
      }
    }

    // 5. Custom dates for reminders
    if (customDates?.length) {
      for (const cd of customDates) {
        if (cd < recentCutoff || cd > date) continue;
        const tKey = `custom:${cd}`;
        if (inst?.firedTriggers?.[tKey]) continue;
        const triggerAtMs = parseLocalDateTime(cd, "09:00").getTime();
        if (nowMs >= triggerAtMs && nowMs < scheduledMs) {
          advanceAlerts.push({
            occKey: baseKey,
            triggerKey: tKey,
            kind,
            refId,
            title,
            message: `${title} is coming up on ${formatDate(date)}.`,
            date,
            time: hasClockTime ? effectiveTime : undefined,
            scheduledAt: scheduledIso,
            triggerAtMs,
            leadMinutes: Math.max(0, Math.round((scheduledMs - triggerAtMs) / 60_000)),
            config,
            link,
          });
        }
      }
    }
  };

  for (const t of state.tasks) {
    if (t.completed || !t.dueDate) continue;
    checkItem({
      kind: "task",
      refId: t.id,
      title: t.title,
      description: t.description,
      priority: t.priority,
      date: t.dueDate,
      time: t.dueTime,
      hasClockTime: !!t.dueTime,
      config: resolveTaskReminder(t, settings),
      link: "/tasks",
    });
  }

  for (const e of state.events) {
    checkItem({
      kind: "event",
      refId: e.id,
      title: e.title,
      description: [e.location, e.notes].filter(Boolean).join(" · ") || undefined,
      date: e.date,
      time: e.allDay ? undefined : e.startTime,
      hasClockTime: !e.allDay && !!e.startTime,
      config: resolveEventReminder(e, settings),
      link: "/calendar",
    });
  }

  for (const b of state.bills) {
    if (b.paidAt) continue;
    checkItem({
      kind: "bill",
      refId: b.id,
      title: b.name,
      description: b.notes,
      date: b.dueDate,
      time: b.dueTime,
      hasClockTime: !!b.dueTime,
      config: resolveBillReminder(b, settings),
      link: "/money?tab=bills",
    });
  }

  for (const r of state.reminders) {
    if (r.done) continue;
    checkItem({
      kind: "reminder",
      refId: r.id,
      title: r.title,
      description: r.notes,
      date: r.date,
      time: r.time,
      hasClockTime: !!r.time,
      config: resolveReminderConfig(r, settings),
      link: "/calendar?view=reminders",
      customDates: r.customDates,
    });
  }

  activeAlarms.sort((a, b) => a.scheduledMs - b.scheduledMs);
  missedAlarms.sort((a, b) => b.scheduledMs - a.scheduledMs);
  advanceAlerts.sort((a, b) => a.triggerAtMs - b.triggerAtMs);

  return { activeAlarms, missedAlarms, advanceAlerts };
}

export function buildTestAlarm(tone: AlarmTone, volume: number, preset: AlarmPreset): ActiveAlarmItem {
  const now = Date.now();
  const scheduledMs = now + 2 * 60_000;
  const d = new Date(scheduledMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const isoDate = fromISO(todayISO());
  void isoDate;
  return {
    occKey: `test:${now}`,
    triggerKey: "test",
    kind: "task",
    refId: "test",
    title: "Study for exam",
    description: "Starts in 2 minutes. Prepare your things and get ready!",
    priority: "high",
    date: todayISO(),
    time: `${hh}:${mm}`,
    scheduledAt: d.toISOString(),
    scheduledMs,
    triggerAtMs: now,
    leadMinutes: 2,
    isSnoozed: false,
    snoozeCount: 0,
    config: {
      enabled: true,
      minutesBefore: [2],
      alarmEnabled: true,
      alarmLeadMinutes: 2,
      preset,
      soundEnabled: preset !== "gentle",
      sound: tone,
      volume,
      snoozeMinutes: 5,
      repeatAlarm: preset === "persistent",
    },
    link: "/tasks",
  };
}
