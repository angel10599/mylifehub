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
  isMainAlarm: boolean;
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

export type LegacyReminderInput = Partial<ReminderConfig> & {
  alarmEnabled?: boolean;
  alarmLeadMinutes?: number;
};

function cleanMinutesList(list: unknown): number[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0).map((x) => Math.round(x)))].sort(
    (a, b) => b - a,
  );
}

export function defaultReminderConfig(settings: AlarmSettings, overrides?: Partial<ReminderConfig>): ReminderConfig {
  const preset = overrides?.preset ?? settings.defaultPreset;
  const p = REMINDER_PRESETS[preset];
  return {
    enabled: true,
    minutesBefore: [],
    preset,
    soundEnabled: overrides?.soundEnabled ?? (settings.soundEnabled && p.soundEnabled),
    sound: overrides?.sound ?? settings.defaultTone,
    volume: overrides?.volume ?? settings.volume,
    snoozeMinutes: overrides?.snoozeMinutes ?? settings.defaultSnoozeMinutes,
    repeatAlarm: overrides?.repeatAlarm ?? p.repeatAlarm,
    ...overrides,
  };
}

/**
 * Normalizes a persisted ReminderConfig and safely migrates legacy configs that stored
 * the redundant `alarmEnabled` / `alarmLeadMinutes` toggle fields.
 */
export function migrateReminderConfig(raw: LegacyReminderInput | undefined, settings: AlarmSettings): ReminderConfig {
  const base = defaultReminderConfig(settings);
  if (!raw || typeof raw !== "object") return base;

  const preset: AlarmPreset =
    raw.preset === "gentle" || raw.preset === "standard" || raw.preset === "persistent" ? raw.preset : base.preset;
  const mins = cleanMinutesList(raw.minutesBefore);

  // If an older record enabled a custom non-default alarm lead time (>0 and !=2), preserve it
  // in Advance Reminder Schedule without adding the redundant 2-minute toggle back.
  if (
    raw.alarmEnabled === true &&
    typeof raw.alarmLeadMinutes === "number" &&
    Number.isFinite(raw.alarmLeadMinutes) &&
    raw.alarmLeadMinutes > 0 &&
    raw.alarmLeadMinutes !== 2
  ) {
    const rounded = Math.round(raw.alarmLeadMinutes);
    if (!mins.includes(rounded)) {
      mins.push(rounded);
      mins.sort((a, b) => b - a);
    }
  }

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : base.enabled,
    minutesBefore: mins,
    preset,
    soundEnabled: typeof raw.soundEnabled === "boolean" ? raw.soundEnabled : base.soundEnabled,
    sound: raw.sound ?? base.sound,
    volume: typeof raw.volume === "number" && Number.isFinite(raw.volume) ? raw.volume : base.volume,
    snoozeMinutes:
      typeof raw.snoozeMinutes === "number" && Number.isFinite(raw.snoozeMinutes) && raw.snoozeMinutes >= 1
        ? raw.snoozeMinutes
        : base.snoozeMinutes,
    repeatAlarm: typeof raw.repeatAlarm === "boolean" ? raw.repeatAlarm : base.repeatAlarm,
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
  if (t.reminder) return migrateReminderConfig(t.reminder as LegacyReminderInput, settings);
  if (t.dueDate && t.dueTime) {
    return defaultReminderConfig(settings, {
      enabled: true,
      minutesBefore: [],
    });
  }
  return defaultReminderConfig(settings, {
    enabled: false,
    minutesBefore: [],
  });
}

export function resolveEventReminder(e: CalendarEvent, settings: AlarmSettings): ReminderConfig {
  if (e.reminder) return migrateReminderConfig(e.reminder as LegacyReminderInput, settings);
  if (!e.allDay && e.startTime) {
    return defaultReminderConfig(settings, {
      enabled: true,
      minutesBefore: [15],
    });
  }
  return defaultReminderConfig(settings, {
    enabled: false,
    minutesBefore: [],
  });
}

export function resolveBillReminder(b: Bill, settings: AlarmSettings): ReminderConfig {
  if (b.reminder) return migrateReminderConfig(b.reminder as LegacyReminderInput, settings);
  const mins = b.offsets.map((d) => d * 1440);
  return defaultReminderConfig(settings, {
    enabled: mins.length > 0 || !!b.dueTime,
    minutesBefore: cleanMinutesList(mins),
  });
}

export function resolveReminderConfig(r: Reminder, settings: AlarmSettings): ReminderConfig {
  if (r.reminder) return migrateReminderConfig(r.reminder as LegacyReminderInput, settings);
  const mins = r.offsets.map((d) => d * 1440);
  if (r.time) mins.push(60);
  return defaultReminderConfig(settings, {
    enabled: mins.length > 0 || r.customDates.length > 0 || !!r.time,
    minutesBefore: cleanMinutesList(mins),
  });
}

