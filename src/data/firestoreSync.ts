import type { User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
  type WriteBatch,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import type { AppState } from "./types";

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

/** Remove undefined values recursively so Firestore writes stay clean across SDK versions. */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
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

/** Creates or updates the user's private profile document under `users/{uid}`. */
export async function syncUserProfile(user: User): Promise<void> {
  if (!db) return;
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  const providers = [...new Set(user.providerData.map((p) => p.providerId).filter(Boolean))];
  if (providers.length === 0) providers.push("password");

  const baseProfile = stripUndefined({
    uid: user.uid,
    email: user.email ?? "",
    displayName: user.displayName ?? user.email?.split("@")[0] ?? "MyLifeHub User",
    photoURL: user.photoURL ?? "",
    providers,
    updatedAt: serverTimestamp(),
  });

  if (!snap.exists()) {
    await setDoc(ref, { ...baseProfile, createdAt: serverTimestamp() });
  } else {
    await setDoc(ref, baseProfile, { merge: true });
  }
}

export interface RemoteLoadResult {
  exists: boolean;
  rawState?: Partial<AppState>;
}

/** Reads the user's private workspace document and domain subcollections from Firestore. */
export async function fetchUserWorkspace(uid: string): Promise<RemoteLoadResult> {
  if (!db) return { exists: false };

  const wsRef = doc(db, "users", uid, "appData", "workspace");
  const wsSnap = await getDoc(wsRef);

  const subSnapshots = await Promise.all(
    DOMAIN_COLLECTIONS.map((col) => getDocs(collection(db!, "users", uid, col))),
  );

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
      delete data.uid;
      delete data.updatedAt;
      return { ...data, id: typeof data.id === "string" ? data.id : d.id };
    });
  });

  return { exists: true, rawState: rawState as Partial<AppState> };
}

/** Uploads an entire AppState snapshot into `users/{uid}/appData/workspace` and domain subcollections. */
export async function writeFullWorkspace(
  uid: string,
  state: AppState,
  migratedFromLocal = false,
): Promise<void> {
  if (!db) return;
  const ops: Array<(batch: WriteBatch) => void> = [];

  const wsRef = doc(db, "users", uid, "appData", "workspace");
  const wsPayload = buildWorkspacePayload(uid, state, migratedFromLocal);
  ops.push((b) => b.set(wsRef, wsPayload));

  for (const col of DOMAIN_COLLECTIONS) {
    const items = state[col] as Array<{ id: string }>;
    for (const item of items) {
      const ref = doc(db, "users", uid, col, item.id);
      const payload = stripUndefined({ ...item, uid, updatedAt: serverTimestamp() });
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
        const payload = stripUndefined({ ...item, uid, updatedAt: serverTimestamp() });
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
