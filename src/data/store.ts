import type { User } from "firebase/auth";
import { useSyncExternalStore } from "react";
import { addDays, addMonths, addYears, toISO, todayISO, type ISODate } from "../lib/date";
import { setCurrency, uid } from "../lib/format";
import { defaultAnnouncements } from "./announcements";
import { migrateReminderConfig, occBaseKey, type LegacyReminderInput, type SchedulableKind } from "./alarms";
import { ensureMonthlyBudgets, monthKeyOf, withMonthBudget } from "./budgets";
import {
  createWorkspaceIfMissing,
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
import { applyTaskRetention, isUntouchedNextOccurrence, nextOccurrenceTemplate, nextTaskDueDate, taskAnchorDay } from "./taskLifecycle";
import type {
  AlarmEventStatus,
  AlarmHistoryEntry,
  AlarmInstanceState,
  AlarmSettings,
  AppNotification,
  AppState,
  Bill,
  Expense,
  ExpenseCategory,
  OnboardingProfile,
  Recurrence,
  SavingsGoal,
  Settings,
  Task,
  Theme,
  WidgetId,
  WishCategory,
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

/** Saved data brought to the current shape, plus the daily upkeep (see `rollover`). */
function normalizeState(parsed: Partial<AppState> | null | undefined, fallback: () => AppState): AppState {
  return rollover(normalizeShape(parsed, fallback));
}

/** Saved data brought to the current shape (defaults filled in, old ids and links migrated), nothing else. */
function normalizeShape(parsed: Partial<AppState> | null | undefined, fallback: () => AppState): AppState {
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
  merged.tasks = merged.tasks.map((t) =>
    t.reminder ? { ...t, reminder: migrateReminderConfig(t.reminder as LegacyReminderInput, merged.settings.alarms) } : t,
  );
  merged.events = merged.events.map((e) =>
    e.reminder ? { ...e, reminder: migrateReminderConfig(e.reminder as LegacyReminderInput, merged.settings.alarms) } : e,
  );
  merged.bills = merged.bills.map((b) =>
    b.reminder ? { ...b, reminder: migrateReminderConfig(b.reminder as LegacyReminderInput, merged.settings.alarms) } : b,
  );
  merged.reminders = merged.reminders.map((r) =>
    r.reminder ? { ...r, reminder: migrateReminderConfig(r.reminder as LegacyReminderInput, merged.settings.alarms) } : r,
  );
  merged.announcements =
    Array.isArray(parsed.announcements) && parsed.announcements.length > 0
      ? parsed.announcements
      : defaultAnnouncements();
  merged.announcementRead = merged.announcementRead ?? {};
  merged.settings.dashboard = migrateLayout(merged.settings.dashboard);
  merged.storedNotifs = (merged.storedNotifs ?? []).map((n) => ({ ...n, link: migrateLink(n.link) }));
  return merged;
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
/**
 * True for a brand-new account whose workspace hasn't been created yet: it is created only
 * when onboarding finishes (`initializeNewWorkspace`), with the user's answers and no records.
 */
let pendingNewWorkspace = false;
/**
 * Increases on every sign-in, sign-out and account switch. Asynchronous work (cloud loads,
 * syncs, cache writes) remembers the session it started in and drops its result if the session
 * changed meanwhile, so a slow response for one account can never land in another.
 */
let sessionEpoch = 0;

/** Thrown when the signed-in account changed while an operation for the previous one was running. */
export class StaleSessionError extends Error {
  constructor() {
    super("The signed-in account changed while this was loading.");
    this.name = "StaleSessionError";
  }
}
function assertCurrentSession(epoch: number) {
  if (epoch !== sessionEpoch) throw new StaleSessionError();
}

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

/**
 * Turns a failed sign-in load (`"load"`) or a failed save of the workspace or onboarding answers
 * (`"save"`, e.g. finishing setup) into a message for the error screen.
 */
export function describeLoadError(err: unknown, context: "load" | "save" = "load"): string {
  const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
  const message = err instanceof Error ? err.message : "";
  const saving = context === "save";
  if (code === "permission-denied") {
    return saving
      ? "Your space couldn't be saved because the cloud refused the save (Firestore security rules)."
      : "Your account's data couldn't be opened because access was denied by the Firestore security rules.";
  }
  if (code === "unavailable" || code === "deadline-exceeded" || /offline/i.test(message)) {
    return saving
      ? "We couldn't reach the cloud to save your space. Check your internet connection and try again."
      : "We couldn't reach the cloud to load your space. Check your internet connection and try again.";
  }
  return message || (saving ? "Something went wrong while saving your space." : "Something went wrong while loading your space.");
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
let syncInFlight: Promise<boolean> | null = null;

/* Sync status for the small "Saving…" indicator: real pending/in-flight uploads and errors. */
export interface SyncStatus {
  saving: boolean;
  error: string | null;
}
let syncStatus: SyncStatus = { saving: false, error: null };
const syncListeners = new Set<Listener>();
function updateSyncStatus() {
  const next: SyncStatus = { saving: cloudSyncTimer !== undefined || syncInFlight !== null, error: cloudSyncError };
  if (next.saving === syncStatus.saving && next.error === syncStatus.error) return;
  syncStatus = next;
  syncListeners.forEach((l) => l());
}
function subscribeSync(l: Listener) {
  syncListeners.add(l);
  return () => syncListeners.delete(l);
}
const getSyncStatus = () => syncStatus;
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeSync, getSyncStatus, getSyncStatus);
}

/** Whether the current state is a real workspace of the active account (loaded, or a new one being set up). */
function workspaceIsLive() {
  return Boolean(activeUid) && (cloudReady || pendingNewWorkspace);
}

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

function writeUserCache(userId: string, s: AppState) {
  try {
    localStorage.setItem(userCacheKey(userId), JSON.stringify(s));
    saveThemeSnapshot(s);
    storageError = null;
  } catch {
    storageError = "Your browser storage is full. Try removing large uploaded images.";
  }
}

function persistLocalCache() {
  if (!activeUid || !workspaceIsLive()) return;
  const uidSnapshot = activeUid;
  const epoch = sessionEpoch;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    // Only the account (and session) that made the change may be written to its own cache key.
    if (epoch !== sessionEpoch || activeUid !== uidSnapshot) return;
    writeUserCache(uidSnapshot, state);
  }, 150);
}

