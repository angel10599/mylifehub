import { useSyncExternalStore } from "react";
import { addDays, addMonths, addYears, todayISO, type ISODate } from "../lib/date";
import { setCurrency, uid } from "../lib/format";
import { DEFAULT_WIDGETS, emptyState, seedState } from "./mock";
import { MAX_STICKERS, STICKERS_BY_ID } from "./stickers";
import type {
  AlarmEventStatus,
  AlarmHistoryEntry,
  AlarmInstanceState,
  AlarmSettings,
  AppNotification,
  AppState,
  Bill,
  Recurrence,
  SavingsGoal,
  Settings,
  Task,
  Theme,
  WidgetId,
} from "./types";

/**
 * A tiny external store. Everything lives in one serialisable object that is
 * persisted to localStorage. Swapping this for API calls later only means
 * replacing the bodies of the action functions below.
 */

const KEY = "daydream:v1";
type Listener = () => void;
const listeners = new Set<Listener>();

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppState;
      const base = emptyState();
      // Merge with defaults so new fields added later never break old saves
      const merged: AppState = {
        ...base,
        ...parsed,
        settings: { ...base.settings, ...parsed.settings, dashboard: { ...base.settings.dashboard, ...parsed.settings?.dashboard } },
        themes: { ...base.themes, ...parsed.themes },
      };
      merged.settings.notifPrefs = { ...base.settings.notifPrefs, ...parsed.settings?.notifPrefs };
      merged.settings.alarms = { ...base.settings.alarms, ...parsed.settings?.alarms };
      const rawDecor = { ...base.settings.stickerDecor, ...parsed.settings?.stickerDecor };
      const cleanSelected = [...new Set((rawDecor.selected ?? []).map((id) => id.replace(/^CAT\/(.+)\.jpe?g$/i, "CAT/$1.png")))]
        .filter((id) => STICKERS_BY_ID.has(id))
        .slice(0, MAX_STICKERS);
      merged.settings.stickerDecor = {
        selected: cleanSelected,
        seed: typeof rawDecor.seed === "number" ? rawDecor.seed : base.settings.stickerDecor.seed,
        scattered: Boolean(rawDecor.scattered),
      };
      merged.alarmStates = merged.alarmStates ?? {};
      merged.alarmHistory = merged.alarmHistory ?? [];
      merged.settings.dashboard = migrateLayout(merged.settings.dashboard);
      merged.storedNotifs = (merged.storedNotifs ?? []).map((n) => ({ ...n, link: migrateLink(n.link) }));
      return merged;
    }
  } catch {
    /* corrupted storage — fall back to sample data */
  }
  return seedState();
}

/** Widget ids renamed when Home was reorganized; keeps a user's saved order. */
const RENAMED_WIDGETS: Record<string, WidgetId> = { finance: "money", upcoming: "week" };
function migrateLayout(d: Settings["dashboard"]): Settings["dashboard"] {
  const valid = new Set<string>(DEFAULT_WIDGETS);
  const fix = (ids: string[]) => [...new Set(ids.map((id) => RENAMED_WIDGETS[id] ?? id).filter((id) => valid.has(id)))] as WidgetId[];
  const order = fix(d.order ?? []);
  for (const w of DEFAULT_WIDGETS) if (!order.includes(w)) order.push(w);
  return { order, hidden: fix(d.hidden ?? []) };
}

/** Maps links saved before the navigation was consolidated to their new homes. */
export function migrateLink(link: string): string {
  const map: [RegExp, string][] = [
    [/^\/savings/, "/plans?tab=savings"],
    [/^\/wishlist/, "/plans?tab=wishlist"],
    [/^\/goals\/(.+)$/, "/plans/goals/$1"],
    [/^\/goals$/, "/plans?tab=goals"],
    [/^\/bills/, "/money?tab=bills"],
    [/^\/reminders/, "/calendar?tab=reminders"],
  ];
  for (const [re, to] of map) if (re.test(link)) return link.replace(re, to);
  return link;
}

let state: AppState = rollover(load());
setCurrency(state.settings.currency);

let saveTimer: number | undefined;
let storageError: string | null = null;
function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      storageError = null;
    } catch {
      storageError = "Your browser storage is full. Try removing large uploaded images.";
    }
  }, 150);
}
persist();

