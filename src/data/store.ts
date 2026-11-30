import type { User } from "firebase/auth";
import { useSyncExternalStore } from "react";
import { addDays, addMonths, addYears, todayISO, type ISODate } from "../lib/date";
import { setCurrency, uid } from "../lib/format";
import { defaultAnnouncements } from "./announcements";
import {
  DOMAIN_COLLECTIONS,
  fetchUserWorkspace,
  saveUserOnboarding,
  syncUserProfile,
  syncWorkspaceDiff,
  writeFullWorkspace,
} from "./firestoreSync";
import { DEFAULT_WIDGETS, emptyState, seedState } from "./mock";
import {
  buildSettingsFromOnboarding,
  createInitialOnboardingProfile,
  loadOnboardingDraft,
  mergeOnboardingProfiles,
  saveOnboardingDraft,
} from "./onboarding";
import { MAX_STICKERS, STICKERS_BY_ID } from "./stickers";
import type {
  AlarmEventStatus,
  AlarmHistoryEntry,
  AlarmInstanceState,
  AlarmSettings,
  AppNotification,
  AppState,
  Bill,
  OnboardingProfile,
  Recurrence,
  SavingsGoal,
  Settings,
  Task,
  Theme,
  WidgetId,
} from "./types";

/**
 * Central application store.
 * - Pre-login / legacy local data lives in `localStorage` under `daydream:v1` and is NEVER deleted or overwritten.
 * - Authenticated users sync to their own Firestore workspace (`users/{uid}/...`) with an isolated local cache (`mylifehub:cache:{uid}`).
 */

const LEGACY_KEY = "daydream:v1";
const MIGRATED_OWNER_KEY = "mylifehub:migratedOwner";
const LAST_THEME_KEY = "mylifehub:lastTheme";
const userCacheKey = (userId: string) => `mylifehub:cache:${userId}`;

type Listener = () => void;
const listeners = new Set<Listener>();

function normalizeState(parsed: Partial<AppState> | null | undefined, fallback: () => AppState): AppState {
  if (!parsed || typeof parsed !== "object") return fallback();
  const base = emptyState();
  const merged: AppState = {
    ...base,
    ...parsed,
    settings: {
      ...base.settings,
      ...parsed.settings,
      dashboard: { ...base.settings.dashboard, ...parsed.settings?.dashboard },
    },
    themes: { ...base.themes, ...parsed.themes },
  };
  merged.settings.notifPrefs = { ...base.settings.notifPrefs, ...parsed.settings?.notifPrefs };
  merged.settings.budgetAlerts = parsed.settings?.budgetAlerts ?? base.settings.budgetAlerts ?? true;
  merged.settings.alarms = { ...base.settings.alarms, ...parsed.settings?.alarms };

  const rawDecor = { ...base.settings.stickerDecor, ...parsed.settings?.stickerDecor };
  const cleanSelected = [
    ...new Set(
      (rawDecor.selected ?? []).map((id) =>
        id
          .replace(/^CAT\/(.+)\.jpe?g$/i, "CAT/$1.png")
          .replace(/^chibi_stickers\//i, "CHIBI/"),
      ),
    ),
  ]
    .filter((id) => STICKERS_BY_ID.has(id))
    .slice(0, MAX_STICKERS);

  merged.settings.stickerDecor = {
    selected: cleanSelected,
    seed: typeof rawDecor.seed === "number" ? rawDecor.seed : base.settings.stickerDecor.seed,
  };
  merged.alarmStates = merged.alarmStates ?? {};
  merged.alarmHistory = merged.alarmHistory ?? [];
  merged.announcements =
    Array.isArray(parsed.announcements) && parsed.announcements.length > 0
      ? parsed.announcements
      : defaultAnnouncements();
  merged.announcementRead = merged.announcementRead ?? {};
  merged.settings.dashboard = migrateLayout(merged.settings.dashboard);
  merged.storedNotifs = (merged.storedNotifs ?? []).map((n) => ({ ...n, link: migrateLink(n.link) }));
  return rollover(merged);
}

function readLocalJson(key: string): Partial<AppState> | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Partial<AppState>) : null;
  } catch {
    return null;
  }
}

