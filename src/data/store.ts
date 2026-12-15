import type { User } from "firebase/auth";
import { useSyncExternalStore } from "react";
import { addDays, addMonths, addYears, toISO, todayISO, type ISODate } from "../lib/date";
import { setCurrency, uid } from "../lib/format";
import { defaultAnnouncements } from "./announcements";
import { migrateReminderConfig, occBaseKey, type LegacyReminderInput, type SchedulableKind } from "./alarms";
import { rolledBillDue } from "./billSchedule";
import { checkExpenseBudget, ensureMonthlyBudgets, monthKeyOf, withMonthBudget } from "./budgets";
import {
  createWorkspaceIfMissing,
  deleteUserFileTx,
  DOMAIN_COLLECTIONS,
  fetchCloudImageRefs,
  fetchDeletionStatus,
  fetchUserFile,
  fetchUserFilesAndQuota,
  fetchUserWorkspace,
  listenToUserWorkspace,
  ListMergeError,
  reconcileStorageLedger,
  saveUserOnboarding,
  StorageLedgerDriftError,
  syncUserProfile,
  syncWorkspaceDiff,
  uploadUserFileTx,
  writeFullWorkspace,
  type CloudPart,
  type NotSaved,
  type PartRef,
  type RefusedPart,
} from "./firestoreSync";
import {
  describeRecord,
  isLimitedCollection,
  MAX_CAPTURES,
  MAX_SHORT_TEXT,
  recordProblems,
  tooLong,
  tooLongMessage,
  tooMuchMoney,
  tooMuchMoneyMessage,
  workspaceTooLarge,
  withPictureAsFile,
} from "./limits";
import { DEFAULT_WIDGETS, emptyState, seedState } from "./mock";
import {
  applyPendingChanges,
  buildPendingUnits,
  canonicalJson,
  diffWorkspace,
  fingerprint,
  LIST_FIELDS,
  pendingKey,
  readPendingJournals,
  removePendingJournals,
  sentFingerprints,
  unitId,
  WORKSPACE_FIELDS,
  type PendingJournal,
  type PendingUnit,
  type RecoveryReport,
} from "./pendingChanges";
import {
  buildSettingsFromOnboarding,
  createInitialOnboardingProfile,
  loadOnboardingDraft,
  mergeOnboardingProfiles,
  saveOnboardingDraft,
} from "./onboarding";
import { MAX_STICKERS, STICKERS_BY_ID } from "./stickers";
import {
  FILE_ID_RE,
  MAX_SINGLE_FILE_BYTES,
  MAX_USER_STORAGE_BYTES,
  ORPHAN_GRACE_MS,
  StorageQuotaError,
  canFitUpload,
  extractMimeType,
  fileIdFromRef,
  formatFileSize,
  imageBytes,
  isBase64Image,
  isStorableImage,
  migrationFileId,
  storedDataFingerprint,
  toFileRef,
  validateBackupImages,
} from "./storageQuota";
import { absorbReminders } from "./reminderMigration";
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
  FileParentKind,
  OnboardingProfile,
  Recurrence,
  SavingsGoal,
  Settings,
  StorageQuotaState,
  Task,
  Theme,
  UserFileRecord,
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
  // Release notes always come from the app itself, never from what an older version saved here
  merged.announcements = defaultAnnouncements();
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
    // Calendar and Reminders are part of Tasks now (dates, times and alarms live on tasks)
    [/^\/reminders.*$/, "/tasks?tab=upcoming"],
    [/^\/calendar.*$/, "/tasks?tab=upcoming"],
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
 * Whether the account's workspace document exists in the cloud, as last seen. While it doesn't, a
 * change to it is uploaded as a whole document (only a complete one is valid); otherwise only the
 * parts that changed are (see syncWorkspaceDiff).
 */
let cloudWorkspaceExists = true;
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
/** The signed-in account has an unfinished deletion: its data is locked until deletion completes. */
export class AccountDeletionPendingError extends Error {
  constructor() {
    super("This account is being deleted.");
    this.name = "AccountDeletionPendingError";
  }
}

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

/** This page's id. Pending changes are kept per page, so two open tabs never overwrite each other's. */
const PAGE_ID = uid("pg_");
/** The open account's changes the cloud hasn't confirmed yet, also kept on the device (see pendingChanges.ts). */
let pendingUnits: PendingUnit[] = [];
let pendingUnitsJson = "";
/** Uploads sent but not confirmed yet, oldest first: for each change, the version it sent. */
let unconfirmedUploads: Map<string, string>[] = [];
/** What the last sign-in recovered from pending changes kept on this device. */
let lastRecovery: RecoveryReport | null = null;

/*
 * Changes the cloud refused (its security rules, or Firestore's size limits): which version of
 * which part, and the error code. A refused version isn't sent again (it would only be refused
 * again), so it can't hold back the other changes, which keep saving. It stays on this device as
 * a pending change, and is named in the sync error. Editing or deleting it sends the new version.
 */
interface RefusedChange {
  part: PartRef;
  code: string;
  /** The refused version (see pendingChanges.fingerprint). */
  version: string;
}
let refusedChanges = new Map<string, RefusedChange>();

/** Remembers the parts of `sent` (the state an upload sent) that the cloud refused. */
function rememberRefused(sent: AppState, refused: RefusedPart[]) {
  for (const r of refused) {
    const part = { kind: r.kind, field: r.field, key: r.key } as PartRef;
    refusedChanges.set(unitId(part), { part, code: r.code, version: fingerprint(partValue(sent, part)) });
  }
}

/** Forgets refused versions that are no longer the current ones (edited or deleted since). */
function forgetChangedRefusals(s: AppState) {
  for (const [id, r] of refusedChanges) {
    if (fingerprint(partValue(s, r.part)) !== r.version) refusedChanges.delete(id);
  }
}

/** `target` as it's uploaded: refused versions that haven't changed are left as the cloud has them. */
function withoutRefused(target: AppState, cloud: AppState): AppState {
  if (!refusedChanges.size) return target;
  return withPartsFrom(target, cloud, [...refusedChanges.values()].map((r) => r.part as CloudChange));
}

const LIST_ITEM_NAMES: Record<string, string> = { captures: "a quick capture item", storedNotifs: "a notification", alarmHistory: "an alarm history entry" };

/** What a refused change is called in messages, e.g. `the task "Buy milk"`. */
function describeRefused(r: RefusedChange): string {
  const { part } = r;
  if (part.kind === "record" && isLimitedCollection(part.field)) return describeRecord(part.field, partValue(state, part));
  if (part.kind === "item") return LIST_ITEM_NAMES[part.field] ?? "a list item";
  if (part.field === "settings") return "a setting";
  if (part.field === "themes") return "your themes";
  return "app data";
}

/** Why the cloud refused it, as a sentence ("" if not known). */
function refusalReason(r: RefusedChange): string {
  if (r.part.kind === "record" && isLimitedCollection(r.part.field)) {
    const problem = recordProblems(r.part.field, partValue(state, r.part))[0];
    if (problem) return problem;
  }
  return r.code === "invalid-argument" ? "It's too large for the cloud." : "";
}

/** The sync error naming what the cloud refused, or null when nothing is refused. */
function refusalMessage(): string | null {
  const refused = [...refusedChanges.values()];
  if (!refused.length) return null;
  if (refused.length === 1) {
    const reason = refusalReason(refused[0]);
    return `Couldn't save ${describeRefused(refused[0])} to your account.${reason ? ` ${reason}` : ""} It's kept in this browser only: edit or delete it to save it. Your other changes are still saved.`;
  }
  const named = refused.slice(0, 3).map(describeRefused);
  const more = refused.length - named.length;
  const list = more > 0 ? `${named.join(", ")} and ${more} more` : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
  return `Couldn't save ${refused.length} changes to your account: ${list}. They're kept in this browser only: edit or delete them to save them. Your other changes are still saved.`;
}

/**
 * Forgets the pending-change bookkeeping of the session that is ending (what's on the device stays,
 * and from now on any page signing in to that account may recover it).
 */
function resetPendingMemory() {
  pendingUnits = [];
  pendingUnitsJson = "";
  unconfirmedUploads = [];
  refusedChanges = new Map();
  holdPageLock(null);
}

/*
 * Which pages are still open. While this page keeps unconfirmed changes for its account, it holds a
 * Web Lock with the same name as their storage key. The browser releases it when the page closes or
 * crashes, so a page signing in can tell changes whose page is still open (left alone: that page is
 * uploading them, and a second copy uploaded later could overwrite a newer edit made there) from
 * changes whose page is gone (recovered). Without Web Locks, every other page counts as gone.
 */
let pageLock: { name: string; release: () => void } | null = null;

function webLocks(): LockManager | undefined {
  return typeof navigator !== "undefined" ? navigator.locks : undefined;
}

/** Holds the lock named `name` (releasing any other this page holds), or none when `name` is null. */
function holdPageLock(name: string | null) {
  if (pageLock && pageLock.name !== name) {
    pageLock.release();
    pageLock = null;
  }
  const locks = webLocks();
  if (!name || pageLock || !locks?.request) return;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  pageLock = { name, release };
  locks.request(name, () => held).catch(() => {});
}

/** This account's kept changes this page may recover: its own, and those of pages no longer open. */
async function recoverableJournals(userId: string): Promise<PendingJournal[]> {
  const journals = readPendingJournals(userId);
  if (!journals.some((j) => j.page !== PAGE_ID)) return journals;
  let open = new Set<string>();
  try {
    const held = (await webLocks()?.query())?.held ?? [];
    open = new Set(held.map((l) => l.name ?? ""));
  } catch {
    // Can't tell: treat the other pages as closed (their changes are still protected by `ok`).
  }
  return journals.filter((j) => j.page === PAGE_ID || !open.has(pendingKey(userId, j.page)));
}