export function getStorageError() {
  return storageError;
}

function emit() {
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

export function setState(update: (s: AppState) => AppState) {
  state = update(state);
  persist();
  emit();
}

export function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}

/* ------------------------------------------------------------------ */
/* Generic collection helpers                                          */
/* ------------------------------------------------------------------ */

type Collections = {
  [K in keyof AppState]: AppState[K] extends Array<{ id: string }> ? K : never;
}[keyof AppState];
type ItemOf<K extends Collections> = AppState[K] extends Array<infer T> ? T : never;

export function upsert<K extends Collections>(key: K, item: ItemOf<K>) {
  setState((s) => {
    const list = s[key] as unknown as Array<{ id: string }>;
    const it = item as unknown as { id: string };
    const exists = list.some((x) => x.id === it.id);
    const next = exists ? list.map((x) => (x.id === it.id ? it : x)) : [it, ...list];
    return { ...s, [key]: next };
  });
}

export function remove<K extends Collections>(key: K, id: string) {
  setState((s) => ({ ...s, [key]: (s[key] as unknown as Array<{ id: string }>).filter((x) => x.id !== id) }));
}

export function patch<K extends Collections>(key: K, id: string, changes: Partial<ItemOf<K>>) {
  setState((s) => ({
    ...s,
    [key]: (s[key] as unknown as Array<{ id: string }>).map((x) => (x.id === id ? { ...x, ...changes } : x)),
  }));
}

/* ------------------------------------------------------------------ */
/* Domain actions                                                      */
/* ------------------------------------------------------------------ */

export function nextDate(date: ISODate, rec: Recurrence | Bill["frequency"]): ISODate {
  switch (rec) {
    case "daily":
      return addDays(date, 1);
    case "weekly":
      return addDays(date, 7);
    case "monthly":
      return addMonths(date, 1);
    case "quarterly":
      return addMonths(date, 3);
    case "yearly":
      return addYears(date, 1);
    default:
      return date;
  }
}

/** Toggle a task. Completing a recurring task schedules its next occurrence. */
export function toggleTask(id: string): { spawned?: Task } {
  let spawned: Task | undefined;
  setState((s) => {
    const task = s.tasks.find((t) => t.id === id);
    if (!task) return s;
    let tasks = s.tasks;
    let alarmStates = s.alarmStates;
    let alarmHistory = s.alarmHistory;
    if (!task.completed) {
      const nowIso = new Date().toISOString();
      const updated: Task = { ...task, completed: true, completedAt: nowIso };
      if (task.recurring !== "none" && task.dueDate) {
        spawned = {
          ...task,
          id: uid("t_"),
          completed: false,
          completedAt: undefined,
          spawnedId: undefined,
          dueDate: nextDate(task.dueDate, task.recurring),
          createdAt: nowIso,
        };
        updated.spawnedId = spawned.id;
      }
      tasks = tasks.map((t) => (t.id === id ? updated : t));
      if (spawned) tasks = [...tasks, spawned];

      if (task.dueDate) {
        const occKey = `task:${task.id}:${task.dueDate}:${task.dueTime || "allday"}`;
        const prevInst = alarmStates[occKey];
        if (prevInst || task.dueTime) {
          alarmStates = {
            ...alarmStates,
            [occKey]: {
              key: occKey,
              status: "completed",
              snoozeCount: prevInst?.snoozeCount ?? 0,
              firedTriggers: prevInst?.firedTriggers ?? {},
              missedShown: true,
              actedAt: nowIso,
            },
          };
          alarmHistory = [
            {
              id: uid("ah_"),
              occKey,
              kind: "task" as const,
              refId: task.id,
              title: task.title,
              scheduledAt: `${task.dueDate}T${task.dueTime || "09:00"}:00`,
              status: "completed" as const,
              message: spawned ? `Completed! Next occurrence scheduled for ${spawned.dueDate}.` : "Completed!",
              at: nowIso,
              link: "/tasks",
            },
            ...alarmHistory,
          ].slice(0, 80);
        }
      }
    } else {
      // Un-completing removes the occurrence we created, if it's still untouched
      tasks = tasks
        .filter((t) => !(task.spawnedId && t.id === task.spawnedId && !t.completed))
        .map((t) => (t.id === id ? { ...t, completed: false, completedAt: undefined, spawnedId: undefined } : t));
    }
    return { ...s, tasks, alarmStates, alarmHistory };
  });
  return { spawned };
}