export function formatShortOffset(minutes: number): string {
  if (minutes <= 0) return "0m";
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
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
  missed: { label: "Missed", color: "var(--c-danger)" },
  dismissed: { label: "Dismissed", color: "#9a93b0" },
  completed: { label: "Completed", color: "var(--c-success)" },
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

    // Already completed for this occurrence
    if (inst?.status === "completed") return;

    // 1. Check active snooze first
    if (inst?.status === "snoozed" && inst.snoozedUntil) {
      const snoozeMs = Date.parse(inst.snoozedUntil);
      if (Number.isFinite(snoozeMs)) {
        const snoozedForMain = inst.snoozedIsMain ?? true;
        // If an advance alarm was snoozed past the exact scheduled time and the main alarm hasn't
        // been stopped/triggered yet, let the main alarm take over cleanly at scheduledMs.
        const mainShouldOverrideAdvanceSnooze =
          hasClockTime &&
          !snoozedForMain &&
          nowMs >= scheduledMs &&
          !inst.firedTriggers?.["main"] &&
          !inst.firedTriggers?.["main_stopped"];

        if (!mainShouldOverrideAdvanceSnooze) {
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
              isMainAlarm: snoozedForMain,
              isSnoozed: true,
              snoozeCount: inst.snoozeCount,
              config,
              link,
            });
          }
          return;
        }
      }
    }

    // 2. Timed items: Advance alarms come from Advance Reminder Schedule (`minutesBefore`);
    // Main alarm triggers at exact scheduled time and stays active until manually stopped/completed.
    if (hasClockTime) {
      const graceEndMs = scheduledMs + 2 * 60_000;

      if (nowMs >= scheduledMs) {
        const mainStopped =
          inst?.status === "dismissed" || Boolean(inst?.firedTriggers?.["main_stopped"]);
        if (mainStopped) return;

        // Keep ringing indefinitely once started (`status === "active"`), or start within grace window.
        if (inst?.status === "active" || (!inst?.firedTriggers?.["main"] && nowMs <= graceEndMs)) {
          activeAlarms.push({
            occKey: baseKey,
            triggerKey: "main",
            kind,
            refId,
            title,
            description,
            priority,
            date,
            time: effectiveTime,
            scheduledAt: scheduledIso,
            scheduledMs,
            triggerAtMs: scheduledMs,
            leadMinutes: 0,
            isMainAlarm: true,
            isSnoozed: false,
            snoozeCount: inst?.snoozeCount ?? 0,
            config,
            link,
          });
          return;
        }

        if (date >= recentCutoff && nowMs > graceEndMs && !inst?.firedTriggers?.["main"] && !inst?.missedShown && !inst?.actedAt) {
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

      // Before scheduled time: keep an already-ringing advance or snoozed trigger active until
      // dismissed/snoozed/completed (or until scheduledMs hits and upgrades to `main`).
      if (inst?.status === "active" && inst.activeTriggerKey && inst.activeTriggerKey !== "main") {
        const isSnooze = inst.activeTriggerKey.startsWith("snooze:");
        const leadMins = inst.activeTriggerKey.startsWith("adv:")
          ? Number(inst.activeTriggerKey.slice(4)) || Math.max(0, Math.round((scheduledMs - nowMs) / 60_000))
          : Math.max(0, Math.round((scheduledMs - nowMs) / 60_000));
        activeAlarms.push({
          occKey: baseKey,
          triggerKey: inst.activeTriggerKey,
          kind,
          refId,
          title,
          description,
          priority,
          date,
          time: effectiveTime,
          scheduledAt: scheduledIso,
          scheduledMs,
          triggerAtMs: isSnooze ? nowMs : scheduledMs - leadMins * 60_000,
          leadMinutes: leadMins,
          isMainAlarm: false,
          isSnoozed: isSnooze,
          snoozeCount: inst.snoozeCount ?? 0,
          config,
          link,
        });
        return;
      }

      // Otherwise check un-fired advance reminders strictly from `config.minutesBefore`.
      const minutesAsc = [...new Set(config.minutesBefore.filter((m) => Number.isFinite(m) && m > 0))].sort((a, b) => a - b);
      for (const mins of minutesAsc) {
        const tKey = `adv:${mins}`;
        if (inst?.firedTriggers?.[tKey]) continue;
        const triggerAtMs = scheduledMs - mins * 60_000;
        if (nowMs >= triggerAtMs && nowMs < scheduledMs && date >= recentCutoff) {
          activeAlarms.push({
            occKey: baseKey,
            triggerKey: tKey,
            kind,
            refId,
            title,
            description,
            priority,
            date,
            time: effectiveTime,
            scheduledAt: scheduledIso,
            scheduledMs,
            triggerAtMs,
            leadMinutes: mins,
            isMainAlarm: false,
            isSnoozed: false,
            snoozeCount: inst?.snoozeCount ?? 0,
            config,
            link,
          });
          return;
        }
      }
      return;
    }

    // 3. Untimed items (all-day events / reminders without a clock time): heads-up alerts
    const minutesList = [...new Set(config.minutesBefore.filter((m) => Number.isFinite(m) && m >= 0))].sort((a, b) => b - a);
    for (const mins of minutesList) {
      const tKey = `adv:${mins}`;
      if (inst?.firedTriggers?.[tKey]) continue;
      const triggerAtMs = scheduledMs - mins * 60_000;
      if (nowMs >= triggerAtMs && nowMs < scheduledMs + 86_400_000 && date >= recentCutoff) {
        advanceAlerts.push({
          occKey: baseKey,
          triggerKey: tKey,
          kind,
          refId,
          title,
          message: buildAdvanceMessage(kind, title, mins, date, undefined),
          date,
          time: undefined,
          scheduledAt: scheduledIso,
          triggerAtMs,
          leadMinutes: mins,
          config,
          link,
        });
      }
    }

    // 4. Custom dates for untimed reminders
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
            time: undefined,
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
      link: `/tasks?type=events&event=${e.id}`,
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
      link: "/tasks?type=tasks&tab=upcoming",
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
  const scheduledMs = now;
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
    description: "Scheduled time has arrived. This alarm keeps ringing until stopped or completed.",
    priority: "high",
    date: todayISO(),
    time: `${hh}:${mm}`,
    scheduledAt: d.toISOString(),
    scheduledMs,
    triggerAtMs: now,
    leadMinutes: 0,
    isMainAlarm: true,
    isSnoozed: false,
    snoozeCount: 0,
    config: {
      enabled: true,
      minutesBefore: [10],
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