function loadInitialUnauthenticatedState(): AppState {
  const base = emptyState();
  // Preserve visual theme preferences for the login screen without exposing private records.
  try {
    const savedTheme = localStorage.getItem(LAST_THEME_KEY);
    if (savedTheme) {
      const parsed = JSON.parse(savedTheme) as {
        themes?: AppState["themes"];
        mode?: Settings["mode"];
        motion?: Settings["motion"];
        stickerDecor?: Settings["stickerDecor"];
      };
      if (parsed.themes) base.themes = parsed.themes;
      if (parsed.mode) base.settings.mode = parsed.mode;
      if (parsed.motion) base.settings.motion = parsed.motion;
      if (parsed.stickerDecor) base.settings.stickerDecor = parsed.stickerDecor;
      return normalizeState(base, emptyState);
    }
    const legacy = readLocalJson(LEGACY_KEY);
    if (legacy) {
      if (legacy.themes) base.themes = legacy.themes;
      if (legacy.settings?.mode) base.settings.mode = legacy.settings.mode;
      if (legacy.settings?.motion) base.settings.motion = legacy.settings.motion;
      if (legacy.settings?.stickerDecor) base.settings.stickerDecor = legacy.settings.stickerDecor;
      return normalizeState(base, emptyState);
    }
  } catch {
    /* ignore storage errors */
  }
  return base;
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

let activeUid: string | null = null;
let state: AppState = loadInitialUnauthenticatedState();
let lastSyncedSnapshot: AppState | null = null;
/**
 * True once this user's cloud workspace has been loaded or created. Until then nothing is
 * uploaded: pushing a state that never saw the cloud copy (e.g. after a failed load) would
 * overwrite the user's cloud settings, themes and notes with defaults.
 */
let cloudReady = false;

/** Turns a Firestore error into a message the user can act on. */
function describeCloudError(err: unknown): string {
  const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
  if (code === "permission-denied") {
    return "Cloud sync is blocked by the Firestore security rules. Your changes are saved in this browser for now.";
  }
  if (code === "unavailable" || code === "deadline-exceeded") {
    return "Couldn't reach Cloud Firestore. Your changes are saved in this browser for now.";
  }
  return err instanceof Error && err.message ? err.message : "Could not sync changes to Cloud Firestore.";
}

/** Whether a state holds anything the user made (records or brain-dump notes). */
function hasUserRecords(s: AppState): boolean {
  return DOMAIN_COLLECTIONS.some((col) => s[col].length > 0) || s.captures.length > 0;
}
setCurrency(state.settings.currency);

let saveTimer: number | undefined;
let cloudSyncTimer: number | undefined;
let storageError: string | null = null;
let cloudSyncError: string | null = null;
let syncInFlight: Promise<void> | null = null;

function saveThemeSnapshot(s: AppState) {
  try {
    localStorage.setItem(
      LAST_THEME_KEY,
      JSON.stringify({
        themes: s.themes,
        mode: s.settings.mode,
        motion: s.settings.motion,
        stickerDecor: s.settings.stickerDecor,
      }),
    );
  } catch {
    /* ignore */
  }
}

function persistLocalCache() {
  if (!activeUid) return;
  const uidSnapshot = activeUid;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(userCacheKey(uidSnapshot), JSON.stringify(state));
      saveThemeSnapshot(state);
      storageError = null;
    } catch {
      storageError = "Your browser storage is full. Try removing large uploaded images.";
    }
  }, 150);
}

async function runCloudSyncNow(uidSnapshot: string): Promise<void> {
  if (!uidSnapshot || activeUid !== uidSnapshot || !cloudReady) return;
  const prev = lastSyncedSnapshot;
  const next = state;
  try {
    if (prev) {
      await syncWorkspaceDiff(uidSnapshot, prev, next);
    } else {
      await writeFullWorkspace(uidSnapshot, next, false);
    }
    if (activeUid === uidSnapshot) {
      lastSyncedSnapshot = next;
      cloudSyncError = null;
    }
  } catch (err) {
    cloudSyncError = describeCloudError(err);
  }
}

function scheduleCloudSync() {
  if (!activeUid || !cloudReady) return;
  const uidSnapshot = activeUid;
  window.clearTimeout(cloudSyncTimer);
  cloudSyncTimer = window.setTimeout(() => {
    const job = runCloudSyncNow(uidSnapshot);
    syncInFlight = job;
    void job.finally(() => {
      if (syncInFlight === job) syncInFlight = null;
    });
  }, 350);
}