/* Sync status for the small "Saving…" indicator: real pending/in-flight uploads and errors. */
export interface SyncStatus {
  saving: boolean;
  error: string | null;
}
let syncStatus: SyncStatus = { saving: false, error: null };
const syncListeners = new Set<Listener>();
function updateSyncStatus() {
  // Still saving while any change waits for the cloud's confirmation (never "saved" before that).
  const saving = cloudSyncTimer !== undefined || syncInFlight !== null || (pendingUnits.length > 0 && !cloudSyncError);
  const next: SyncStatus = { saving, error: cloudSyncError };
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

function removeCachedWorkspace(userId: string) {
  try {
    localStorage.removeItem(userCacheKey(userId));
  } catch {
    /* ignore storage errors */
  }
}

/**
 * Writes the open account's unconfirmed changes to the device right away (see pendingChanges.ts),
 * so they survive the page being closed or ended before the cloud confirms them. Runs after every
 * change and whenever an upload starts, is confirmed or fails. Returns false if storage refused it.
 */
function recordPendingChanges(): boolean {
  if (!activeUid || !cloudReady || !lastSyncedSnapshot) return true;
  pendingUnits = buildPendingUnits(lastSyncedSnapshot, state, unconfirmedUploads, pendingUnits, Date.now());
  const json = JSON.stringify(pendingUnits);
  const key = pendingKey(activeUid, PAGE_ID);
  holdPageLock(pendingUnits.length ? key : null);
  let stored = true;
  if (json !== pendingUnitsJson) {
    try {
      if (pendingUnits.length) {
        const journal: PendingJournal = { v: 1, uid: activeUid, page: PAGE_ID, saved: Date.now(), units: pendingUnits };
        localStorage.setItem(key, JSON.stringify(journal));
      } else {
        localStorage.removeItem(key);
      }
      pendingUnitsJson = json;
    } catch {
      stored = false;
      storageError = "Your browser storage is full, so recent changes can't be kept on this device until they reach the cloud.";
    }
  }
  updateSyncStatus();
  return stored;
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
  // A version the cloud refused isn't sent again; it stays pending here (see refusedChanges).
  forgetChangedRefusals(state);
  const next = prev ? withoutRefused(state, prev) : state;
  // Remember the versions this upload sends before sending it: if the page ends before the cloud
  // confirms, the next sign-in still recognises them as this device's own (not another device's).
  const sent = prev ? sentFingerprints(prev, next) : null;
  if (sent?.size) {
    unconfirmedUploads = [...unconfirmedUploads, sent];
    recordPendingChanges();
  }
  const current = () => activeUid === uidSnapshot && epoch === sessionEpoch;
  /** This upload's changes that weren't saved (refused, or failed for another reason), and that other reason. */
  let notSaved = new Set<string>();
  let failure: unknown = null;
  const noteNotSaved = (held: NotSaved) => {
    rememberRefused(next, held.refused);
    notSaved = new Set([...held.refused, ...held.unsaved].map(unitId));
    failure = held.error ?? null;
  };
  try {
    if (prev) {
      // Records, settings and flags reach the cloud first, the lists after them (merged item by
      // item). Each part counts as confirmed as soon as it is, so a newer change another browser
      // makes to it meanwhile is shown here instead of being taken for this page's own. A change
      // the cloud refuses doesn't stop the others: they're saved, and it stays pending here.
      const step = { confirmed: null as ((c: CloudChange) => boolean) | null };
      const res = await syncWorkspaceDiff(uidSnapshot, prev, next, {
        workspaceExists: cloudWorkspaceExists,
        isolateRefusals: true,
        onBatchConfirmed: (listsLeft, held) => {
          if (!current()) return;
          noteNotSaved(held);
          step.confirmed = (c) => (listsLeft ? c.kind !== "item" : true) && !notSaved.has(unitId(c));
          confirmUpload(prev, next, step.confirmed);
        },
      });
      if (current()) {
        const early = step.confirmed;
        confirmUpload(prev, next, (c) => !notSaved.has(unitId(c)) && !(early && early(c)));
        if (res.createdWorkspace) cloudWorkspaceExists = true;
      }
    } else {
      await writeFullWorkspace(uidSnapshot, next, false);
      if (current()) {
        lastSyncedSnapshot = next;
        cloudWorkspaceExists = true;
      }
    }
    if (current()) {
      // Saved, except what the cloud refused (named in the message) or what failed otherwise.
      cloudSyncError = failure ? describeCloudError(failure) : refusalMessage();
      window.clearTimeout(listRetryTimer);
      listRetryTimer = undefined;
      // The cloud confirms uploads in order: this one and every earlier one are done.
      if (sent?.size) unconfirmedUploads = unconfirmedUploads.slice(unconfirmedUploads.indexOf(sent) + 1);
      recordPendingChanges();
    }
    return !failure && refusedChanges.size === 0;
  } catch (err) {
    if (current()) {
      if (err instanceof ListMergeError && TRANSIENT_CODES.has(err.code)) {
        // A list change (brain-dump note, notification, alarm history) needs a connection to be
        // merged into the cloud's list. It stays pending ("Saving…", as offline edits always are)
        // and is tried again as soon as the cloud answers again (see retryListsNow).
        retryListsLater();
        // The rest of this upload was saved before: what it refused, or what failed, is shown.
        if (failure || refusedChanges.size) cloudSyncError = failure ? describeCloudError(failure) : refusalMessage();
      } else {
        cloudSyncError = describeCloudError(err instanceof ListMergeError ? { code: err.code, message: err.message } : err);
      }
      // Refused: the cloud doesn't have these versions. (A list merge whose answer was lost may
      // have been applied, so its versions stay counted as this device's own.)
      if (sent?.size && !(err instanceof ListMergeError)) unconfirmedUploads = unconfirmedUploads.filter((s) => s !== sent);
      recordPendingChanges();
    }
    return false;
  }
}

/** Firestore errors that mean "no connection right now" (worth trying again later). */
const TRANSIENT_CODES = new Set(["unavailable", "deadline-exceeded", "aborted"]);

/** A list change waiting for the connection (see runCloudSyncNow): tried again when the cloud answers, or after a while. */
let listRetryTimer: number | undefined;
function retryListsLater() {
  window.clearTimeout(listRetryTimer);
  listRetryTimer = window.setTimeout(retryListsNow, 20_000);
}
function retryListsNow() {
  window.clearTimeout(listRetryTimer);
  listRetryTimer = undefined;
  if (activeUid && cloudReady && lastSyncedSnapshot !== state) scheduleCloudSync();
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

/**
 * The page is being hidden or closed: keep a copy on this device and send waiting edits now.
 * (Unconfirmed changes are already kept on the device as they happen; this just doesn't wait.)
 */
function saveBeforeLeaving() {
  if (activeUid && workspaceIsLive()) {
    writeUserCache(activeUid, state);
    void flushCloudSync();
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", saveBeforeLeaving);
  // Another tab or app in front, or the screen locked. Phones often end a hidden page later
  // without any close event, so this is the last moment that can be relied on.
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saveBeforeLeaving();
    });
  }
}

/* ------------------------------------------------------------------ */
/* Live updates: changes saved in other browsers, tabs and devices      */
/* ------------------------------------------------------------------ */
/*
 * While an account is open, its workspace document and record collections are listened to (see
 * listenToUserWorkspace). The parts are the same as for pending changes (pendingChanges.ts): a
 * record, one setting / flag / alarm state, one list item, a plain value. For each part the cloud
 * changed:
 * - not changed on this page (it shows what the cloud had): the cloud's new version is shown, and
 *   becomes the confirmed copy, so it is never uploaded back;
 * - changed on this page and not confirmed yet: this page's version stays. It is uploaded as
 *   usual (the latest change wins) or, if the page closes first, recovered with its usual
 *   protection. Live updates never overwrite a change that's still pending here.
 * Snapshots from the offline cache, or holding unconfirmed writes, are never used (see there), so
 * a record missing from an incomplete cache is never taken as deleted.
 */

/** One part of the workspace that differs between two copies (see diffWorkspace). */
type CloudChange = ReturnType<typeof diffWorkspace>[number];