export function savedAmount(g: SavingsGoal) {
  return g.history.reduce((sum, e) => sum + e.amount, 0);
}

/** Adds a contribution (or a negative correction) and records milestone notifications. */
export function addContribution(goalId: string, amount: number, note?: string, date: ISODate = todayISO()) {
  let crossed: number | null = null;
  setState((s) => {
    const goal = s.savings.find((g) => g.id === goalId);
    if (!goal) return s;
    const before = savedAmount(goal);
    const after = before + amount;
    const marks = [25, 50, 75, 100];
    for (const mk of marks) {
      const v = (goal.target * mk) / 100;
      if (before < v && after >= v) crossed = mk;
    }
    const updated: SavingsGoal = {
      ...goal,
      history: [...goal.history, { id: uid("se_"), date, amount, note }],
      achieved: after >= goal.target ? true : goal.achieved && after >= goal.target,
    };
    let storedNotifs = s.storedNotifs;
    if (crossed) {
      const n: AppNotification = {
        id: uid("ns_"),
        kind: "savings",
        title: crossed === 100 ? `${goal.name} is fully funded` : `${goal.name} reached ${crossed}%`,
        body: crossed === 100 ? "You reached your savings target." : "Another milestone on the way to your goal.",
        at: new Date().toISOString(),
        link: "/plans?tab=savings",
      };
      storedNotifs = [n, ...storedNotifs].slice(0, 40);
    }
    return { ...s, savings: s.savings.map((g) => (g.id === goalId ? updated : g)), storedNotifs };
  });
  return crossed as number | null;
}

export function removeContribution(goalId: string, entryId: string) {
  setState((s) => ({
    ...s,
    savings: s.savings.map((g) => {
      if (g.id !== goalId) return g;
      const history = g.history.filter((e) => e.id !== entryId);
      const total = history.reduce((a, e) => a + e.amount, 0);
      return { ...g, history, achieved: g.achieved && total >= g.target };
    }),
  }));
}

export function payBill(id: string, amount?: number, paidOn: ISODate = todayISO()) {
  setState((s) => ({
    ...s,
    bills: s.bills.map((b) =>
      b.id === id
        ? { ...b, paidAt: paidOn, history: [...b.history, { id: uid("bp_"), paidOn, amount: amount ?? b.amount, forDue: b.dueDate }] }
        : b,
    ),
  }));
}

/** Reopen a bill marked as paid by mistake. Removes the payment for the current cycle. */
export function reopenBill(id: string) {
  setState((s) => ({
    ...s,
    bills: s.bills.map((b) =>
      b.id === id ? { ...b, paidAt: undefined, history: b.history.filter((h) => h.forDue !== b.dueDate) } : b,
    ),
  }));
}

/**
 * Moves paid recurring bills to their next cycle once the paid cycle's due
 * date has passed, and moves repeating reminders forward.
 */
export function rollover(s: AppState): AppState {
  const today = todayISO();
  const bills = s.bills.map((b) => {
    if (!b.paidAt || b.frequency === "once") return b;
    let due = b.dueDate;
    if (due >= today) return b;
    while (due < today) due = nextDate(due, b.frequency);
    return { ...b, dueDate: due, paidAt: undefined };
  });
  const reminders = s.reminders.map((r) => {
    if (r.repeat === "none" || r.date >= today) return r;
    let date = r.date;
    while (date < today) date = r.repeat === "yearly" ? addYears(date, 1) : addMonths(date, 1);
    return { ...r, date, done: false };
  });
  return { ...s, bills, reminders, lastOpened: today };
}

export function runRollover() {
  setState(rollover);
}

export function updateSettings(changes: Partial<Settings>) {
  if (changes.currency) setCurrency(changes.currency);
  setState((s) => ({ ...s, settings: { ...s.settings, ...changes } }));
}