/** Uploads the changes since the last sync. Returns true when the cloud copy is up to date. */
async function runCloudSyncNow(uidSnapshot: string, epoch: number): Promise<boolean> {
  if (!uidSnapshot || activeUid !== uidSnapshot || epoch !== sessionEpoch || !cloudReady) return false;
  const prev = lastSyncedSnapshot;
  const next = state;
  try {
    if (prev) {
      await syncWorkspaceDiff(uidSnapshot, prev, next);
    } else {
      await writeFullWorkspace(uidSnapshot, next, false);
    }
    if (activeUid === uidSnapshot && epoch === sessionEpoch) {
      lastSyncedSnapshot = next;
      cloudSyncError = null;
    }
    return true;
  } catch (err) {
    if (activeUid === uidSnapshot && epoch === sessionEpoch) cloudSyncError = describeCloudError(err);
    return false;
  }
}

function startSync(uidSnapshot: string, epoch: number): Promise<boolean> {
  const job = runCloudSyncNow(uidSnapshot, epoch);
  syncInFlight = job;
  updateSyncStatus();
  void job.finally(() => {
    if (syncInFlight === job) syncInFlight = null;
    updateSyncStatus();
  });
  return job;
}

function scheduleCloudSync() {
  if (!activeUid || !cloudReady) return;
  const uidSnapshot = activeUid;
  const epoch = sessionEpoch;
  window.clearTimeout(cloudSyncTimer);
  cloudSyncTimer = window.setTimeout(() => {
    cloudSyncTimer = undefined;
    void startSync(uidSnapshot, epoch);
  }, 350);
  updateSyncStatus();
}

function cancelScheduledSync() {
  window.clearTimeout(cloudSyncTimer);
  cloudSyncTimer = undefined;
  updateSyncStatus();
}

/**
 * Flushes pending Firestore edits immediately (e.g. before sign-out or page unload).
 * Returns true when everything reached the cloud (or there was nothing to upload).
 */