/** The value of one part in `s` (undefined when it doesn't exist). */
function partValue(s: AppState, c: Pick<CloudChange, "kind" | "field" | "key">): unknown {
  const field = (s as unknown as Record<string, unknown>)[c.field];
  if (c.kind === "value") return field;
  if (c.kind === "entry") return field && typeof field === "object" ? (field as Record<string, unknown>)[c.key ?? ""] : undefined;
  return Array.isArray(field) ? field.find((item) => item && item.id === c.key) : undefined;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * `target` with the given parts set to their value in `source` (removed where `source` has none).
 * New records go at the end; new list items (lists are newest first) at the front, in `source`'s order.
 */
function withPartsFrom(target: AppState, source: AppState, parts: CloudChange[]): AppState {
  if (!parts.length) return target;
  const out = { ...target } as unknown as Record<string, unknown>;
  const copied = new Set<string>();
  const own = (field: string, kind: CloudChange["kind"]) => {
    if (!copied.has(field)) {
      copied.add(field);
      const v = out[field];
      out[field] = kind === "entry" ? { ...((v && typeof v === "object" ? v : {}) as object) } : Array.isArray(v) ? [...v] : [];
    }
    return out[field];
  };
  const added = new Map<string, unknown[]>();
  for (const c of parts) {
    const value = partValue(source, c);
    if (c.kind === "value") {
      out[c.field] = value;
    } else if (c.kind === "entry") {
      const map = own(c.field, "entry") as Record<string, unknown>;
      if (value === undefined) delete map[c.key ?? ""];
      else map[c.key ?? ""] = value;
    } else {
      const list = own(c.field, c.kind) as Array<{ id: string }>;
      const at = list.findIndex((item) => item && item.id === c.key);
      if (value === undefined) {
        if (at >= 0) list.splice(at, 1);
      } else if (at >= 0) {
        list[at] = value as { id: string };
      } else {
        added.set(c.field, [...(added.get(c.field) ?? []), value]);
      }
    }
  }
  for (const [field, items] of added) {
    const order = new Map(((source as unknown as Record<string, Array<{ id: string }>>)[field] ?? []).map((item, i) => [item.id, i]));
    items.sort((a, b) => (order.get((a as { id: string }).id) ?? 0) - (order.get((b as { id: string }).id) ?? 0));
    const list = own(field, "item") as unknown[];
    if ((LIST_FIELDS as readonly string[]).includes(field)) list.unshift(...items);
    else list.push(...items);
  }
  return out as unknown as AppState;
}

/** The confirmed copy is the open workspace when nothing differs (no change waiting to be uploaded). */
function settleConfirmedCopy() {
  if (lastSyncedSnapshot && lastSyncedSnapshot !== state && !diffWorkspace(lastSyncedSnapshot, state).length) lastSyncedSnapshot = state;
}

/**
 * An upload from `prev` to `next` was confirmed for the parts `include` selects: those are now
 * what the cloud holds. Parts the cloud changed meanwhile (applied by live updates) are kept.
 */
function confirmUpload(prev: AppState, next: AppState, include: (c: CloudChange) => boolean) {
  const base = lastSyncedSnapshot;
  if (!base) return;
  const sentParts = diffWorkspace(prev, next);
  const confirmed = sentParts.filter(include);
  lastSyncedSnapshot = base === prev && confirmed.length === sentParts.length ? next : withPartsFrom(base, next, confirmed);
  settleConfirmedCopy();
}

/** `base` with one part of it replaced by what the cloud holds now, shaped the way a sign-in loads it. */
function cloudVersionOf(base: AppState, part: CloudPart): AppState {
  const out = { ...base } as unknown as Record<string, unknown>;
  if (part.kind === "workspace") {
    const shaped = normalizeShape(part.fields as Partial<AppState>, emptyState) as unknown as Record<string, unknown>;
    for (const f of WORKSPACE_FIELDS) out[f] = shaped[f];
  } else {
    // Reminder settings of older records are brought to the current shape with the account's alarm settings.
    const shaped = normalizeShape({ settings: base.settings, [part.col]: part.records } as Partial<AppState>, emptyState);
    out[part.col] = shaped[part.col];
  }
  return out as unknown as AppState;
}

/** Shows what another browser, tab or device changed (see the section comment). */
function applyCloudPart(part: CloudPart) {
  const base = lastSyncedSnapshot;
  if (!base) return;
  if (part.kind === "workspace") {
    cloudWorkspaceExists = part.exists;
    // Gone from the cloud (deleted elsewhere): nothing on screen is removed for that.
    if (!part.fields) return;
  }
  const cloud = cloudVersionOf(base, part);
  const toShow: CloudChange[] = [];
  const toConfirm: CloudChange[] = [];
  for (const c of diffWorkspace(base, cloud)) {
    const here = partValue(state, c);
    if (sameValue(here, partValue(base, c))) {
      toShow.push(c); // not changed on this page: take the cloud's
      toConfirm.push(c);
    } else if (sameValue(here, partValue(cloud, c))) {
      toConfirm.push(c); // changed here, and the cloud now has exactly that
    }
    // else: changed here and not confirmed yet: this page's version stays (and is uploaded)
  }
  if (!toConfirm.length) return;
  const wasSynced = base === state;
  state = withPartsFrom(state, cloud, toShow);
  lastSyncedSnapshot = wasSynced ? state : withPartsFrom(base, cloud, toConfirm);
  settleConfirmedCopy();
  recordPendingChanges();
  if (!toShow.length) return;
  setCurrency(state.settings.currency);
  persistLocalCache();
  emit();
  if (part.kind === "records" && (IMAGE_KINDS as string[]).includes(part.col)) loadMissingImages();
  // A reminder made by an older version of the app on another device: it becomes a task here
  // (and the change is uploaded like any other).
  if (state.reminders.length) setState((s) => rollover(s));
}

let stopListening: (() => void) | null = null;
let listenRetryTimer: number | undefined;
/** Images of records that arrived from elsewhere, already looked for in this session. */
let imagesLookedFor = new Set<string>();

/** Starts the live updates for the account just loaded (stopping any earlier ones). */
function startCloudListeners(userId: string, epoch: number) {
  endCloudListeners();
  imagesLookedFor = new Set();
  const live = () => epoch === sessionEpoch && activeUid === userId && cloudReady;
  let ended = false;
  const stop = listenToUserWorkspace(
    userId,
    (part) => {
      if (ended || !live()) return;
      // The cloud answers again: a list change waiting for the connection is sent now.
      if (listRetryTimer !== undefined) retryListsNow();
      applyCloudPart(part);
    },
    (err) => {
      if (ended) return;
      ended = true;
      stop();
      if (!live()) return;
      const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
      console.warn(`MyLifeHub: live updates stopped (${code || "error"}). Changes from other devices show after reloading.`);
      // Access refused (signed out, or the account is being deleted) is final; anything else is tried again.
      if (code !== "permission-denied" && code !== "unauthenticated") {
        listenRetryTimer = window.setTimeout(() => {
          listenRetryTimer = undefined;
          if (live()) startCloudListeners(userId, epoch);
        }, 30_000);
      }
    },
  );
  stopListening = () => {
    ended = true;
    stop();
  };
}

/** Stops the live updates (sign-out, account switch, account deletion). Nothing from them arrives afterwards. */
function endCloudListeners() {
  window.clearTimeout(listenRetryTimer);
  listenRetryTimer = undefined;
  window.clearTimeout(listRetryTimer);
  listRetryTimer = undefined;
  stopListening?.();
  stopListening = null;
}

/**
 * Records that arrived from another device may show an image this page hasn't loaded: each is
 * read once from the cloud and added to the loaded images (nothing else about storage changes).
 */
function loadMissingImages() {
  const userId = activeUid;
  const epoch = sessionEpoch;
  if (!userId || !cloudReady) return;
  for (const id of referencedFileIds(state)) {
    if (userFiles[id] || imagesLookedFor.has(id)) continue;
    imagesLookedFor.add(id);
    void fetchUserFile(userId, id)
      .then((file) => {
        if (!file || epoch !== sessionEpoch || activeUid !== userId || userFiles[id]) return;
        userFiles = { ...userFiles, [id]: file };
        emitStorage();
      })
      .catch(() => imagesLookedFor.delete(id));
  }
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
    recordPendingChanges();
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
/* Cloud storage for uploaded images: state, uploads and cleanup       */
/* ------------------------------------------------------------------ */

let userFiles: Record<string, UserFileRecord> = {};
let storageQuota: StorageQuotaState = {
  usedBytes: 0,
  limitBytes: MAX_USER_STORAGE_BYTES,
  fileCount: 0,
  legacyOverflowBytes: 0,
  actualBytes: 0,
  loaded: false,
  migrating: false,
};
let storageSnapshot = { files: userFiles, quota: storageQuota };
const storageListeners = new Set<() => void>();

function sumFileBytes(files: Record<string, UserFileRecord>): number {
  let total = 0;
  for (const f of Object.values(files)) total += f.sizeBytes;
  return total;
}

function emitStorage() {
  storageQuota = { ...storageQuota, actualBytes: sumFileBytes(userFiles) };
  storageSnapshot = { files: userFiles, quota: storageQuota };
  storageListeners.forEach((fn) => fn());
}

export function useStorageState() {
  return useSyncExternalStore(
    (cb) => {
      storageListeners.add(cb);
      return () => storageListeners.delete(cb);
    },
    () => storageSnapshot,
    () => storageSnapshot,
  );
}

export function getStorageState() {
  return storageSnapshot;
}

export function resolveImageSrc(value?: string, filesMap: Record<string, UserFileRecord> = userFiles): string | undefined {
  if (!value) return undefined;
  const id = fileIdFromRef(value);
  if (id) return filesMap[id]?.data;
  return value;
}

/** Actual bytes an item's image occupies (uploaded file, or an older inline image). */
export function getFileSizeForImage(value?: string): number {
  const id = fileIdFromRef(value);
  if (id) return userFiles[id]?.sizeBytes ?? 0;
  if (isBase64Image(value)) return imageBytes(value);
  return 0;
}

const IMAGE_KINDS: FileParentKind[] = ["savings", "wishlist", "goals"];

function computeLegacyOverflowBytes(
  s: Pick<AppState, "savings" | "wishlist" | "goals">,
  exclude?: { kind: FileParentKind; id: string },
): number {
  let total = 0;
  for (const kind of IMAGE_KINDS) {
    for (const item of s[kind]) {
      if (exclude && exclude.kind === kind && item.id === exclude.id) continue;
      if (isBase64Image(item.image)) total += imageBytes(item.image);
    }
  }
  return total;
}

/** Ids of the uploaded files that some savings goal, wishlist item or goal points at. */
function referencedFileIds(s: Pick<AppState, "savings" | "wishlist" | "goals">): Set<string> {
  const ids = new Set<string>();
  for (const kind of IMAGE_KINDS) {
    for (const item of s[kind]) {
      const id = fileIdFromRef(item.image);
      if (id) ids.add(id);
    }
  }
  return ids;
}

function resetStorageMemory(loaded = false) {
  userFiles = {};
  pendingUploads.clear();
  storageQuota = {
    usedBytes: 0,
    limitBytes: MAX_USER_STORAGE_BYTES,
    fileCount: 0,
    legacyOverflowBytes: 0,
    actualBytes: 0,
    loaded,
    migrating: false,
  };
  emitStorage();
}

/* ---- Cleanup queue ------------------------------------------------ */
/*
 * Files that may no longer be needed go on a per-account cleanup queue, kept in localStorage so
 * it survives reloads, crashes and going offline. A queued file is deleted only when:
 *  - no savings goal, wishlist item or goal points at it, neither in this device's workspace nor in
 *    the records stored in the cloud (which may include records saved from another device),
 *  - it isn't a fresh upload whose record is still being saved,
 *  - the workspace's latest changes have reached the cloud, so no device can still load a record
 *    pointing at it from there, and
 *  - its content is still what it was when it was queued: if another device has replaced the
 *    image in place since (same file id, new picture), it is kept.
 * Files that turn out to be in use are just dropped from the queue. Entries are added when an
 * image is removed or replaced by a link, a record with an image is deleted, Clear All / Reset /
 * Import replace the workspace, and before every new upload (so an upload whose record never got
 * saved, or whose result was lost with the connection, is removed later).
 */
type CleanupReason = "released" | "upload-unconfirmed";
interface CleanupEntry {
  id: string;
  reason: CleanupReason;
  at: number;
  /** Fingerprint of the content this device decided to delete (when it had the file loaded). */
  fp?: string;
}

/** How long a new upload is given for its record to be saved before it counts as orphaned. */
const UNCONFIRMED_UPLOAD_GRACE_MS = 10 * 60 * 1000;
/** Uploads started in this session, by id → start time, protected while their record is saved. */
const pendingUploads = new Map<string, number>();

const cleanupKey = (userId: string) => `mylifehub:file-cleanup:${userId}`;

function readCleanupQueue(userId: string): CleanupEntry[] {
  try {
    const raw = localStorage.getItem(cleanupKey(userId));
    const parsed = raw ? (JSON.parse(raw) as CleanupEntry[]) : [];
    return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e.id === "string" && FILE_ID_RE.test(e.id)) : [];
  } catch {
    return [];
  }
}

function writeCleanupQueue(userId: string, entries: CleanupEntry[]) {
  try {
    if (entries.length) localStorage.setItem(cleanupKey(userId), JSON.stringify(entries));
    else localStorage.removeItem(cleanupKey(userId));
  } catch {
    /* storage full or unavailable: the unlinked-file sweep still finds these files later */
  }
}

/** Fingerprint of the content of a file as this device knows it, if it has the file loaded. */
function knownFingerprint(id: string): string | undefined {
  const data = userFiles[id]?.data;
  return data ? storedDataFingerprint(data) : undefined;
}

function enqueueCleanup(userId: string, ids: string[], reason: CleanupReason) {
  if (!ids.length) return;
  const queue = readCleanupQueue(userId);
  const now = Date.now();
  for (const id of ids) {
    const fp = knownFingerprint(id);
    const existing = queue.find((e) => e.id === id);
    if (!existing) queue.push(fp ? { id, reason, at: now, fp } : { id, reason, at: now });
    else {
      if (reason === "released") existing.reason = "released";
      // Queued again: the content to delete is the one this device knows now.
      if (fp) existing.fp = fp;
    }
  }
  writeCleanupQueue(userId, queue);
}

let graceTimer: ReturnType<typeof setTimeout> | undefined;
/** Runs the cleanup again once the grace period of entries queued just now has passed. */
function scheduleCleanupAfterGrace() {
  clearTimeout(graceTimer);
  const epoch = sessionEpoch;
  graceTimer = setTimeout(() => {
    if (epoch === sessionEpoch) void processCleanupQueue();
  }, UNCONFIRMED_UPLOAD_GRACE_MS + 5_000);
  (graceTimer as unknown as { unref?: () => void }).unref?.();
}

/**
 * Queues the files that a whole-workspace replacement (Clear All, Load sample data, Import) no
 * longer needs. `usedByCloudRecords` is what the cloud's records pointed at when the workspace was
 * reloaded. A file that no record pointed at and that was written in the last few minutes may be
 * another device's new upload whose record hasn't been saved yet: it gets the grace period of an
 * unconfirmed upload (deleted later only if still unused) instead of being deleted right away.
 * "Recent" is measured against the newest storage write the server reported, not this device's
 * clock, so a wrong clock can't make a fresh upload look old.
 * Returns the ids that were deferred this way.
 */
function queueReplacedFiles(userId: string, fileIds: string[], usedByCloudRecords: Set<string>, latestWriteMs?: number): Set<string> {
  const isRecent = (id: string) => {
    const at = userFiles[id]?.syncedAtMs;
    return at === undefined || latestWriteMs === undefined || at >= latestWriteMs - UNCONFIRMED_UPLOAD_GRACE_MS;
  };
  const deferred = new Set(fileIds.filter((id) => !usedByCloudRecords.has(id) && isRecent(id)));
  enqueueCleanup(userId, fileIds.filter((id) => !deferred.has(id)), "released");
  enqueueCleanup(userId, [...deferred], "upload-unconfirmed");
  if (deferred.size) scheduleCleanupAfterGrace();
  return deferred;
}

/** Files waiting to be cleaned up for the signed-in account (for the UI and tests). */
export function pendingCleanupCount(): number {
  return activeUid ? readCleanupQueue(activeUid).length : 0;
}

function isUploadPending(id: string, now: number): boolean {
  const started = pendingUploads.get(id);
  if (started === undefined) return false;
  if (now - started < UNCONFIRMED_UPLOAD_GRACE_MS) return true;
  pendingUploads.delete(id);
  return false;
}

function withTimeout<T>(job: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    job.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/** Deletes a file; if the usage counter is behind the files, corrects it once and tries again. */
async function deleteFileWithRepair(userId: string, fileId: string, expectedFingerprint?: string) {
  try {
    return await deleteUserFileTx(userId, fileId, expectedFingerprint);
  } catch (err) {
    if (!(err instanceof StorageLedgerDriftError)) throw err;
    await reconcileStorageLedger(userId);
    return deleteUserFileTx(userId, fileId, expectedFingerprint);
  }
}

/** Uploads a file; if the usage counter is behind the files, corrects it once and tries again. */
async function uploadWithRepair(userId: string, params: Parameters<typeof uploadUserFileTx>[1]) {
  try {
    return await uploadUserFileTx(userId, params);
  } catch (err) {
    if (!(err instanceof StorageLedgerDriftError)) throw err;
    await reconcileStorageLedger(userId);
    return uploadUserFileTx(userId, params);
  }
}

export interface CleanupResult {
  deleted: number;
  /** Entries still queued (in use elsewhere, waiting for the cloud, or failed). */
  remaining: number;
}

let cleanupChain: Promise<CleanupResult> = Promise.resolve({ deleted: 0, remaining: 0 });

/** Processes the cleanup queue (one run at a time). Safe to call any time; never throws. */
export function processCleanupQueue(): Promise<CleanupResult> {
  cleanupChain = cleanupChain.then(runCleanup, runCleanup);
  return cleanupChain;
}

let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
/** Runs the cleanup shortly, after the change that queued a file has been applied. */
function scheduleCleanupSoon() {
  clearTimeout(cleanupTimer);
  cleanupTimer = setTimeout(() => void processCleanupQueue(), 1500);
}

async function runCleanup(): Promise<CleanupResult> {
  const userId = activeUid;
  const epoch = sessionEpoch;
  if (!userId || !cloudReady) return { deleted: 0, remaining: userId ? readCleanupQueue(userId).length : 0 };
  let queue = readCleanupQueue(userId);
  if (!queue.length) return { deleted: 0, remaining: 0 };

  // "released": explicitly no longer needed, deleted as soon as nothing points at it.
  // "upload-unconfirmed": a new upload whose record may still be on its way; given time first.
  const isDue = (e: CleanupEntry, refs: Set<string>, now: number) =>
    !refs.has(e.id) && (e.reason === "released" || (!isUploadPending(e.id, now) && now - e.at >= UNCONFIRMED_UPLOAD_GRACE_MS));

  // Files that are in use are no longer cleanup candidates (and their uploads are confirmed).
  let refs = referencedFileIds(state);
  for (const id of refs) pendingUploads.delete(id);
  queue = queue.filter((e) => !refs.has(e.id));
  writeCleanupQueue(userId, queue);
  if (!queue.some((e) => isDue(e, refs, Date.now()))) return { deleted: 0, remaining: queue.length };

  // The cloud copy of the workspace must not still point at a file before it is deleted.
  const synced = await withTimeout(flushCloudSync(), 20_000, false);
  if (!synced || epoch !== sessionEpoch || activeUid !== userId) return { deleted: 0, remaining: readCleanupQueue(userId).length };

  // Another device may have saved records that this device hasn't loaded. Whatever this device's
  // copy says, a file that any record stored in the cloud points at is in use and is kept. If the
  // records can't be read, nothing is deleted now.
  let cloudRefs: Set<string>;
  try {
    cloudRefs = await fetchCloudImageRefs(userId);
  } catch {
    return { deleted: 0, remaining: readCleanupQueue(userId).length };
  }
  if (epoch !== sessionEpoch || activeUid !== userId) return { deleted: 0, remaining: readCleanupQueue(userId).length };

  let deleted = 0;
  refs = referencedFileIds(state);
  for (const id of cloudRefs) refs.add(id);
  for (const entry of readCleanupQueue(userId)) {
    if (epoch !== sessionEpoch || activeUid !== userId) break;
    if (refs.has(entry.id)) {
      writeCleanupQueue(userId, readCleanupQueue(userId).filter((e) => e.id !== entry.id));
      continue;
    }
    if (!isDue(entry, refs, Date.now())) continue;
    try {
      const res = await deleteFileWithRepair(userId, entry.id, entry.fp);
      if (epoch !== sessionEpoch || activeUid !== userId) break;
      writeCleanupQueue(userId, readCleanupQueue(userId).filter((e) => e.id !== entry.id));
      // Replaced in place by another device since it was queued: a new picture, so it is kept.
      // (If nothing ends up using it, the unlinked-file sweep removes it later.)
      if (res.changed) continue;
      if (userFiles[entry.id]) {
        const next = { ...userFiles };
        delete next[entry.id];
        userFiles = next;
      }
      storageQuota = { ...storageQuota, usedBytes: res.usedBytes, fileCount: res.fileCount };
      emitStorage();
      if (res.deleted) deleted += 1;
    } catch (err) {
      // Offline or refused: keep it queued and try again later (next sign-in, or back online).
      if ((err as { code?: string })?.code === "unavailable") break;
    }
  }
  return { deleted, remaining: readCleanupQueue(userId).length };
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (!activeUid || !cloudReady) return;
    // An upload that failed while the connection was down is tried again now.
    if (cloudSyncError && pendingUnits.length) scheduleCloudSync();
    else if (listRetryTimer !== undefined) retryListsNow();
    void processCleanupQueue();
  });
}