export function updateAlarmSettings(changes: Partial<AlarmSettings>) {
  setState((s) => ({ ...s, settings: { ...s.settings, alarms: { ...s.settings.alarms, ...changes } } }));
}

/* Alarms & reminder history */
export function recordAlarmEvent(params: {
  occKey: string;
  triggerKey?: string;
  kind: AlarmHistoryEntry["kind"];
  refId: string;
  title: string;
  scheduledAt: string;
  status: AlarmEventStatus;
  message: string;
  link: string;
  snoozedUntil?: string;
  incrementSnooze?: boolean;
  markActed?: boolean;
  markMissedShown?: boolean;
  skipHistory?: boolean;
}) {
  setState((s) => {
    const prev: AlarmInstanceState = s.alarmStates[params.occKey] ?? {
      key: params.occKey,
      status: params.status,
      snoozeCount: 0,
      firedTriggers: {},
    };
    const firedTriggers = { ...prev.firedTriggers };
    if (params.triggerKey) firedTriggers[params.triggerKey] = true;

    const nextInst: AlarmInstanceState = {
      ...prev,
      status: params.status,
      snoozedUntil: params.snoozedUntil ?? (params.status === "snoozed" ? prev.snoozedUntil : undefined),
      snoozeCount: params.incrementSnooze ? prev.snoozeCount + 1 : prev.snoozeCount,
      firedTriggers,
      missedShown: params.markMissedShown ? true : prev.missedShown,
      actedAt: params.markActed ? new Date().toISOString() : prev.actedAt,
    };

    let alarmHistory = s.alarmHistory;
    if (!params.skipHistory) {
      const entry: AlarmHistoryEntry = {
        id: uid("ah_"),
        occKey: params.occKey,
        kind: params.kind,
        refId: params.refId,
        title: params.title,
        scheduledAt: params.scheduledAt,
        status: params.status,
        message: params.message,
        at: new Date().toISOString(),
        link: params.link,
      };
      alarmHistory = [entry, ...alarmHistory].slice(0, 80);
    }

    return {
      ...s,
      alarmStates: { ...s.alarmStates, [params.occKey]: nextInst },
      alarmHistory,
    };
  });
}

export function clearAlarmHistory() {
  setState((s) => ({ ...s, alarmHistory: [] }));
}

/**
 * Reschedules a single occurrence of a task, event, bill, or reminder.
 * For recurring tasks, splits off a one-off rescheduled task if the user asks to
 * move only this occurrence without changing future recurrences.
 */
export function rescheduleScheduledItem(params: {
  kind: AlarmHistoryEntry["kind"];
  refId: string;
  occKey: string;
  newDate: ISODate;
  newTime?: string;
  onlyThisOccurrence?: boolean;
}) {
  const { kind, refId, occKey, newDate, newTime, onlyThisOccurrence } = params;
  setState((s) => {
    let title = "";
    let link = "/";
    let tasks = s.tasks;
    let events = s.events;
    let bills = s.bills;
    let reminders = s.reminders;

    if (kind === "task") {
      link = "/tasks";
      const t = s.tasks.find((x) => x.id === refId);
      if (t) {
        title = t.title;
        if (t.recurring !== "none" && onlyThisOccurrence && t.dueDate) {
          // Move this one-off occurrence to a detached task and advance the recurring series
          const detached: Task = {
            ...t,
            id: uid("t_"),
            recurring: "none",
            dueDate: newDate,
            dueTime: newTime ?? t.dueTime,
            createdAt: new Date().toISOString(),
          };
          const advanced: Task = {
            ...t,
            dueDate: nextDate(t.dueDate, t.recurring),
          };
          tasks = [detached, ...s.tasks.map((x) => (x.id === refId ? advanced : x))];
        } else {
          tasks = s.tasks.map((x) => (x.id === refId ? { ...x, dueDate: newDate, dueTime: newTime ?? x.dueTime } : x));
        }
      }
    } else if (kind === "event") {
      link = "/calendar";
      const e = s.events.find((x) => x.id === refId);
      if (e) {
        title = e.title;
        events = s.events.map((x) => (x.id === refId ? { ...x, date: newDate, startTime: newTime ?? x.startTime, allDay: newTime ? false : x.allDay } : x));
      }
    } else if (kind === "bill") {
      link = "/money?tab=bills";
      const b = s.bills.find((x) => x.id === refId);
      if (b) {
        title = b.name;
        bills = s.bills.map((x) => (x.id === refId ? { ...x, dueDate: newDate, dueTime: newTime ?? x.dueTime } : x));
      }
    } else if (kind === "reminder") {
      link = "/calendar?tab=reminders";
      const r = s.reminders.find((x) => x.id === refId);
      if (r) {
        title = r.title;
        reminders = s.reminders.map((x) => (x.id === refId ? { ...x, date: newDate, time: newTime ?? x.time } : x));
      }
    }

    const prev = s.alarmStates[occKey] ?? { key: occKey, status: "rescheduled" as const, snoozeCount: 0, firedTriggers: {} };
    const entry: AlarmHistoryEntry = {
      id: uid("ah_"),
      occKey,
      kind,
      refId,
      title: title || "Scheduled item",
      scheduledAt: `${newDate}T${newTime ?? "09:00"}:00`,
      status: "rescheduled",
      message: `Rescheduled to ${newDate}${newTime ? ` at ${newTime}` : ""}.`,
      at: new Date().toISOString(),
      link,
    };

    return {
      ...s,
      tasks,
      events,
      bills,
      reminders,
      alarmStates: { ...s.alarmStates, [occKey]: { ...prev, status: "rescheduled", snoozedUntil: undefined, actedAt: new Date().toISOString(), missedShown: true } },
      alarmHistory: [entry, ...s.alarmHistory].slice(0, 80),
    };
  });
}