/** Flushes pending Firestore edits immediately (e.g. before sign-out or page unload). */
export async function flushCloudSync(): Promise<void> {
  window.clearTimeout(cloudSyncTimer);
  if (syncInFlight) {
    try {
      await syncInFlight;
    } catch {
      /* handled in runCloudSyncNow */
    }
  }
  if (activeUid && cloudReady && lastSyncedSnapshot !== state) {
    const uidSnapshot = activeUid;
    await runCloudSyncNow(uidSnapshot);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (activeUid) {
      try {
        localStorage.setItem(userCacheKey(activeUid), JSON.stringify(state));
      } catch {
        /* ignore */
      }
      void flushCloudSync();
    }
  });
}

export function getStorageError() {
  return storageError || cloudSyncError;
}

function emit() {
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

export function setState(update: (s: AppState) => AppState) {
  state = update(state);
  if (activeUid) {
    persistLocalCache();
    scheduleCloudSync();
  }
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
/* Authenticated session hydration & safe legacy migration             */
/* ------------------------------------------------------------------ */

export function hasUnmigratedLegacyData(): boolean {
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (!legacy) return false;
    const owner = localStorage.getItem(MIGRATED_OWNER_KEY);
    return !owner;
  } catch {
    return false;
  }
}

/**
 * Hydrates the store for the signed-in Firebase user:
 * - Loads per-user local cache immediately if available for fast render.
 * - Syncs user profile doc `users/{uid}`.
 * - Fetches authoritative data from Firestore; if this is a brand-new cloud account,
 *   uploads what this user already saved in this browser, or else safely migrates unclaimed
 *   `daydream:v1` localStorage data WITHOUT deleting `daydream:v1`.
 * - If loading fails, nothing is uploaded until a later sign-in loads the cloud copy.
 */
export interface AuthenticatedBindResult {
  onboarding: OnboardingProfile;
  hadExistingWorkspace: boolean;
}

export async function bindAuthenticatedUser(user: User): Promise<AuthenticatedBindResult> {
  const userId = user.uid;
  activeUid = userId;
  cloudReady = false;
  cloudSyncError = null;

  const cached = readLocalJson(userCacheKey(userId));
  if (cached) {
    state = normalizeState(cached, seedState);
    setCurrency(state.settings.currency);
    emit();
  }

  try {
    return await hydrateFromCloud(user, cached !== null && hasUserRecords(state));
  } catch (err) {
    if (activeUid === userId) cloudSyncError = describeCloudError(err);
    throw err;
  }
}

async function hydrateFromCloud(user: User, hasLocalWork: boolean): Promise<AuthenticatedBindResult> {
  const userId = user.uid;
  const [profileRes, remote] = await Promise.all([syncUserProfile(user), fetchUserWorkspace(userId)]);
  const localDraft = loadOnboardingDraft(userId);

  if (remote.exists && remote.rawState) {
    const hydrated = normalizeState(remote.rawState, seedState);
    if (!hydrated.settings.name && user.displayName) {
      hydrated.settings.name = user.displayName.slice(0, 30);
    }
    if (activeUid === userId) {
      state = hydrated;
      lastSyncedSnapshot = hydrated;
      cloudReady = true;
      setCurrency(state.settings.currency);
      try {
        localStorage.setItem(userCacheKey(userId), JSON.stringify(state));
        saveThemeSnapshot(state);
      } catch {
        /* ignore */
      }
      emit();
    }
    const mergedOnboarding =
      mergeOnboardingProfiles(profileRes.onboarding, localDraft) ??
      createInitialOnboardingProfile(hydrated.settings.currency || null);
    saveOnboardingDraft(userId, mergedOnboarding);
    if (
      !profileRes.onboarding ||
      mergedOnboarding.updatedAt > profileRes.onboarding.updatedAt ||
      (mergedOnboarding.completed && !profileRes.onboarding.completed)
    ) {
      void saveUserOnboarding(user, mergedOnboarding).catch(() => {});
    }
    return { onboarding: mergedOnboarding, hadExistingWorkspace: true };
  }

  // Brand-new Firestore workspace. Records this user already saved in this browser (for example
  // while cloud sync was unavailable) are uploaded as they are, never replaced. Otherwise, safely
  // migrate unclaimed pre-login localStorage data if present, or start from the samples.
  const legacyRaw = readLocalJson(LEGACY_KEY);
  const claimedBy = localStorage.getItem(MIGRATED_OWNER_KEY);
  const canMigrateLegacy = Boolean(!hasLocalWork && legacyRaw && (!claimedBy || claimedBy === userId));

  let initial: AppState;
  if (hasLocalWork) {
    initial = { ...state, settings: { ...state.settings } };
  } else if (canMigrateLegacy && legacyRaw) {
    initial = normalizeState(legacyRaw, seedState);
  } else {
    initial = seedState();
  }

  if (!initial.settings.name && user.displayName) {
    initial.settings.name = user.displayName.slice(0, 30);
  }

  if (activeUid === userId) {
    state = initial;
    setCurrency(state.settings.currency);
    emit();
  }

  await writeFullWorkspace(userId, initial, canMigrateLegacy);
  if (activeUid === userId) {
    lastSyncedSnapshot = initial;
    cloudReady = true;
    if (state !== initial) scheduleCloudSync();
    try {
      if (canMigrateLegacy) {
        localStorage.setItem(MIGRATED_OWNER_KEY, userId);
      }
      localStorage.setItem(userCacheKey(userId), JSON.stringify(state));
      saveThemeSnapshot(state);
    } catch {
      /* ignore */
    }
  }

  const mergedOnboarding =
    mergeOnboardingProfiles(profileRes.onboarding, localDraft) ??
    createInitialOnboardingProfile(initial.settings.currency || null);
  saveOnboardingDraft(userId, mergedOnboarding);
  if (!profileRes.onboarding || mergedOnboarding.updatedAt > profileRes.onboarding.updatedAt) {
    void saveUserOnboarding(user, mergedOnboarding).catch(() => {});
  }
  return { onboarding: mergedOnboarding, hadExistingWorkspace: hasLocalWork || canMigrateLegacy };
}

/**
 * Manually imports pre-login `daydream:v1` local data into an existing cloud account
 * without deleting `daydream:v1`.
 */
export async function importLegacyBrowserData(): Promise<boolean> {
  if (!activeUid) return false;
  const legacyRaw = readLocalJson(LEGACY_KEY);
  if (!legacyRaw) return false;
  const next = normalizeState(legacyRaw, seedState);
  state = next;
  setCurrency(state.settings.currency);
  emit();
  await writeFullWorkspace(activeUid, next, true);
  lastSyncedSnapshot = next;
  cloudReady = true;
  cloudSyncError = null;
  try {
    localStorage.setItem(MIGRATED_OWNER_KEY, activeUid);
    localStorage.setItem(userCacheKey(activeUid), JSON.stringify(state));
  } catch {
    /* ignore */
  }
  return true;
}

/** Clears active in-memory session state on logout while preserving `daydream:v1` intact. */
export async function clearAuthenticatedSession(): Promise<void> {
  await flushCloudSync();
  window.clearTimeout(saveTimer);
  window.clearTimeout(cloudSyncTimer);
  cloudReady = false;
  activeUid = null;
  lastSyncedSnapshot = null;
  cloudSyncError = null;
  state = loadInitialUnauthenticatedState();
  setCurrency(state.settings.currency);
  emit();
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

export function applyOnboardingPreferences(
  onboarding: OnboardingProfile,
  options: { preserveExistingFinancial?: boolean } = {},
) {
  const changes = buildSettingsFromOnboarding(state.settings, onboarding, options);
  if (Object.keys(changes).length > 0) {
    updateSettings(changes);
  }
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

/* System announcements (What's New bulletin) */
export function markAnnouncementsRead(ids: string[]) {
  if (!ids.length) return;
  setState((s) => {
    const announcementRead = { ...s.announcementRead };
    ids.forEach((id) => (announcementRead[id] = true));
    return { ...s, announcementRead };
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
  const keepAnnouncements = state.announcements;
  setState(() => ({ ...emptyState(), themes: keepThemes, settings: keepSettings, announcements: keepAnnouncements }));
}
export function exportData() {
  return JSON.stringify(state, null, 2);
}
export function importData(json: string): string | null {
  try {
    const parsed = JSON.parse(json) as Partial<AppState>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.tasks)) return "That file doesn't look like a MyLifeHub backup.";
    setState(() => normalizeState(parsed, emptyState));
    if (parsed.settings?.currency) setCurrency(parsed.settings.currency);
    return null;
  } catch {
    return "That file couldn't be read. Choose a .json backup exported from MyLifeHub.";
  }
}