export async function flushCloudSync(): Promise<boolean> {
  const hadTimer = cloudSyncTimer !== undefined;
  cancelScheduledSync();
  let ok = true;
  if (syncInFlight) {
    try {
      ok = await syncInFlight;
    } catch {
      ok = false;
    }
  }
  if (activeUid && cloudReady && (hadTimer || lastSyncedSnapshot !== state)) {
    ok = await startSync(activeUid, sessionEpoch);
  }
  return ok && !cloudSyncError;
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (activeUid && workspaceIsLive()) {
      writeUserCache(activeUid, state);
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
/* Authenticated session: sign-in, new accounts, account switching     */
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
 * A clean workspace: default interface preferences, the account's own name, and nothing else.
 * No sample records, no budget the user didn't choose, no data from this browser or another account.
 */
function cleanWorkspaceFor(user: User): AppState {
  const base = normalizeShape(emptyState(), emptyState);
  base.settings = { ...base.settings, monthlyBudget: 0, monthlyBudgets: undefined };
  const name = user.displayName?.trim();
  if (name) base.settings.name = name.slice(0, 30);
  return rollover(base);
}

/**
 * What the screen holds while an account loads: clean defaults (no records). Only the look
 * (theme, light/dark) is borrowed so the loading screen doesn't flash another colour scheme.
 * It is never saved anywhere.
 */
function loadingPlaceholder(look: Partial<AppState> | null): AppState {
  const base = emptyState();
  const fromLast = loadInitialUnauthenticatedState();
  base.themes = look?.themes ?? fromLast.themes;
  base.settings.mode = look?.settings?.mode ?? fromLast.settings.mode;
  base.settings.motion = look?.settings?.motion ?? fromLast.settings.motion;
  return base;
}

/** Applies onboarding answers to a workspace's settings (this month's budget included). */
function withOnboardingSettings(s: AppState, onboarding: OnboardingProfile, preserveExistingFinancial: boolean): AppState {
  const changes = buildSettingsFromOnboarding(s.settings, onboarding, { preserveExistingFinancial });
  let settings: Settings = { ...s.settings, ...changes };
  if (typeof changes.monthlyBudget === "number") {
    settings = withMonthBudget(settings, monthKeyOf(todayISO()), changes.monthlyBudget, todayISO());
  }
  return { ...s, settings };
}

export interface AuthenticatedBindResult {
  onboarding: OnboardingProfile;
  /** The account already had a workspace (or this browser held its own unsynced records). */
  hadExistingWorkspace: boolean;
  /**
   * False for a brand-new account: its workspace is created when onboarding finishes
   * (`initializeNewWorkspace`), not before.
   */
  workspaceReady: boolean;
}

/**
 * Binds the store to the signed-in Firebase user and loads their workspace from the server.
 *
 * - The previous account's data is dropped from memory immediately; until the load finishes the
 *   store holds clean defaults (never shown, never saved).
 * - Existing account: its cloud workspace is loaded as the source of truth.
 * - Brand-new account: nothing but the profile is written; the workspace is created, clean, when
 *   onboarding finishes. If this browser holds this same account's own records from before cloud
 *   sync worked (cache keyed by its UID), those are uploaded instead.
 * - A failed load throws (the caller shows an error and Retry). Nothing is uploaded after a
 *   failed load, so it can never be mistaken for an empty account and overwrite cloud data.
 */
export async function bindAuthenticatedUser(user: User): Promise<AuthenticatedBindResult> {
  const userId = user.uid;
  // Switching straight from another account (e.g. a sign-in in another tab): Firebase is already
  // signed in as the new account, so the previous one can't be uploaded to anymore (the rules
  // allow only the owner). Its latest state is kept in its own cache key; nothing of it is
  // carried into the new account. Signing out normally uploads pending edits first.
  if (activeUid && activeUid !== userId && workspaceIsLive()) writeUserCache(activeUid, state);
  const epoch = ++sessionEpoch;
  window.clearTimeout(saveTimer);
  cancelScheduledSync();
  activeUid = userId;
  cloudReady = false;
  pendingNewWorkspace = false;
  lastSyncedSnapshot = null;
  cloudSyncError = null;
  updateSyncStatus();

  const cached = readLocalJson(userCacheKey(userId));
  state = loadingPlaceholder(cached);
  setCurrency(state.settings.currency);
  emit();

  const ownLocalWork = cached ? normalizeState(cached, emptyState) : null;
  try {
    return await hydrateFromCloud(user, epoch, ownLocalWork && hasUserRecords(ownLocalWork) ? ownLocalWork : null);
  } catch (err) {
    if (epoch === sessionEpoch && !(err instanceof StaleSessionError)) cloudSyncError = describeCloudError(err);
    throw err;
  }
}

function adoptWorkspace(userId: string, fromCloud: AppState, hydrated: AppState) {
  state = hydrated;
  lastSyncedSnapshot = fromCloud;
  cloudReady = true;
  pendingNewWorkspace = false;
  setCurrency(state.settings.currency);
  writeUserCache(userId, state);
  emit();
  if (hydrated !== fromCloud) scheduleCloudSync();
}

async function hydrateFromCloud(user: User, epoch: number, ownLocalWork: AppState | null): Promise<AuthenticatedBindResult> {
  const userId = user.uid;
  const [profileRes, remote] = await Promise.all([syncUserProfile(user), fetchUserWorkspace(userId)]);
  assertCurrentSession(epoch);
  const localDraft = loadOnboardingDraft(userId);
  const onboardingFor = (currency: string | null) => {
    const merged = mergeOnboardingProfiles(profileRes.onboarding, localDraft) ?? createInitialOnboardingProfile(currency);
    saveOnboardingDraft(userId, merged);
    if (
      !profileRes.onboarding ||
      merged.updatedAt > profileRes.onboarding.updatedAt ||
      (merged.completed && !profileRes.onboarding.completed)
    ) {
      void saveUserOnboarding(user, merged).catch(() => {});
    }
    return merged;
  };

  if (remote.exists && remote.rawState) {
    // `fromCloud` is what the cloud holds. The daily upkeep (repeating bills and reminders moved
    // forward, completed tasks past 30 days removed, this month's budget recorded) is applied on
    // top and then uploaded as a normal diff, so the cloud copy doesn't stay behind.
    const fromCloud = normalizeShape(remote.rawState, emptyState);
    let hydrated = rollover(fromCloud);
    if (!hydrated.settings.name && user.displayName) {
      hydrated = { ...hydrated, settings: { ...hydrated.settings, name: user.displayName.slice(0, 30) } };
    }
    adoptWorkspace(userId, fromCloud, hydrated);
    return { onboarding: onboardingFor(hydrated.settings.currency || null), hadExistingWorkspace: true, workspaceReady: true };
  }

  if (ownLocalWork) {
    // This account's own records, saved in this browser while cloud sync wasn't working.
    const created = await createWorkspaceIfMissing(userId, ownLocalWork, false);
    assertCurrentSession(epoch);
    if (!created) return hydrateFromCloud(user, epoch, null); // appeared meanwhile: load it instead
    await writeFullWorkspace(userId, ownLocalWork, false, { includeWorkspace: false });
    assertCurrentSession(epoch);
    adoptWorkspace(userId, ownLocalWork, ownLocalWork);
    return { onboarding: onboardingFor(ownLocalWork.settings.currency || null), hadExistingWorkspace: true, workspaceReady: true };
  }

  // Genuinely new account: a clean workspace, created when onboarding finishes.
  state = cleanWorkspaceFor(user);
  pendingNewWorkspace = true;
  setCurrency(state.settings.currency);
  emit();
  return { onboarding: onboardingFor(null), hadExistingWorkspace: false, workspaceReady: false };
}

/** Whether the signed-in account is new and its workspace hasn't been created yet. */
export function isWorkspacePending(): boolean {
  return Boolean(activeUid) && pendingNewWorkspace;
}

/**
 * Creates a new account's workspace from its onboarding answers: clean (no records), with the
 * chosen currency, budget, dashboard order and notification preferences. Then saves the
 * onboarding answers. Resolves only when both are stored in the cloud; throws otherwise.
 * If a workspace already exists (created meanwhile elsewhere), it is loaded, never overwritten.
 */
export async function initializeNewWorkspace(user: User, onboarding: OnboardingProfile): Promise<void> {
  const userId = user.uid;
  const epoch = sessionEpoch;
  if (activeUid !== userId) throw new StaleSessionError();

  if (pendingNewWorkspace) {
    const initial = withOnboardingSettings(cleanWorkspaceFor(user), onboarding, false);
    const created = await createWorkspaceIfMissing(userId, initial, false);
    assertCurrentSession(epoch);
    if (created) {
      adoptWorkspace(userId, initial, initial);
    } else {
      await hydrateFromCloud(user, epoch, null);
      applyOnboardingPreferences(onboarding, { preserveExistingFinancial: true });
      if (!(await flushCloudSync())) throw new Error(cloudSyncError ?? "Could not save your preferences to the cloud.");
    }
  } else {
    applyOnboardingPreferences(onboarding, { preserveExistingFinancial: true });
    if (!(await flushCloudSync())) throw new Error(cloudSyncError ?? "Could not save your preferences to the cloud.");
  }

  await saveUserOnboarding(user, onboarding);
  assertCurrentSession(epoch);
  saveOnboardingDraft(userId, onboarding);
}

/**
 * Manually imports pre-login `daydream:v1` local data into an existing cloud account
 * without deleting `daydream:v1`. Only ever runs when the user asks for it in Settings.
 */
export async function importLegacyBrowserData(): Promise<boolean> {
  if (!activeUid || !cloudReady) return false;
  const userId = activeUid;
  const epoch = sessionEpoch;
  const legacyRaw = readLocalJson(LEGACY_KEY);
  if (!legacyRaw) return false;
  const next = normalizeState(legacyRaw, emptyState);
  await writeFullWorkspace(userId, next, true);
  assertCurrentSession(epoch);
  state = next;
  lastSyncedSnapshot = next;
  cloudSyncError = null;
  setCurrency(state.settings.currency);
  emit();
  try {
    localStorage.setItem(MIGRATED_OWNER_KEY, userId);
  } catch {
    /* ignore */
  }
  writeUserCache(userId, state);
  return true;
}

/**
 * Signs the store out: uploads pending edits for the account that made them, then drops the
 * account's data from memory. Its cloud data and its own (UID-keyed) cache stay intact.
 */
export async function clearAuthenticatedSession(): Promise<void> {
  const epoch = sessionEpoch;
  if (activeUid && cloudReady) await flushCloudSync();
  // A new sign-in started while the last edits were uploading: it already reset the store.
  if (epoch !== sessionEpoch) return;
  sessionEpoch += 1;
  window.clearTimeout(saveTimer);
  cancelScheduledSync();
  cloudReady = false;
  pendingNewWorkspace = false;
  activeUid = null;
  lastSyncedSnapshot = null;
  cloudSyncError = null;
  updateSyncStatus();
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

const SCHEDULE_KIND: Partial<Record<Collections, SchedulableKind>> = {
  tasks: "task",
  events: "event",
  bills: "bill",
  reminders: "reminder",
};

/** Removes all per-occurrence alarm state entries belonging to a scheduled item. */
function pruneAlarmStatesForItem(
  alarmStates: Record<string, AlarmInstanceState>,
  kind: SchedulableKind,
  id: string,
): Record<string, AlarmInstanceState> {
  const prefix = `${kind}:${id}:`;
  let changed = false;
  const next: Record<string, AlarmInstanceState> = {};
  for (const [k, v] of Object.entries(alarmStates)) {
    if (k.startsWith(prefix)) {
      changed = true;
      continue;
    }
    next[k] = v;
  }
  return changed ? next : alarmStates;
}

function scheduleSignature(kind: SchedulableKind, raw: Record<string, unknown>): string {
  switch (kind) {
    case "task":
      return JSON.stringify({ d: raw.dueDate, t: raw.dueTime, r: raw.reminder });
    case "event":
      return JSON.stringify({ d: raw.date, a: raw.allDay, t: raw.startTime, r: raw.reminder });
    case "bill":
      return JSON.stringify({ d: raw.dueDate, t: raw.dueTime, o: raw.offsets, r: raw.reminder });
    case "reminder":
      return JSON.stringify({ d: raw.date, t: raw.time, o: raw.offsets, c: raw.customDates, r: raw.reminder });
  }
}

export function upsert<K extends Collections>(key: K, item: ItemOf<K>) {
  setState((s) => {
    const list = s[key] as unknown as Array<{ id: string }>;
    const it = item as unknown as { id: string };
    const existing = list.find((x) => x.id === it.id);
    const next = existing ? list.map((x) => (x.id === it.id ? it : x)) : [it, ...list];

    let alarmStates = s.alarmStates;
    const schedKind = SCHEDULE_KIND[key];
    if (schedKind && existing) {
      const prevSig = scheduleSignature(schedKind, existing as unknown as Record<string, unknown>);
      const nextSig = scheduleSignature(schedKind, it as unknown as Record<string, unknown>);
      if (prevSig !== nextSig) {
        alarmStates = pruneAlarmStatesForItem(alarmStates, schedKind, it.id);
      }
    }

    return { ...s, [key]: next, alarmStates };
  });
}

export function remove<K extends Collections>(key: K, id: string) {
  setState((s) => {
    const schedKind = SCHEDULE_KIND[key];
    const alarmStates = schedKind ? pruneAlarmStatesForItem(s.alarmStates, schedKind, id) : s.alarmStates;
    return {
      ...s,
      [key]: (s[key] as unknown as Array<{ id: string }>).filter((x) => x.id !== id),
      alarmStates,
    };
  });
}

export function patch<K extends Collections>(key: K, id: string, changes: Partial<ItemOf<K>>) {
  setState((s) => {
    const existing = (s[key] as unknown as Array<{ id: string }>).find((x) => x.id === id);
    if (!existing) return s;
    const updated = { ...existing, ...changes };
    let alarmStates = s.alarmStates;
    const schedKind = SCHEDULE_KIND[key];

    if (schedKind) {
      const prevSig = scheduleSignature(schedKind, existing as unknown as Record<string, unknown>);
      const nextSig = scheduleSignature(schedKind, updated as unknown as Record<string, unknown>);
      if (prevSig !== nextSig) {
        alarmStates = pruneAlarmStatesForItem(alarmStates, schedKind, id);
      } else if (key === "reminders" && "done" in (changes as Record<string, unknown>)) {
        const rem = updated as unknown as { id: string; date: ISODate; time?: string; done: boolean };
        const occKey = occBaseKey("reminder", rem.id, rem.date, rem.time || undefined);
        const prevInst = alarmStates[occKey];
        if (rem.done) {
          alarmStates = {
            ...alarmStates,
            [occKey]: {
              key: occKey,
              status: "completed",
              snoozeCount: prevInst?.snoozeCount ?? 0,
              firedTriggers: prevInst?.firedTriggers ?? {},
              missedShown: true,
              actedAt: new Date().toISOString(),
            },
          };
        } else if (prevInst?.status === "completed") {
          const firedTriggers: Record<string, true> = {};
          for (const k of Object.keys(prevInst.firedTriggers ?? {})) {
            if (KEEP_ON_REOPEN.test(k)) firedTriggers[k] = true;
          }
          alarmStates = { ...alarmStates, [occKey]: { key: occKey, status: "upcoming", snoozeCount: 0, firedTriggers } };
        }
      }
    }

    return {
      ...s,
      [key]: (s[key] as unknown as Array<{ id: string }>).map((x) => (x.id === id ? updated : x)),
      alarmStates,
    };
  });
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

/** Alarm triggers that stay "already delivered" when a task is reopened (heads-ups, not the alarm itself). */
const KEEP_ON_REOPEN = /^(adv|custom):/;

/**
 * Completes or reopens a task.
 *
 * Completing records the completion time; the task leaves the active lists and stays in
 * Completed History for 30 days. A recurring task gets its next occurrence on the next valid
 * date after both today and its due date, or keeps the next occurrence it already has.
 *
 * Reopening returns the task to the active lists with its alarm working again, and removes
 * the next occurrence only if that copy is still exactly as it was created. A copy the user
 * changed or finished is kept, and stays linked so completing again doesn't add another.
 */
export function toggleTask(id: string): { completed: boolean; spawned?: Task; next?: Task } {
  let spawned: Task | undefined;
  let next: Task | undefined;
  let completed = false;
  setState((s) => {
    const task = s.tasks.find((t) => t.id === id);
    if (!task) return s;
    let tasks = s.tasks;
    let alarmStates = s.alarmStates;
    let alarmHistory = s.alarmHistory;
    const now = new Date();
    const nowIso = now.toISOString();
    const occKey = task.dueDate ? `task:${task.id}:${task.dueDate}:${task.dueTime || "allday"}` : null;

    if (!task.completed) {
      completed = true;
      const updated: Task = { ...task, completed: true, completedAt: nowIso, retainFrom: undefined };
      if (task.recurring !== "none" && task.dueDate) {
        const existing = task.spawnedId ? s.tasks.find((t) => t.id === task.spawnedId) : undefined;
        if (existing) {
          next = existing;
        } else {
          spawned = {
            ...task,
            ...nextOccurrenceTemplate(task, toISO(now)),
            id: uid("t_"),
            completed: false,
            completedAt: undefined,
            retainFrom: undefined,
            spawnedId: undefined,
            createdAt: nowIso,
          };
          next = spawned;
        }
        updated.spawnedId = next.id;
      }
      tasks = tasks.map((t) => (t.id === id ? updated : t));
      if (spawned) tasks = [...tasks, spawned];

      if (occKey) {
        const prevInst = alarmStates[occKey];
        if (prevInst || task.dueTime || task.reminder?.enabled) {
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
              message: next?.dueDate ? `Completed! Next occurrence scheduled for ${next.dueDate}.` : "Completed!",
              at: nowIso,
              link: "/tasks",
            },
            ...alarmHistory,
          ].slice(0, 80);
        }
      }
    } else {
      const linked = task.spawnedId ? s.tasks.find((t) => t.id === task.spawnedId) : undefined;
      const dropLinked = !!linked && isUntouchedNextOccurrence(task, linked);
      tasks = tasks
        .filter((t) => !(dropLinked && t.id === linked!.id))
        .map((t) =>
          t.id === id
            ? { ...t, completed: false, completedAt: undefined, retainFrom: undefined, spawnedId: linked && !dropLinked ? linked.id : undefined }
            : t,
        );

      // Restore the alarm: the occurrence is no longer "completed". Heads-ups already shown stay
      // shown; the alarm itself can ring again, or is reported as missed if its time has passed.
      const inst = occKey ? alarmStates[occKey] : undefined;
      if (occKey && inst?.status === "completed") {
        const firedTriggers: Record<string, true> = {};
        for (const k of Object.keys(inst.firedTriggers ?? {})) if (KEEP_ON_REOPEN.test(k)) firedTriggers[k] = true;
        alarmStates = { ...alarmStates, [occKey]: { key: occKey, status: "upcoming", snoozeCount: 0, firedTriggers } };
      }
    }
    return { ...s, tasks, alarmStates, alarmHistory };
  });
  return { completed, spawned, next };
}

/** Sets a task's completion explicitly (used by Undo), doing nothing if it's already in that state. */
export function setTaskCompleted(id: string, done: boolean) {
  const task = state.tasks.find((t) => t.id === id);
  if (task && task.completed !== done) toggleTask(id);
}

/** Removes completed tasks whose 30 days in Completed History are over. Cheap when nothing expired. */
export function runTaskRetention(nowMs = Date.now()) {
  if (applyTaskRetention(state.tasks, nowMs) === state.tasks) return;
  setState((s) => {
    const tasks = applyTaskRetention(s.tasks, nowMs);
    return tasks === s.tasks ? s : { ...s, tasks };
  });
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
  setState((s) => {
    const bill = s.bills.find((b) => b.id === id);
    if (!bill) return s;
    const occKey = occBaseKey("bill", bill.id, bill.dueDate, bill.dueTime || undefined);
    const prevInst = s.alarmStates[occKey];
    return {
      ...s,
      bills: s.bills.map((b) =>
        b.id === id
          ? { ...b, paidAt: paidOn, history: [...b.history, { id: uid("bp_"), paidOn, amount: amount ?? b.amount, forDue: b.dueDate }] }
          : b,
      ),
      alarmStates: {
        ...s.alarmStates,
        [occKey]: {
          key: occKey,
          status: "completed",
          snoozeCount: prevInst?.snoozeCount ?? 0,
          firedTriggers: prevInst?.firedTriggers ?? {},
          missedShown: true,
          actedAt: new Date().toISOString(),
        },
      },
    };
  });
}

/** Reopen a bill marked as paid by mistake. Removes the payment for the current cycle. */
export function reopenBill(id: string) {
  setState((s) => {
    const bill = s.bills.find((b) => b.id === id);
    if (!bill) return s;
    const occKey = occBaseKey("bill", bill.id, bill.dueDate, bill.dueTime || undefined);
    const prevInst = s.alarmStates[occKey];
    let alarmStates = s.alarmStates;
    if (prevInst?.status === "completed") {
      const firedTriggers: Record<string, true> = {};
      for (const k of Object.keys(prevInst.firedTriggers ?? {})) {
        if (KEEP_ON_REOPEN.test(k)) firedTriggers[k] = true;
      }
      alarmStates = { ...alarmStates, [occKey]: { key: occKey, status: "upcoming", snoozeCount: 0, firedTriggers } };
    }
    return {
      ...s,
      bills: s.bills.map((b) =>
        b.id === id ? { ...b, paidAt: undefined, history: b.history.filter((h) => h.forDue !== b.dueDate) } : b,
      ),
      alarmStates,
    };
  });
}

/**
 * Daily upkeep, run when the app loads and when the day changes:
 * - moves paid recurring bills to their next cycle once the paid cycle's due date has passed;
 * - moves repeating reminders forward;
 * - removes completed tasks whose 30 days in Completed History are over (and starts the 30 days
 *   for completed tasks saved without a completion time);
 * - records this month's budget (carried forward from the previous month).
 */
export function rollover(s: AppState, nowMs = Date.now()): AppState {
  const today = toISO(new Date(nowMs));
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
  const tasks = applyTaskRetention(s.tasks, nowMs);
  const settings = ensureMonthlyBudgets(s.settings, s, today);
  return { ...s, bills, reminders, tasks, settings, lastOpened: today };
}

export function runRollover() {
  setState((s) => rollover(s));
}

/**
 * Updates settings. A new `monthlyBudget` is this month's budget: it is recorded for the
 * current month only (later months carry it forward; earlier months keep their own).
 */
export function updateSettings(changes: Partial<Settings>) {
  if (changes.currency) setCurrency(changes.currency);
  setState((s) => {
    let settings: Settings = { ...s.settings, ...changes };
    if (typeof changes.monthlyBudget === "number") {
      settings = withMonthBudget(settings, monthKeyOf(todayISO()), changes.monthlyBudget, todayISO());
    }
    return { ...s, settings };
  });
}

/** Sets the budget of one month ("YYYY-MM"). Other months keep theirs. */
export function setMonthBudget(monthKey: string, value: number) {
  setState((s) => ({ ...s, settings: withMonthBudget(s.settings, monthKey, value, todayISO()) }));
}

/* Wishlist purchases and their expenses */

/** Expense category used when a wishlist purchase is logged as an expense. */
export const WISH_TO_EXPENSE_CAT: Record<WishCategory, ExpenseCategory> = {
  electronics: "shopping",
  clothing: "shopping",
  beauty: "shopping",
  home: "home",
  school: "school",
  hobbies: "fun",
  gifts: "shopping",
  other: "other",
};

/** Marks a wishlist item purchased on `on` (today by default). */
export function markWishPurchased(id: string, on: ISODate = todayISO()) {
  patch("wishlist", id, { purchased: true, purchasedOn: on });
}

/** The expense a wishlist purchase would be logged as (name, price, purchase date, matching category). */
export function wishExpenseDraft(w: { name: string; price: number; category: WishCategory; purchasedOn?: ISODate }): Omit<Expense, "id"> {
  return {
    title: w.name,
    amount: w.price,
    category: WISH_TO_EXPENSE_CAT[w.category] ?? "other",
    date: w.purchasedOn || todayISO(),
    note: "Wishlist purchase",
  };
}

/**
 * Logs a purchased wishlist item as an expense and links the two. Needs a price above zero;
 * returns the new expense, or null if the item is missing or has no price.
 */
export function createExpenseForWish(wishId: string): Expense | null {
  const w = state.wishlist.find((x) => x.id === wishId);
  if (!w || !(w.price > 0)) return null;
  const expense: Expense = { id: uid("x_"), ...wishExpenseDraft(w) };
  setState((s) => ({
    ...s,
    expenses: [expense, ...s.expenses],
    wishlist: s.wishlist.map((x) => (x.id === wishId ? { ...x, expenseId: expense.id } : x)),
  }));
  return expense;
}

/** Links an expense the user logged by hand to the wishlist item it paid for. */
export function linkExpenseToWish(wishId: string, expenseId: string) {
  patch("wishlist", wishId, { expenseId });
}

/** The expense logged for this wishlist item, if it still exists. */
export function linkedWishExpense(w: { expenseId?: string }): Expense | undefined {
  return w.expenseId ? state.expenses.find((e) => e.id === w.expenseId) : undefined;
}

/**
 * Returns a purchased item to the wishlist. Its linked expense is removed only when
 * `removeExpense` is true (the user confirmed); otherwise the expense stays and is unlinked.
 */
export function unmarkWishPurchased(id: string, opts: { removeExpense: boolean }) {
  setState((s) => {
    const w = s.wishlist.find((x) => x.id === id);
    if (!w) return s;
    const expenses = opts.removeExpense && w.expenseId ? s.expenses.filter((e) => e.id !== w.expenseId) : s.expenses;
    return {
      ...s,
      expenses,
      wishlist: s.wishlist.map((x) => (x.id === id ? { ...x, purchased: false, purchasedOn: undefined, expenseId: undefined } : x)),
    };
  });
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
  snoozedIsMain?: boolean;
  incrementSnooze?: boolean;
  markActed?: boolean;
  markMainStopped?: boolean;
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
    if (params.markMainStopped) {
      firedTriggers["main"] = true;
      firedTriggers["main_stopped"] = true;
    }

    const isSnoozing = params.status === "snoozed";
    const isTerminal = params.status === "completed" || params.status === "dismissed";

    const nextInst: AlarmInstanceState = {
      ...prev,
      status: params.status,
      snoozedUntil: params.snoozedUntil ?? (isSnoozing ? prev.snoozedUntil : undefined),
      snoozedIsMain: isSnoozing ? (params.snoozedIsMain ?? prev.snoozedIsMain ?? true) : undefined,
      activeTriggerKey:
        params.status === "active"
          ? params.triggerKey ?? prev.activeTriggerKey
          : undefined,
      snoozeCount: params.incrementSnooze ? prev.snoozeCount + 1 : prev.snoozeCount,
      firedTriggers,
      missedShown: params.markMissedShown ? true : prev.missedShown,
      actedAt: params.markActed && isTerminal ? new Date().toISOString() : prev.actedAt,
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
            anchorDay: undefined,
            dueDate: newDate,
            dueTime: newTime ?? t.dueTime,
            createdAt: new Date().toISOString(),
          };
          // The series moves on to its next valid date (anchored to its day of the month).
          const anchor = taskAnchorDay(t);
          const advanced: Task = {
            ...t,
            dueDate: nextTaskDueDate(t.dueDate, t.recurring, todayISO(), anchor),
            anchorDay: t.recurring === "monthly" || t.recurring === "yearly" ? anchor : undefined,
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
