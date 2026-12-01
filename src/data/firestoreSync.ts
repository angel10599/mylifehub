import type { User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocsFromServer,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
  type WriteBatch,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { normalizeOnboardingProfile } from "./onboarding";
import type { AppState, OnboardingProfile } from "./types";

export const DOMAIN_COLLECTIONS = [
  "tasks",
  "events",
  "reminders",
  "savings",
  "bills",
  "expenses",
  "wishlist",
  "goals",
  "notes",
] as const;

export type DomainCollectionKey = (typeof DOMAIN_COLLECTIONS)[number];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Remove undefined values recursively so Firestore writes stay clean across SDK versions.
 * Only plain objects and arrays are copied. Firestore values such as serverTimestamp() are
 * class instances: copying one into a plain object would store a meaningless map instead
 * of the server time.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

function buildWorkspacePayload(uid: string, s: AppState, migratedFromLocal = false) {
  return stripUndefined({
    uid,
    version: s.version,
    settings: s.settings,
    themes: s.themes,
    captures: s.captures,
    storedNotifs: s.storedNotifs,
    notifRead: s.notifRead,
    notifCleared: s.notifCleared,
    notifToasted: s.notifToasted,
    announcementRead: s.announcementRead,
    alarmStates: s.alarmStates,
    alarmHistory: s.alarmHistory,
    lastOpened: s.lastOpened,
    migratedFromLocal,
    updatedAt: serverTimestamp(),
  });
}

function workspaceSignature(s: AppState): string {
  return JSON.stringify({
    version: s.version,
    settings: s.settings,
    themes: s.themes,
    captures: s.captures,
    storedNotifs: s.storedNotifs,
    notifRead: s.notifRead,
    notifCleared: s.notifCleared,
    notifToasted: s.notifToasted,
    announcementRead: s.announcementRead,
    alarmStates: s.alarmStates,
    alarmHistory: s.alarmHistory,
    lastOpened: s.lastOpened,
  });
}

async function commitOpsInChunks(
  ops: Array<(batch: WriteBatch) => void>,
): Promise<void> {
  if (!db || !ops.length) return;
  const CHUNK_SIZE = 420;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const apply of ops.slice(i, i + CHUNK_SIZE)) {
      apply(batch);
    }
    await batch.commit();
  }
}

function buildBaseProfile(user: User) {
  const providers = [...new Set(user.providerData.map((p) => p.providerId).filter(Boolean))];
  if (providers.length === 0) providers.push("password");

  return stripUndefined({
    uid: user.uid,
    email: user.email ?? "",
    displayName: user.displayName ?? user.email?.split("@")[0] ?? "MyLifeHub User",
    photoURL: user.photoURL ?? "",
    providers,
    updatedAt: serverTimestamp(),
  });
}

/** Creates or updates the user's private profile document under `users/{uid}` and returns saved onboarding state. */
export async function syncUserProfile(user: User): Promise<{ onboarding: OnboardingProfile | null }> {
  if (!db) return { onboarding: null };
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  const baseProfile = buildBaseProfile(user);

  if (!snap.exists()) {
    await setDoc(ref, { ...baseProfile, createdAt: serverTimestamp() });
    return { onboarding: null };
  }

  const existing = snap.data() as Record<string, unknown> | undefined;
  await setDoc(ref, baseProfile, { merge: true });
  return { onboarding: normalizeOnboardingProfile(existing?.onboarding) };
}

/** Persists the authenticated user's onboarding answers and completion status on `users/{uid}`. */
export async function saveUserOnboarding(user: User, onboarding: OnboardingProfile): Promise<void> {
  if (!db) return;
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  const baseProfile = buildBaseProfile(user);
  const payload = stripUndefined({ ...baseProfile, onboarding: stripUndefined(onboarding) });

  if (!snap.exists()) {
    await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
  } else {
    await setDoc(ref, payload, { merge: true });
  }
}

export interface RemoteLoadResult {
  exists: boolean;
  rawState?: Partial<AppState>;
}

/**
 * Reads the user's private workspace document and domain subcollections from the Firestore
 * server. Reads never fall back to the offline cache: an unreachable server or a denied read
 * throws, so a failed load can't be mistaken for an empty (brand-new) workspace.
 */