/**
 * Queues every uploaded file that nothing points at and that was last written at least `graceMs`
 * ago, then cleans them up. The default (24 hours) leaves time for a record saved on another
 * device to arrive; Settings uses 10 minutes when the user asks for a cleanup.
 */
export async function sweepUnlinkedFiles(graceMs = ORPHAN_GRACE_MS): Promise<CleanupResult> {
  if (!activeUid || !cloudReady) return { deleted: 0, remaining: 0 };
  const refs = referencedFileIds(state);
  const now = Date.now();
  const stale = Object.values(userFiles)
    .filter((f) => !refs.has(f.id) && !isUploadPending(f.id, now) && (f.syncedAtMs ?? now) + graceMs <= now)
    .map((f) => f.id);
  enqueueCleanup(activeUid, stale, "released");
  return processCleanupQueue();
}

/** Uploaded files that no record points at (shown in Settings). */
export function unlinkedFiles(): UserFileRecord[] {
  const refs = referencedFileIds(state);
  return Object.values(userFiles).filter((f) => !refs.has(f.id));
}

/**
 * Reloads the file list and counter from the server, so this device also knows images uploaded
 * from another device since sign-in. Returns false when the server couldn't be reached (the list
 * this session already has is kept then).
 */
async function refreshFileList(): Promise<boolean> {
  if (!(activeUid && cloudReady)) return false;
  const userId = activeUid;
  try {
    const snap = await fetchUserFilesAndQuota(userId);
    if (activeUid !== userId) return false;
    userFiles = snap.files;
    storageQuota = { ...storageQuota, usedBytes: snap.usedBytes, fileCount: snap.fileCount };
    emitStorage();
    return true;
  } catch {
    return false;
  }
}

/* ---- Moving older inline images into cloud storage ----------------- */

async function migrateInlineImages(
  userId: string,
  epoch: number,
  source: AppState,
): Promise<{ next: AppState; migratedCount: number; legacyOverflowBytes: number }> {
  let migratedCount = 0;
  let legacyOverflowBytes = 0;

  const migrateList = async <T extends { id: string; image?: string }>(kind: FileParentKind, list: T[], getLabel: (item: T) => string): Promise<T[]> => {
    let changed = false;
    const out: T[] = [];
    for (const item of list) {
      if (!isBase64Image(item.image)) {
        out.push(item);
        continue;
      }
      const bytes = imageBytes(item.image);
      // The file id comes from the record, so a migration interrupted after uploading is resumed
      // by reusing that file rather than uploading a duplicate.
      const fileId = migrationFileId(kind, item.id);
      const existing = userFiles[fileId];
      if (existing && existing.data === item.image) {
        out.push({ ...item, image: toFileRef(fileId) });
        migratedCount += 1;
        changed = true;
        continue;
      }
      const fits =
        isStorableImage(item.image) &&
        bytes <= MAX_SINGLE_FILE_BYTES &&
        storageQuota.usedBytes - (existing?.sizeBytes ?? 0) + bytes <= MAX_USER_STORAGE_BYTES;
      if (!fits) {
        legacyOverflowBytes += bytes;
        out.push(item);
        continue;
      }
      const res = await uploadWithRepair(userId, { fileId, name: getLabel(item), data: item.image, parentKind: kind, parentId: item.id });
      assertCurrentSession(epoch);
      userFiles = { ...userFiles, [res.file.id]: { ...res.file, syncedAtMs: Date.now() } };
      storageQuota = { ...storageQuota, usedBytes: res.usedBytes, fileCount: res.fileCount };
      emitStorage();
      migratedCount += 1;
      changed = true;
      out.push({ ...item, image: toFileRef(res.file.id) });
    }
    return changed ? out : list;
  };

  const savings = await migrateList("savings", source.savings, (g) => g.name || "Savings image");
  const wishlist = await migrateList("wishlist", source.wishlist, (w) => w.name || "Wishlist image");
  const goals = await migrateList("goals", source.goals, (g) => g.title || "Goal image");
  if (migratedCount === 0) return { next: source, migratedCount: 0, legacyOverflowBytes };
  return { next: { ...source, savings, wishlist, goals }, migratedCount, legacyOverflowBytes };
}

/* ---- Saving an item's image ----------------------------------------- */

/**
 * Saves (uploads, replaces, or removes) an item's image when its editor is submitted, and returns
 * the value to store on the record. Cancelled editors never call this, so cancelled uploads use no
 * storage. An item that already has an uploaded file has it replaced in place: the record keeps
 * pointing at the same file, so nothing can be left behind whatever fails. A file that is no
 * longer needed (image removed or replaced by a link) is queued and deleted once the saved record
 * has reached the cloud.
 */