/* Themes */
export function setActiveTheme(id: string) {
  setState((s) => ({ ...s, themes: { ...s.themes, activeId: id } }));
}
export function saveCustomTheme(theme: Theme) {
  setState((s) => {
    const exists = s.themes.custom.some((t) => t.id === theme.id);
    const custom = exists ? s.themes.custom.map((t) => (t.id === theme.id ? theme : t)) : [...s.themes.custom, theme];
    return { ...s, themes: { ...s.themes, custom } };
  });
}
export function deleteCustomTheme(id: string) {
  setState((s) => ({
    ...s,
    themes: {
      activeId: s.themes.activeId === id ? "dreamy-blossom" : s.themes.activeId,
      custom: s.themes.custom.filter((t) => t.id !== id),
    },
  }));
}

/* Notifications */
export function markNotifRead(ids: string[]) {
  setState((s) => {
    const notifRead = { ...s.notifRead };
    ids.forEach((id) => (notifRead[id] = true));
    return { ...s, notifRead };
  });
}
export function clearNotifs(ids: string[]) {
  setState((s) => {
    const notifCleared = { ...s.notifCleared };
    ids.forEach((id) => (notifCleared[id] = true));
    return { ...s, notifCleared, storedNotifs: s.storedNotifs.filter((n) => !ids.includes(n.id)) };
  });
}
export function markToasted(ids: string[]) {
  setState((s) => {
    const notifToasted = { ...s.notifToasted };
    ids.forEach((id) => (notifToasted[id] = true));
    return { ...s, notifToasted };
  });
}

/* Data management */
export function resetToSample() {
  const keepThemes = state.themes;
  const keepSettings = state.settings;
  setState(() => ({ ...seedState(), themes: keepThemes, settings: keepSettings }));
}
export function clearAllData() {
  const keepThemes = state.themes;
  const keepSettings = state.settings;
  setState(() => ({ ...emptyState(), themes: keepThemes, settings: keepSettings }));
}
export function exportData() {
  return JSON.stringify(state, null, 2);
}
export function importData(json: string): string | null {
  try {
    const parsed = JSON.parse(json) as Partial<AppState>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.tasks)) return "That file doesn't look like a MyLifeHub backup.";
    const base = emptyState();
    setState(() =>
      rollover({
        ...base,
        ...parsed,
        settings: { ...base.settings, ...parsed.settings },
        themes: { ...base.themes, ...parsed.themes },
      } as AppState),
    );
    if (parsed.settings?.currency) setCurrency(parsed.settings.currency);
    return null;
  } catch {
    return "That file couldn't be read. Choose a .json backup exported from MyLifeHub.";
  }
}