export async function fetchUserWorkspace(uid: string): Promise<RemoteLoadResult> {
  if (!db) return { exists: false };

  const wsRef = doc(db, "users", uid, "appData", "workspace");
  const [wsSnap, ...subSnapshots] = await Promise.all([
    getDocFromServer(wsRef),
    ...DOMAIN_COLLECTIONS.map((col) => getDocsFromServer(collection(db!, "users", uid, col))),
  ]);

  const hasAnySubDocs = subSnapshots.some((snap) => !snap.empty);
  if (!wsSnap.exists() && !hasAnySubDocs) {
    return { exists: false };
  }

  const wsData = wsSnap.exists() ? (wsSnap.data() as Record<string, unknown>) : {};
  const rawState: Record<string, unknown> = {
    version: wsData.version,
    settings: wsData.settings,
    themes: wsData.themes,
    captures: wsData.captures,
    storedNotifs: wsData.storedNotifs,
    notifRead: wsData.notifRead,
    notifCleared: wsData.notifCleared,
    notifToasted: wsData.notifToasted,
    announcementRead: wsData.announcementRead,
    alarmStates: wsData.alarmStates,
    alarmHistory: wsData.alarmHistory,
    lastOpened: wsData.lastOpened,
  };

  DOMAIN_COLLECTIONS.forEach((col, index) => {
    rawState[col] = subSnapshots[index].docs.map((d) => {
      const data = { ...d.data() } as Record<string, unknown>;
      // Sync bookkeeping, not part of the record itself
      delete data.uid;
      delete data.syncedAt;
      // `updatedAt` belongs to the record (notes keep their own edit time as an ISO string).
      // An older upload may have stored the server time there instead: keep it as a string
      // for notes, and drop it from other records, which have no such field.
      const stamp = data.updatedAt as { toDate?: () => Date } | string | undefined;
      if (stamp !== undefined && typeof stamp !== "string") {
        if (col === "notes" && typeof stamp?.toDate === "function") data.updatedAt = stamp.toDate().toISOString();
        else delete data.updatedAt;
      }
      return { ...data, id: typeof data.id === "string" ? data.id : d.id };
    });
  });

  return { exists: true, rawState: rawState as Partial<AppState> };
}

/**
 * Creates `users/{uid}/appData/workspace` only if it doesn't exist yet, in a transaction, so a
 * new account's setup can never overwrite a workspace created meanwhile (another tab or device).
 * Returns false when a workspace already exists (nothing is written then).
 */
export async function createWorkspaceIfMissing(uid: string, state: AppState, migratedFromLocal = false): Promise<boolean> {
  if (!db) return true;
  const wsRef = doc(db, "users", uid, "appData", "workspace");
  const payload = buildWorkspacePayload(uid, state, migratedFromLocal);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(wsRef);
    if (snap.exists()) return false;
    tx.set(wsRef, payload);
    return true;
  });
}

/**
 * Uploads an entire AppState snapshot into `users/{uid}/appData/workspace` and domain
 * subcollections. With `includeWorkspace: false`, only the records are written (used after
 * `createWorkspaceIfMissing` created the workspace document).
 */
export async function writeFullWorkspace(
  uid: string,
  state: AppState,
  migratedFromLocal = false,
  options: { includeWorkspace?: boolean } = {},
): Promise<void> {
  if (!db) return;
  const ops: Array<(batch: WriteBatch) => void> = [];

  if (options.includeWorkspace !== false) {
    const wsRef = doc(db, "users", uid, "appData", "workspace");
    const wsPayload = buildWorkspacePayload(uid, state, migratedFromLocal);
    ops.push((b) => b.set(wsRef, wsPayload));
  }

  for (const col of DOMAIN_COLLECTIONS) {
    const items = state[col] as Array<{ id: string }>;
    for (const item of items) {
      const ref = doc(db, "users", uid, col, item.id);
      const payload = stripUndefined({ ...item, uid, syncedAt: serverTimestamp() });
      ops.push((b) => b.set(ref, payload));
    }
  }

  await commitOpsInChunks(ops);
}

/** Incrementally writes only changed workspace fields and added/updated/deleted domain documents. */
export async function syncWorkspaceDiff(
  uid: string,
  prev: AppState,
  next: AppState,
): Promise<void> {
  if (!db) return;
  const ops: Array<(batch: WriteBatch) => void> = [];

  if (workspaceSignature(prev) !== workspaceSignature(next)) {
    const wsRef = doc(db, "users", uid, "appData", "workspace");
    const wsPayload = buildWorkspacePayload(uid, next, false);
    ops.push((b) => b.set(wsRef, wsPayload, { merge: true }));
  }

  for (const col of DOMAIN_COLLECTIONS) {
    const prevList = prev[col] as Array<{ id: string }>;
    const nextList = next[col] as Array<{ id: string }>;
    const prevMap = new Map(prevList.map((item) => [item.id, JSON.stringify(item)]));
    const nextIds = new Set<string>();

    for (const item of nextList) {
      nextIds.add(item.id);
      const serialized = JSON.stringify(item);
      if (prevMap.get(item.id) !== serialized) {
        const ref = doc(db, "users", uid, col, item.id);
        const payload = stripUndefined({ ...item, uid, syncedAt: serverTimestamp() });
        ops.push((b) => b.set(ref, payload));
      }
    }

    for (const item of prevList) {
      if (!nextIds.has(item.id)) {
        const ref = doc(db, "users", uid, col, item.id);
        ops.push((b) => b.delete(ref));
      }
    }
  }

  await commitOpsInChunks(ops);
}