export async function saveItemImage(params: {
  parentKind: FileParentKind;
  parentId: string;
  prevImage?: string;
  nextImage?: string;
  label: string;
}): Promise<string | undefined> {
  const cleanNext = params.nextImage?.trim() || undefined;
  const cleanPrev = params.prevImage?.trim() || undefined;
  if (cleanNext === cleanPrev) return cleanNext;
  const prevFileId = fileIdFromRef(cleanPrev);
  const exclude = { kind: params.parentKind, id: params.parentId };

  if (isBase64Image(cleanNext)) {
    if (!isStorableImage(cleanNext)) {
      throw new StorageQuotaError("invalid-file", "That image couldn't be read. Try a different file.");
    }
    const sizeBytes = imageBytes(cleanNext);
    const replacedBytes = prevFileId ? (userFiles[prevFileId]?.sizeBytes ?? 0) : isBase64Image(cleanPrev) ? imageBytes(cleanPrev) : 0;
    const effectiveUsed = storageQuota.usedBytes + storageQuota.legacyOverflowBytes;
    const fit = canFitUpload(effectiveUsed, sizeBytes, replacedBytes, storageQuota.limitBytes);
    if (!fit.ok) {
      if (sizeBytes > MAX_SINGLE_FILE_BYTES) {
        throw new StorageQuotaError(
          "file-too-large",
          `This image (${formatFileSize(sizeBytes)}) is larger than the ${formatFileSize(MAX_SINGLE_FILE_BYTES)} per-image limit.`,
          sizeBytes,
        );
      }
      const available = Math.max(0, storageQuota.limitBytes - Math.max(0, effectiveUsed - replacedBytes));
      throw new StorageQuotaError(
        "quota-exceeded",
        `Not enough cloud storage. This image needs ${formatFileSize(sizeBytes)}, and you have ${formatFileSize(available)} available.`,
        sizeBytes,
        available,
      );
    }

    const replaceInPlace = Boolean(prevFileId && userFiles[prevFileId]);
    const targetFileId = replaceInPlace ? prevFileId! : uid("img_");
    const nextLegacyOverflow = computeLegacyOverflowBytes(state, exclude);

    if (activeUid && cloudReady) {
      const userId = activeUid;
      if (!replaceInPlace) {
        pendingUploads.set(targetFileId, Date.now());
        enqueueCleanup(userId, [targetFileId], "upload-unconfirmed");
      }
      let res: Awaited<ReturnType<typeof uploadUserFileTx>>;
      try {
        res = await uploadWithRepair(userId, {
          fileId: targetFileId,
          name: params.label,
          data: cleanNext,
          parentKind: params.parentKind,
          parentId: params.parentId,
        });
      } catch (err) {
        // Nothing points at this new file (the editor stops here), so if it was stored anyway and
        // only the result was lost with the connection, it is removed by the queue.
        pendingUploads.delete(targetFileId);
        enqueueCleanup(userId, [targetFileId], "released");
        scheduleCleanupSoon();
        throw err;
      }
      if (activeUid !== userId) return toFileRef(targetFileId);
      userFiles = { ...userFiles, [res.file.id]: { ...res.file, syncedAtMs: Date.now() } };
      storageQuota = { ...storageQuota, usedBytes: res.usedBytes, fileCount: res.fileCount, legacyOverflowBytes: nextLegacyOverflow };
      emitStorage();
    } else {
      const prevRecord = userFiles[targetFileId];
      const record: UserFileRecord = {
        id: targetFileId,
        name: (params.label || "Image").trim().slice(0, 200) || "Image",
        mimeType: extractMimeType(cleanNext),
        data: cleanNext,
        sizeBytes,
        parentKind: params.parentKind,
        parentId: params.parentId,
        createdAt: prevRecord?.createdAt ?? new Date().toISOString(),
      };
      userFiles = { ...userFiles, [targetFileId]: record };
      storageQuota = {
        ...storageQuota,
        usedBytes: Math.max(0, storageQuota.usedBytes + sizeBytes - (prevRecord?.sizeBytes ?? 0)),
        fileCount: prevRecord ? storageQuota.fileCount : storageQuota.fileCount + 1,
        legacyOverflowBytes: nextLegacyOverflow,
      };
      emitStorage();
    }
    return toFileRef(targetFileId);
  }

  // Image removed or replaced by a web link.
  if (prevFileId) releaseFiles([prevFileId]);
  else if (isBase64Image(cleanPrev)) {
    storageQuota = { ...storageQuota, legacyOverflowBytes: computeLegacyOverflowBytes(state, exclude) };
    emitStorage();
  }
  return cleanNext;
}

/** Marks files as no longer needed: queued in cloud mode, dropped from memory otherwise. */
function releaseFiles(ids: string[]) {
  if (!ids.length) return;
  if (activeUid && cloudReady) {
    enqueueCleanup(activeUid, ids, "released");
    scheduleCleanupSoon();
    return;
  }
  const next = { ...userFiles };
  let freed = 0;
  for (const id of ids) {
    if (next[id]) {
      freed += next[id].sizeBytes;
      delete next[id];
    }
  }
  userFiles = next;
  storageQuota = {
    ...storageQuota,
    usedBytes: Math.max(0, storageQuota.usedBytes - freed),
    fileCount: Object.keys(next).length,
  };
  emitStorage();
}

/**
 * Deletes an uploaded file from Settings: first detaches it from any item, then deletes it once
 * that change has reached the cloud. Returns:
 * - "deleted": done;
 * - "waiting": the deletion has to wait (e.g. offline); it then happens automatically later;
 * - "in-use": a record stored in the cloud (saved from another device) still uses the image, so
 *   it was kept.
 */
export async function deleteUploadedFile(fileId: string): Promise<"deleted" | "waiting" | "in-use"> {
  const ref = toFileRef(fileId);
  setState((s) => ({
    ...s,
    savings: s.savings.map((g) => (g.image === ref ? { ...g, image: undefined } : g)),
    wishlist: s.wishlist.map((w) => (w.image === ref ? { ...w, image: undefined } : w)),
    goals: s.goals.map((g) => (g.image === ref ? { ...g, image: undefined } : g)),
  }));
  if (!(activeUid && cloudReady)) {
    releaseFiles([fileId]);
    return "deleted";
  }
  const userId = activeUid;
  enqueueCleanup(userId, [fileId], "released");
  await processCleanupQueue();
  if (!userFiles[fileId]) return "deleted";
  // Still queued: waiting for the connection. Dropped from the queue: something still uses it.
  return readCleanupQueue(userId).some((e) => e.id === fileId) ? "waiting" : "in-use";
}

/** Thrown when Clear All, Reset or Import can't load the latest cloud data first (nothing was changed). */
export class CloudReloadError extends Error {
  constructor() {
    super("The latest data couldn't be loaded from the cloud, so nothing was changed. Check your connection and try again.");
    this.name = "CloudReloadError";
  }
}

/**
 * Before replacing the whole workspace (Clear All, Load sample data, Import): uploads this device's
 * pending edits, then reloads the records, settings and image list from the server and makes them
 * this device's state and sync baseline. The replacement is then synced as a difference from what
 * the cloud really holds, so records created or changed on another device since this one loaded
 * are replaced (or removed) too, instead of surviving while their images are deleted.
 * Throws CloudReloadError when the cloud can't be reached; nothing has been changed then.
 */
async function reloadWorkspaceFromCloud(): Promise<{ usedByCloudRecords: Set<string>; latestWriteMs?: number }> {
  const userId = activeUid;
  const epoch = sessionEpoch;
  if (!userId || !cloudReady) throw new CloudReloadError();
  const pending = cloudSyncTimer !== undefined || syncInFlight !== null || lastSyncedSnapshot !== state;
  if (pending && !(await withTimeout(flushCloudSync(), 20_000, false))) throw new CloudReloadError();
  assertCurrentSession(epoch);
  let remote: Awaited<ReturnType<typeof fetchUserWorkspace>>;
  let filesRes: Awaited<ReturnType<typeof fetchUserFilesAndQuota>>;
  try {
    [remote, filesRes] = await Promise.all([fetchUserWorkspace(userId), fetchUserFilesAndQuota(userId)]);
  } catch {
    assertCurrentSession(epoch);
    throw new CloudReloadError();
  }
  assertCurrentSession(epoch);
  userFiles = filesRes.files;
  storageQuota = { ...storageQuota, usedBytes: filesRes.usedBytes, fileCount: filesRes.fileCount };
  if (remote.exists && remote.rawState) {
    cloudWorkspaceExists = remote.workspaceExists !== false;
    const fromCloud = normalizeShape(remote.rawState, emptyState);
    // Same upkeep as at sign-in; `announcements` are the only part not stored in the cloud.
    const live: AppState = { ...rollover(fromCloud), announcements: state.announcements };
    lastSyncedSnapshot = fromCloud;
    state = live;
    recordPendingChanges();
    setCurrency(state.settings.currency);
    persistLocalCache();
    scheduleCloudSync();
    emit();
  }
  storageQuota = { ...storageQuota, legacyOverflowBytes: computeLegacyOverflowBytes(state) };
  emitStorage();
  return { usedByCloudRecords: referencedFileIds(state), latestWriteMs: filesRes.latestWriteMs };
}

/**
 * Replaces the whole workspace with `candidate` (a backup or older local data whose images are
 * inline data URLs), moving its images into cloud storage without ever leaving a record that
 * points at a missing file:
 * - If the new images fit next to the current ones, they are all uploaded FIRST; the workspace is
 *   switched only when every upload succeeded (otherwise nothing changes), and the old files are
 *   deleted afterwards.
 * - Otherwise the workspace is switched with those images detached, the old files are deleted
 *   once that has reached the cloud, and the images are then uploaded and re-attached one by one.
 *   An interruption leaves records without their picture (import again to restore them).
 * Leftover uploads and old files are always on the cleanup queue, so nothing stays orphaned.
 * Returns null on success, or a message for the user.
 */
const NOTHING_CHANGED = "The backup couldn't be restored, so nothing was changed.";

async function replaceWorkspaceInCloud(candidate: AppState): Promise<string | null> {
  const userId = activeUid!;
  const epoch = sessionEpoch;
  let reloaded: Awaited<ReturnType<typeof reloadWorkspaceFromCloud>>;
  try {
    reloaded = await reloadWorkspaceFromCloud();
  } catch (err) {
    if (err instanceof CloudReloadError) return `${NOTHING_CHANGED} The latest data couldn't be loaded from the cloud. Check your connection and try again.`;
    throw err;
  }
  assertCurrentSession(epoch);
  type Pending = { kind: FileParentKind; id: string; label: string; data: string };
  const images: Pending[] = [];
  for (const g of candidate.savings) if (isBase64Image(g.image)) images.push({ kind: "savings", id: g.id, label: g.name, data: g.image });
  for (const w of candidate.wishlist) if (isBase64Image(w.image)) images.push({ kind: "wishlist", id: w.id, label: w.name, data: w.image });
  for (const g of candidate.goals) if (isBase64Image(g.image)) images.push({ kind: "goals", id: g.id, label: g.title, data: g.image });
  const oldFileIds = Object.keys(userFiles);
  const newBytes = images.reduce((n, it) => n + imageBytes(it.data), 0);
  const free = storageQuota.limitBytes - storageQuota.usedBytes;
  const key = (kind: FileParentKind, id: string) => `${kind}:${id}`;
  const attached = new Map<string, string>();
  const attempted: string[] = [];

  const upload = async (it: Pending) => {
    const fileId = uid("img_");
    attempted.push(fileId);
    pendingUploads.set(fileId, Date.now());
    enqueueCleanup(userId, [fileId], "upload-unconfirmed");
    const res = await uploadWithRepair(userId, { fileId, name: it.label || "Image", data: it.data, parentKind: it.kind, parentId: it.id });
    assertCurrentSession(epoch);
    userFiles = { ...userFiles, [fileId]: { ...res.file, syncedAtMs: Date.now() } };
    storageQuota = { ...storageQuota, usedBytes: res.usedBytes, fileCount: res.fileCount };
    emitStorage();
    attached.set(key(it.kind, it.id), fileId);
    return fileId;
  };
  const withImages = (s: AppState, mode: "attach" | "detach"): AppState => {
    const map = <T extends { id: string; image?: string }>(kind: FileParentKind, list: T[]) =>
      list.map((item) => {
        if (!isBase64Image(item.image)) return item;
        const fileId = attached.get(key(kind, item.id));
        if (fileId) return { ...item, image: toFileRef(fileId) };
        return mode === "detach" ? { ...item, image: undefined } : item;
      });
    return { ...s, savings: map("savings", s.savings), wishlist: map("wishlist", s.wishlist), goals: map("goals", s.goals) };
  };
  const releaseUploads = () => {
    for (const fileId of attempted) pendingUploads.delete(fileId);
  };
  /** Uploads from this import that no record points at are deleted right away. */
  const releaseUnattached = () => {
    const used = new Set(attached.values());
    enqueueCleanup(userId, attempted.filter((id) => !used.has(id)), "released");
  };

  if (newBytes <= free) {
    try {
      for (const it of images) await upload(it);
    } catch (err) {
      if (err instanceof StaleSessionError) throw err;
      releaseUploads();
      enqueueCleanup(userId, attempted, "released");
      void processCleanupQueue();
      const reason = err instanceof StorageQuotaError ? err.message : describeCloudError(err);
      return `${NOTHING_CHANGED} ${reason}`;
    }
    setState(() => withImages(candidate, "attach"));
    releaseUploads();
    queueReplacedFiles(userId, oldFileIds, reloaded.usedByCloudRecords, reloaded.latestWriteMs);
    await processCleanupQueue();
    assertCurrentSession(epoch);
    if (cloudSyncError) {
      return "Your backup was restored on this device but hasn't reached the cloud yet. It will upload automatically when the connection is back.";
    }
    return null;
  }

  // Not enough room for the old and new images at once.
  setState(() => withImages(candidate, "detach"));
  const deferred = queueReplacedFiles(userId, oldFileIds, reloaded.usedByCloudRecords, reloaded.latestWriteMs);
  const cleaned = await processCleanupQueue();
  assertCurrentSession(epoch);
  if (oldFileIds.some((id) => !deferred.has(id) && userFiles[id])) {
    return `Your records were restored, but ${images.length} image${images.length === 1 ? "" : "s"} couldn't be yet because the old images couldn't be removed from the cloud (${cleaned.remaining} waiting). Import the backup again once you're online to add them.`;
  }
  let missing = 0;
  for (const it of images) {
    try {
      const fileId = await upload(it);
      const ref = toFileRef(fileId);
      setState((s) => ({
        ...s,
        [it.kind]: (s[it.kind] as Array<{ id: string; image?: string }>).map((x) => (x.id === it.id ? { ...x, image: ref } : x)),
      }));
    } catch (err) {
      if (err instanceof StaleSessionError) throw err;
      missing += 1;
    }
  }
  releaseUploads();
  releaseUnattached();
  await processCleanupQueue();
  if (missing) {
    return `Your backup was restored, but ${missing} of ${images.length} images couldn't be uploaded. Import the backup again to add them.`;
  }
  return null;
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
  endCloudListeners();
  window.clearTimeout(saveTimer);
  cancelScheduledSync();
  activeUid = userId;
  cloudReady = false;
  cloudWorkspaceExists = true;
  pendingNewWorkspace = false;
  lastSyncedSnapshot = null;
  cloudSyncError = null;
  lastRecovery = null;
  unannouncedConflicts = 0; // a previous account's, if its app never showed: not this account's to report
  resetPendingMemory();
  resetStorageMemory(false);
  updateSyncStatus();

  const cached = readLocalJson(userCacheKey(userId));
  state = loadingPlaceholder(cached);
  setCurrency(state.settings.currency);
  emit();

  const ownLocalWork = cached ? normalizeState(cached, emptyState) : null;
  try {
    // An account whose deletion started can't be used anymore; offer to finish deleting it.
    const deletion = await fetchDeletionStatus(userId).catch(() => null);
    assertCurrentSession(epoch);
    if (deletion) throw new AccountDeletionPendingError();
    return await hydrateFromCloud(user, epoch, ownLocalWork && hasUserRecords(ownLocalWork) ? ownLocalWork : null);
  } catch (err) {
    if (err instanceof AccountDeletionPendingError) throw err;
    // Access denied may mean this account's deletion started but didn't finish: say so instead
    // of a generic error, so the user can finish it.
    const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
    if (code === "permission-denied" && epoch === sessionEpoch) {
      const deletion = await fetchDeletionStatus(userId).catch(() => null);
      if (deletion && epoch === sessionEpoch) throw new AccountDeletionPendingError();
    }
    if (epoch === sessionEpoch && !(err instanceof StaleSessionError)) cloudSyncError = describeCloudError(err);
    throw err;
  }
}

function adoptWorkspace(userId: string, fromCloud: AppState, hydrated: AppState): boolean {
  state = hydrated;
  lastSyncedSnapshot = fromCloud;
  cloudReady = true;
  pendingNewWorkspace = false;
  const kept = recordPendingChanges();
  setCurrency(state.settings.currency);
  writeUserCache(userId, state);
  emit();
  if (hydrated !== fromCloud) scheduleCloudSync();
  const epoch = sessionEpoch;
  // From now on, changes saved in other browsers, tabs and devices show here as they happen.
  startCloudListeners(userId, epoch);
  // Finish any cleanup left from an earlier session, then remove long-unlinked files.
  setTimeout(() => {
    if (epoch !== sessionEpoch || activeUid !== userId) return;
    void processCleanupQueue().then(() => {
      if (epoch === sessionEpoch && activeUid === userId) return sweepUnlinkedFiles(ORPHAN_GRACE_MS);
    });
  }, 2000);
  return kept;
}

/* Changes recovered at sign-in that another device had changed first (the newer version was kept). */
let unannouncedConflicts = 0;
const conflictListeners = new Set<(count: number) => void>();

/**
 * Calls `listener` with the number of changes from this device that weren't applied at sign-in
 * because another device had changed (or deleted) the same thing first. A count that arrived
 * before anyone listened is delivered right away. Returns the unsubscribe function.
 */
export function subscribeRecoveryConflicts(listener: (count: number) => void): () => void {
  conflictListeners.add(listener);
  if (unannouncedConflicts) {
    const count = unannouncedConflicts;
    unannouncedConflicts = 0;
    listener(count);
  }
  return () => conflictListeners.delete(listener);
}

/** What the last sign-in recovered from changes kept on this device (null when there were none). */
export function getLastRecovery(): RecoveryReport | null {
  return lastRecovery;
}

/**
 * After a sign-in applied changes kept on this device: those are now part of this page's own
 * pending changes (written by adoptWorkspace), so the copies kept by the closed pages they came
 * from are removed. (`journals` holds only those: open pages' changes are never taken over.)
 */
function finishRecovery(userId: string, journals: PendingJournal[], report: RecoveryReport, ownKept: boolean) {
  lastRecovery = report;
  if (ownKept) removePendingJournals(userId, journals.map((j) => j.page).filter((p) => p !== PAGE_ID));
  if (report.conflicts.length) {
    console.warn(`MyLifeHub: ${report.conflicts.length} change(s) from this device weren't applied: another device changed the same thing first.`);
    if (conflictListeners.size) conflictListeners.forEach((l) => l(report.conflicts.length));
    else unannouncedConflicts += report.conflicts.length;
  }
}

async function hydrateFromCloud(user: User, epoch: number, ownLocalWork: AppState | null): Promise<AuthenticatedBindResult> {
  const userId = user.uid;
  const [profileRes, remote, filesRes] = await Promise.all([
    syncUserProfile(user),
    fetchUserWorkspace(userId),
    fetchUserFilesAndQuota(userId),
  ]);
  assertCurrentSession(epoch);
  userFiles = filesRes.files;
  storageQuota = {
    usedBytes: filesRes.usedBytes,
    limitBytes: filesRes.limitBytes,
    fileCount: filesRes.fileCount,
    legacyOverflowBytes: 0,
    actualBytes: filesRes.actualBytes,
    loaded: true,
    migrating: false,
  };
  emitStorage();
  // Reconcile the usage counter with the stored files. With the current rules they always match;
  // a counter left behind by older data is raised to the real total (it can only go up).
  if (filesRes.ledgerExists && (filesRes.actualBytes > filesRes.usedBytes || filesRes.actualCount > filesRes.fileCount)) {
    try {
      const fixed = await reconcileStorageLedger(userId);
      assertCurrentSession(epoch);
      storageQuota = { ...storageQuota, usedBytes: fixed.usedBytes, fileCount: fixed.fileCount };
      emitStorage();
    } catch (err) {
      if (err instanceof StaleSessionError) throw err;
    }
  }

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
    cloudWorkspaceExists = remote.workspaceExists !== false;
    // `fromCloud` is what the cloud holds. The daily upkeep (repeating bills and reminders moved
    // forward, completed tasks past 30 days removed, this month's budget recorded) is applied on
    // top and then uploaded as a normal diff, so the cloud copy doesn't stay behind.
    const fromCloud = normalizeShape(remote.rawState, emptyState);
    // Changes this device made that the cloud never confirmed (e.g. the app was closed right
    // after an edit) are applied on top, unless another device changed the same thing since.
    // Changes of pages still open are left to those pages (see recoverableJournals).
    const journals = await recoverableJournals(userId);
    assertCurrentSession(epoch);
    const recovered = journals.length ? applyPendingChanges(fromCloud, journals) : null;
    let hydrated = rollover(recovered ? recovered.state : fromCloud);
    if (!hydrated.settings.name && user.displayName) {
      hydrated = { ...hydrated, settings: { ...hydrated.settings, name: user.displayName.slice(0, 30) } };
    }
    const hasInlineLegacy =
      hydrated.savings.some((g) => isBase64Image(g.image)) ||
      hydrated.wishlist.some((w) => isBase64Image(w.image)) ||
      hydrated.goals.some((g) => isBase64Image(g.image));
    if (hasInlineLegacy) {
      storageQuota = { ...storageQuota, migrating: true };
      emitStorage();
      try {
        const migrated = await migrateInlineImages(userId, epoch, hydrated);
        assertCurrentSession(epoch);
        hydrated = migrated.next;
        storageQuota = {
          ...storageQuota,
          migrating: false,
          legacyOverflowBytes: migrated.legacyOverflowBytes,
        };
        emitStorage();
      } catch (err) {
        storageQuota = {
          ...storageQuota,
          migrating: false,
          legacyOverflowBytes: computeLegacyOverflowBytes(hydrated),
        };
        emitStorage();
        if (err instanceof StaleSessionError) throw err;
      }
    }
    const kept = adoptWorkspace(userId, fromCloud, hydrated);
    if (recovered) finishRecovery(userId, journals, recovered.report, kept);
    return { onboarding: onboardingFor(hydrated.settings.currency || null), hadExistingWorkspace: true, workspaceReady: true };
  }

  // No workspace in the cloud (the account's data was deleted): changes kept for it are void.
  removePendingJournals(userId);

  if (ownLocalWork) {
    // This account's own records, saved in this browser while cloud sync wasn't working.
    const created = await createWorkspaceIfMissing(userId, ownLocalWork, false);
    assertCurrentSession(epoch);
    if (!created) return hydrateFromCloud(user, epoch, null); // appeared meanwhile: load it instead
    storageQuota = { ...storageQuota, migrating: true };
    emitStorage();
    const migrated = await migrateInlineImages(userId, epoch, ownLocalWork);
    assertCurrentSession(epoch);
    const toUpload: AppState =
      migrated.legacyOverflowBytes > 0
        ? {
            ...migrated.next,
            savings: migrated.next.savings.map((g) => (isBase64Image(g.image) ? { ...g, image: undefined } : g)),
            wishlist: migrated.next.wishlist.map((w) => (isBase64Image(w.image) ? { ...w, image: undefined } : w)),
            goals: migrated.next.goals.map((g) => (isBase64Image(g.image) ? { ...g, image: undefined } : g)),
          }
        : migrated.next;
    storageQuota = { ...storageQuota, migrating: false, legacyOverflowBytes: 0 };
    emitStorage();
    await writeFullWorkspace(userId, toUpload, false, { includeWorkspace: false });
    assertCurrentSession(epoch);
    adoptWorkspace(userId, toUpload, toUpload);
    return { onboarding: onboardingFor(toUpload.settings.currency || null), hadExistingWorkspace: true, workspaceReady: true };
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
  const check = validateBackupImages(next, MAX_USER_STORAGE_BYTES);
  if (!check.ok) {
    throw new StorageQuotaError("quota-exceeded", check.error ?? "Legacy data exceeds your 5 MiB cloud image storage allowance.");
  }
  // Same path as importing a backup: never deletes the current images before the new ones are safe.
  const problem = await replaceWorkspaceInCloud(next);
  assertCurrentSession(epoch);
  if (problem?.startsWith(NOTHING_CHANGED)) throw new Error(problem.replace("The backup", "Your local data"));
  setCurrency(state.settings.currency);
  try {
    localStorage.setItem(MIGRATED_OWNER_KEY, userId);
  } catch {
    /* ignore */
  }
  writeUserCache(userId, state);
  if (problem) throw new Error(problem.replace("backup", "local data"));
  return true;
}

/**
 * Signs the store out: uploads pending edits for the account that made them, then drops the
 * account's data from memory. Its cloud data and its own (UID-keyed) cache stay intact.
 */
/**
 * Stops everything that could write for the current account (cloud sync, local cache, image
 * cleanup) once its deletion has started (the account is locked then). The data stays on screen
 * until the app moves on; nothing of it is saved anywhere.
 */
export function suspendForAccountDeletion(): void {
  sessionEpoch += 1;
  endCloudListeners();
  window.clearTimeout(saveTimer);
  cancelScheduledSync();
  clearTimeout(cleanupTimer);
  clearTimeout(graceTimer);
  cloudReady = false;
  pendingNewWorkspace = false;
  activeUid = null;
  lastSyncedSnapshot = null;
  cloudSyncError = null;
  resetPendingMemory();
  resetStorageMemory(false);
  updateSyncStatus();
}

/**
 * Removes everything this browser stored for one deleted account: its cached workspace, its
 * unconfirmed changes (from every page), its image cleanup queue, the legacy-import marker and the
 * theme snapshot if they came from it. Other accounts' data and shared settings are left alone.
 */
export function forgetAccountLocally(userId: string): void {
  removePendingJournals(userId);
  try {
    const hadCache = localStorage.getItem(userCacheKey(userId)) !== null;
    localStorage.removeItem(userCacheKey(userId));
    localStorage.removeItem(cleanupKey(userId));
    if (localStorage.getItem(MIGRATED_OWNER_KEY) === userId) localStorage.removeItem(MIGRATED_OWNER_KEY);
    // The theme snapshot is written by whichever account was open last, which is this one.
    if (hadCache) localStorage.removeItem(LAST_THEME_KEY);
  } catch {
    /* ignore storage errors */
  }
  if (activeUid === userId) suspendForAccountDeletion();
}

/** True when the cloud has confirmed every change in the open workspace (nothing waiting or uploading). */
function workspaceFullySynced(): boolean {
  return cloudReady && lastSyncedSnapshot === state && cloudSyncTimer === undefined && !syncInFlight && !cloudSyncError;
}

/** Whether the cloud has every change of the open account (see uploadBeforeSignOut). */
export interface SaveReport {
  /** An account's workspace was open, so there was something that could need saving. */
  live: boolean;
  /** The cloud confirmed every change: nothing is waiting, uploading, refused or failed. */
  saved: boolean;
  /** Why not, for the user (null when saved, or when no workspace was open). */
  problem: string | null;
}

const NOTHING_OPEN: SaveReport = { live: false, saved: false, problem: null };
const NOT_UPLOADED_YET = "Some changes haven't reached the cloud yet.";

function saveReport(): SaveReport {
  if (!activeUid || !cloudReady) return NOTHING_OPEN;
  const saved = workspaceFullySynced();
  return { live: true, saved, problem: saved ? null : (cloudSyncError ?? NOT_UPLOADED_YET) };
}

/**
 * Uploads every waiting change now and says whether the cloud confirmed all of them. Run before
 * logging out, while still signed in, so the user can decide what to do if something isn't saved.
 * (While offline it waits for the connection, as signing out does.)
 */
export async function uploadBeforeSignOut(): Promise<SaveReport> {
  const userId = activeUid;
  if (!userId || !cloudReady) return NOTHING_OPEN;
  await flushCloudSync();
  return activeUid === userId ? saveReport() : NOTHING_OPEN;
}

/**
 * Signs the store out, and resolves with what the cloud confirmed (see SaveReport). Pending edits
 * are uploaded first. When the cloud confirms it has everything,
 * this device's copy of the account's workspace is removed (it loads from the cloud at the next
 * sign-in). When it doesn't (an error, or another tab's sign-out cut the upload short), the copy is
 * kept under the account's own key, as before, so signing out never deletes edits the cloud
 * doesn't have. While offline, signing out waits for the upload.
 */
export async function clearAuthenticatedSession(): Promise<SaveReport> {
  const epoch = sessionEpoch;
  const uid = activeUid;
  const opened = Boolean(uid) && cloudReady;
  // Keep unconfirmed edits on this device before uploading, in case the upload fails or never ends.
  if (uid && workspaceIsLive() && !workspaceFullySynced()) writeUserCache(uid, state);
  const flushed = uid && cloudReady ? await flushCloudSync() : true;
  // A new sign-in started while the last edits were uploading: it already reset the store.
  if (epoch !== sessionEpoch) return opened ? { live: true, saved: flushed, problem: flushed ? null : NOT_UPLOADED_YET } : NOTHING_OPEN;
  // What the cloud confirmed, for the "Signed out" message: never "saved" unless it is.
  const report = saveReport();
  const live = workspaceIsLive();
  const synced = workspaceFullySynced();
  sessionEpoch += 1;
  endCloudListeners();
  window.clearTimeout(saveTimer);
  cancelScheduledSync();
  if (uid && live) {
    if (synced) {
      removeCachedWorkspace(uid);
      removePendingJournals(uid, [PAGE_ID]); // already empty: the cloud confirmed everything
    } else {
      // Unconfirmed changes stay on this device (as they were recorded) and are applied at the
      // account's next sign-in, unless another device changed the same thing first.
      writeUserCache(uid, state);
    }
  }
  cloudReady = false;
  pendingNewWorkspace = false;
  activeUid = null;
  lastSyncedSnapshot = null;
  cloudSyncError = null;
  resetPendingMemory();
  resetStorageMemory(false);
  updateSyncStatus();
  state = loadInitialUnauthenticatedState();
  setCurrency(state.settings.currency);
  emit();
  return report;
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
  let releasedFileId: string | null = null;
  let hadInlineImage = false;
  if (key === "savings" || key === "wishlist" || key === "goals") {
    const existing = (state[key] as Array<{ id: string; image?: string }>).find((x) => x.id === id);
    releasedFileId = fileIdFromRef(existing?.image);
    hadInlineImage = isBase64Image(existing?.image);
  }

  setState((s) => {
    const schedKind = SCHEDULE_KIND[key];
    const alarmStates = schedKind ? pruneAlarmStatesForItem(s.alarmStates, schedKind, id) : s.alarmStates;
    return {
      ...s,
      [key]: (s[key] as unknown as Array<{ id: string }>).filter((x) => x.id !== id),
      alarmStates,
    };
  });

  // The record's image is deleted once the removal has reached the cloud (queued, so a failure or
  // going offline only delays it).
  if (releasedFileId) releaseFiles([releasedFileId]);
  if (hadInlineImage) {
    storageQuota = { ...storageQuota, legacyOverflowBytes: computeLegacyOverflowBytes(state) };
    emitStorage();
  }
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
      const template = task.recurring !== "none" && task.dueDate ? nextOccurrenceTemplate(task, toISO(now)) : undefined;
      // A custom repeat past its end date has no next occurrence: the series is finished.
      if (template?.dueDate) {
        const existing = task.spawnedId ? s.tasks.find((t) => t.id === task.spawnedId) : undefined;
        if (existing) {
          next = existing;
        } else {
          spawned = {
            ...task,
            ...template,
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

/*
 * "Achieved" is the user's decision: Mark as achieved and Reopen goal stay as they are through
 * deposits, withdrawals, deleted entries and ordinary edits. The one automatic change is marking a
 * jar achieved when a deposit first takes its balance from below the target to the target (its
 * entries, in the order they were added, never reached it before). So a jar reopened after reaching
 * its target stays open until it is marked again. Raising the target above the balance reopens it.
 * Nothing is stored for this besides the flag itself.
 *
 * Known edge cases, kept on purpose (a manual Achieved or Reopen leaves no trace besides the flag,
 * and saved jars are never rewritten, so the entries are all there is to go on):
 *  1. Marked achieved by hand below its target, then reopened: the first deposit that reaches the
 *     target marks it achieved (its entries never reached the target before).
 *  2. Reopened after reaching its target, then the entries that reached it deleted: a later deposit
 *     that reaches the target marks it achieved again (the remaining entries never reached it).
 *  3. Target raised after the balance once went above the new target (e.g. 1,500 saved, 700 taken
 *     out, target raised from 1,000 to 1,200): reaching the new target from below does not mark it,
 *     because the entries already reached 1,200 once. The user marks it achieved by hand.
 * Covered by [T] in tests/logic.test.mjs.
 */

/** The highest balance the jar's entries ever reached, in the order they were added. */
function peakBalance(g: SavingsGoal) {
  let balance = 0;
  let peak = 0;
  for (const e of g.history) {
    balance += e.amount;
    if (balance > peak) peak = balance;
  }
  return peak;
}

/** Whether the jar is achieved after an entry of `amount` is added (negative: taken out). */
export function achievedAfterEntry(g: SavingsGoal, amount: number): boolean {
  if (g.achieved) return true;
  if (!(amount > 0)) return false;
  const before = savedAmount(g);
  return before < g.target && before + amount >= g.target && peakBalance(g) < g.target;
}

/** Whether the jar is achieved once saved in the editor (`before`: as it was; none for a new jar). */
export function achievedAfterEdit(before: Pick<SavingsGoal, "achieved" | "target"> | undefined, after: SavingsGoal): boolean {
  const balance = savedAmount(after);
  // A new jar that starts at or above its target has just reached it.
  if (!before) return balance >= after.target;
  if (after.target > before.target && balance < after.target) return false;
  return before.achieved;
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
      achieved: achievedAfterEntry(goal, amount),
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
      return { ...g, history };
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
 * - moves paid recurring bills to their next cycle once the paid cycle's due date has passed (on
 *   the bill's own day of the month, see billSchedule.ts);
 * - turns reminders into tasks (reminders are tasks now; see reminderMigration.ts), after moving
 *   a repeating reminder whose date has passed to its next date, as it always was on opening;
 * - removes completed tasks whose 30 days in Completed History are over (and starts the 30 days
 *   for completed tasks saved without a completion time);
 * - records this month's budget (carried forward from the previous month).
 */
export function rollover(s: AppState, nowMs = Date.now()): AppState {
  const today = toISO(new Date(nowMs));
  const bills = s.bills.map((b) => {
    if (!b.paidAt || b.frequency === "once" || b.dueDate >= today) return b;
    const due = rolledBillDue(b, today);
    // An unreadable due date can't be moved on: the bill is left as it is.
    return due === b.dueDate ? b : { ...b, dueDate: due, paidAt: undefined };
  });
  const reminders = s.reminders.map((r) => {
    if (r.repeat === "none" || r.date >= today) return r;
    let date = r.date;
    while (date < today) date = r.repeat === "yearly" ? addYears(date, 1) : addMonths(date, 1);
    return { ...r, date, done: false };
  });
  const absorbed = absorbReminders({ ...s, reminders }, nowMs);
  const tasks = applyTaskRetention(absorbed.tasks, nowMs);
  const settings = ensureMonthlyBudgets(s.settings, s, today);
  return { ...absorbed, bills, tasks, settings, lastOpened: today };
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
 * Logs a purchased wishlist item as an expense and links the two. Needs a price above zero and
 * room in that month's budget; returns the new expense, or null if the item is missing, has no
 * price, or the expense would go over the budget (nothing is saved then).
 */
export function createExpenseForWish(wishId: string): Expense | null {
  const w = state.wishlist.find((x) => x.id === wishId);
  if (!w || !(w.price > 0)) return null;
  const expense: Expense = { id: uid("x_"), ...wishExpenseDraft(w) };
  if (!checkExpenseBudget(state, expense).ok) return null;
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
            repeatRule: undefined,
            anchorDay: undefined,
            dueDate: newDate,
            dueTime: newTime ?? t.dueTime,
            createdAt: new Date().toISOString(),
          };
          // The series moves on to its next valid date (anchored to its day of the month).
          const anchor = taskAnchorDay(t);
          const nextDue = nextTaskDueDate(t.dueDate, t.recurring, todayISO(), anchor, t.repeatRule);
          const advanced: Task = {
            ...t,
            dueDate: nextDue,
            anchorDay: t.recurring === "monthly" || t.recurring === "yearly" ? anchor : undefined,
          };
          // The series' last occurrence (a custom repeat past its end date): only the moved copy remains.
          tasks = nextDue ? [detached, ...s.tasks.map((x) => (x.id === refId ? advanced : x))] : [detached, ...s.tasks.filter((x) => x.id !== refId)];
        } else {
          tasks = s.tasks.map((x) => (x.id === refId ? { ...x, dueDate: newDate, dueTime: newTime ?? x.dueTime } : x));
        }
      }
    } else if (kind === "event") {
      link = `/tasks?type=events&event=${refId}`;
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
      link = "/tasks?type=tasks&tab=upcoming";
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
/**
 * First reloads the latest records and images from the cloud (see reloadWorkspaceFromCloud; throws
 * CloudReloadError and changes nothing when that fails), then replaces the records, and only then
 * deletes the images, once that change has reached the cloud and no cloud record points at them.
 * A just-uploaded image that no record used yet may belong to another device's new item and is
 * deleted only after a grace period (see queueReplacedFiles).
 * An interruption therefore never leaves a record pointing at a deleted image; at worst some files
 * wait on the cleanup queue (deleted at the next opportunity).
 * `build` makes the new workspace from the freshly loaded one.
 * Returns how many image files are still waiting to be deleted (0 normally).
 */
async function replaceRecordsThenReleaseFiles(build: (current: AppState) => AppState): Promise<number> {
  const reloaded = activeUid && cloudReady ? await reloadWorkspaceFromCloud() : null;
  const fileIds = Object.keys(userFiles);
  const next = build(state);
  setState(() => next);
  storageQuota = { ...storageQuota, legacyOverflowBytes: computeLegacyOverflowBytes(state) };
  emitStorage();
  if (!(activeUid && cloudReady)) {
    releaseFiles(fileIds);
    return 0;
  }
  queueReplacedFiles(activeUid, fileIds, reloaded?.usedByCloudRecords ?? new Set(), reloaded?.latestWriteMs);
  const res = await processCleanupQueue();
  return res.remaining;
}

export async function resetToSample(): Promise<number> {
  return replaceRecordsThenReleaseFiles((s) => ({ ...seedState(), themes: s.themes, settings: s.settings }));
}

export async function clearAllData(): Promise<number> {
  return replaceRecordsThenReleaseFiles((s) => ({ ...emptyState(), themes: s.themes, settings: s.settings, announcements: s.announcements }));
}

/**
 * The workspace as a portable backup: every uploaded image is embedded as its data URL, because a
 * `file:` reference means nothing outside this account. A reference to an image this device
 * doesn't have is left out (and counted in `unresolved`).
 */
function buildBackup(): { json: string; unresolved: number } {
  let unresolved = 0;
  const resolveList = <T extends { image?: string }>(list: T[]) =>
    list.map((item) => {
      const fid = fileIdFromRef(item.image);
      if (!fid) return item;
      const data = userFiles[fid]?.data;
      if (data) return { ...item, image: data };
      unresolved += 1;
      return { ...item, image: undefined };
    });

  const portable: AppState = {
    ...state,
    savings: resolveList(state.savings),
    wishlist: resolveList(state.wishlist),
    goals: resolveList(state.goals),
  };
  return { json: JSON.stringify(portable, null, 2), unresolved };
}

/** The backup from what this device has loaded (used for its size estimate). See exportBackup. */
export function exportData(): string {
  return buildBackup().json;
}

/** Thrown when a backup would miss images that this device hasn't loaded and can't load now. */
export class BackupIncompleteError extends Error {
  constructor(count: number) {
    super(
      `${count} image${count === 1 ? "" : "s"} couldn't be loaded from the cloud, so no backup was made. Check your connection and try again.`,
    );
    this.name = "BackupIncompleteError";
  }
}

/**
 * Makes a backup for download. In cloud mode the image list is first reloaded from the server, so
 * images uploaded from another device after this one signed in are included as image data.
 * Throws BackupIncompleteError if an image is missing and the server can't be reached. An image
 * whose file no longer exists in the cloud at all can't be exported; it is left out and counted
 * in `missingImages` so the user can be told.
 */
export async function exportBackup(): Promise<{ json: string; missingImages: number }> {
  if (activeUid && cloudReady) {
    const refreshed = await refreshFileList();
    const { json, unresolved } = buildBackup();
    if (unresolved > 0 && !refreshed) throw new BackupIncompleteError(unresolved);
    return { json, missingImages: unresolved };
  }
  const { json, unresolved } = buildBackup();
  return { json, missingImages: unresolved };
}

/**
 * What in a backup is larger than an account can store (see limits.ts), as a message naming the
 * first few items; null when everything fits. Such a backup is refused as a whole, as restoring it
 * would replace the account's data with data the cloud won't take.
 */
function backupLimitProblems(candidate: AppState): string | null {
  const found: string[] = [];
  for (const col of DOMAIN_COLLECTIONS) {
    if (!isLimitedCollection(col)) continue;
    // Restoring uploads each picture in the backup as a file of its own (see replaceWorkspaceInCloud).
    for (const item of candidate[col] as unknown[]) {
      const problem = recordProblems(col, withPictureAsFile(item))[0];
      if (problem) found.push(`In ${describeRecord(col, item)}: ${problem}`);
    }
  }
  const settings = candidate.settings;
  if (tooLong(settings.name, MAX_SHORT_TEXT)) found.push(`In your settings: ${tooLongMessage("Your name", settings.name, MAX_SHORT_TEXT)}`);
  if (tooMuchMoney(settings.monthlyBudget)) found.push(`In your settings: ${tooMuchMoneyMessage("The monthly budget")}`);
  if (candidate.captures.length > MAX_CAPTURES) found.push(`Quick capture holds up to ${MAX_CAPTURES.toLocaleString("en-US")} items; this backup has ${candidate.captures.length.toLocaleString("en-US")}.`);
  else if (workspaceTooLarge(candidate, WORKSPACE_FIELDS)) found.push("Your settings, quick capture items and notification history together are larger than an account can store (about 1 MB).");
  if (!found.length) return null;
  const more = found.length > 3 ? ` And ${found.length - 3} more.` : "";
  return `${NOTHING_CHANGED} Some of it is larger than your account can store. ${found.slice(0, 3).join(" ")}${more}`;
}

export async function importData(json: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(json) as Partial<AppState>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.tasks)) {
      return "That file doesn't look like a MyLifeHub backup.";
    }
    let candidate = normalizeState(parsed, emptyState);

    // Resolve any `file:{id}` references currently known in memory before validating quota.
    const resolveIncoming = <T extends { image?: string }>(list: T[]): T[] =>
      list.map((item) => {
        const fid = fileIdFromRef(item.image);
        if (!fid) return item;
        return userFiles[fid]?.data ? { ...item, image: userFiles[fid].data } : { ...item, image: undefined };
      });

    candidate = {
      ...candidate,
      savings: resolveIncoming(candidate.savings),
      wishlist: resolveIncoming(candidate.wishlist),
      goals: resolveIncoming(candidate.goals),
    };

    const validation = validateBackupImages(candidate, MAX_USER_STORAGE_BYTES);
    if (!validation.ok) {
      return validation.error ?? "Backup images exceed your 5 MiB cloud image storage allowance.";
    }

    // Anything the cloud would refuse (too long, too large) is named, and nothing is restored.
    const tooLarge = backupLimitProblems(candidate);
    if (tooLarge) return tooLarge;

    if (activeUid && cloudReady) {
      const problem = await replaceWorkspaceInCloud(candidate);
      if (!problem?.startsWith(NOTHING_CHANGED) && parsed.settings?.currency) setCurrency(parsed.settings.currency);
      return problem;
    }

    // Local / unauthenticated mode: rebuild in-memory files & accounting cleanly.
    const nextFiles: Record<string, UserFileRecord> = {};
    let nextBytes = 0;
    let nextCount = 0;
    const storeLocalList = <T extends { id: string; image?: string }>(
      kind: FileParentKind,
      list: T[],
      getLabel: (x: T) => string,
    ): T[] =>
      list.map((item) => {
        if (!isBase64Image(item.image)) return item;
        const fileId = uid("img_");
        const sizeBytes = imageBytes(item.image);
        nextFiles[fileId] = {
          id: fileId,
          name: (getLabel(item) || "Image").trim().slice(0, 200) || "Image",
          mimeType: extractMimeType(item.image),
          data: item.image,
          sizeBytes,
          parentKind: kind,
          parentId: item.id,
          createdAt: new Date().toISOString(),
        };
        nextBytes += sizeBytes;
        nextCount += 1;
        return { ...item, image: toFileRef(fileId) };
      });

    candidate = {
      ...candidate,
      savings: storeLocalList("savings", candidate.savings, (g) => g.name),
      wishlist: storeLocalList("wishlist", candidate.wishlist, (w) => w.name),
      goals: storeLocalList("goals", candidate.goals, (g) => g.title),
    };

    userFiles = nextFiles;
    storageQuota = {
      ...storageQuota,
      usedBytes: nextBytes,
      fileCount: nextCount,
      legacyOverflowBytes: 0,
    };
    emitStorage();

    setState(() => candidate);
    if (parsed.settings?.currency) setCurrency(parsed.settings.currency);
    return null;
  } catch (err) {
    if (err instanceof StorageQuotaError) return err.message;
    if (err instanceof SyntaxError) {
      return "That file couldn't be read. Choose a .json backup exported from MyLifeHub.";
    }
    return err instanceof Error && err.message ? err.message : "That backup couldn't be restored.";
  }
}
