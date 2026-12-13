/*
 * Where this browser keeps the signed-in account (Firebase Auth's saved sign-in), and how to
 * remove every copy of an account's sign-in.
 *
 * - With "Remember me", the sign-in is kept in IndexedDB, which every tab of the site shares.
 *   Firebase moves a sign-in it finds in localStorage into IndexedDB and then deletes the
 *   localStorage copy; other open tabs took that deletion as a sign-out, so opening a second tab
 *   signed the first one out. Kept in IndexedDB from the start, it's never moved. (Only where
 *   IndexedDB can't be used is localStorage used, and Firebase then doesn't move it either.)
 * - Without "Remember me", it's kept in this tab's sessionStorage, as before.
 *
 * Log out removes every copy of that account's sign-in (in all three places), so none is left
 * behind that would open the account again, and tells this site's other open tabs, which then log
 * out too. Another account's saved sign-in (signed in in another tab) is left as it is.
 */
import { browserLocalPersistence, browserSessionPersistence, indexedDBLocalPersistence, type Persistence } from "firebase/auth";

/** Firebase Auth's names for its IndexedDB database (see firebase/auth, indexedDBLocalPersistence). */
const DB_NAME = "firebaseLocalStorageDb";
const DB_STORE = "firebaseLocalStorage";
const DB_KEY_PATH = "fbase_key";
/** Saved sign-ins are kept under "firebase:authUser:<apiKey>:<app name>". */
const SIGN_IN_PREFIX = "firebase:authUser:";

let indexedDbCheck: Promise<boolean> | null = null;

/** Whether IndexedDB works in this browser (checked once, the way Firebase checks it). */
function indexedDbUsable(): Promise<boolean> {
  indexedDbCheck ??= new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      if (typeof indexedDB === "undefined" || !indexedDB) return done(false);
      const request = indexedDB.open(DB_NAME, 1);
      // A new database gets the store Firebase uses, created exactly as Firebase creates it.
      request.onupgradeneeded = () => {
        try {
          request.result.createObjectStore(DB_STORE, { keyPath: DB_KEY_PATH });
        } catch {
          /* already there */
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        const ok = db.objectStoreNames.contains(DB_STORE);
        db.close();
        done(ok);
      };
      request.onerror = () => done(false);
      request.onblocked = () => done(false);
      window.setTimeout(() => done(false), 3000);
    } catch {
      done(false);
    }
  });
  return indexedDbCheck;
}

// Checked right away, so the answer is ready when someone signs in (Google's sign-in window has
// to open straight after the click, without waiting for anything).
if (typeof window !== "undefined") void indexedDbUsable();

/** Where a sign-in is kept: shared by all of this site's tabs with "Remember me", this tab only without it. */
export async function signInPersistence(rememberMe: boolean): Promise<Persistence> {
  if (!rememberMe) return browserSessionPersistence;
  return (await indexedDbUsable()) ? indexedDBLocalPersistence : browserLocalPersistence;
}

function storageOrNull(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return typeof window !== "undefined" ? window[kind] : null;
  } catch {
    return null;
  }
}

function signInKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(SIGN_IN_PREFIX)) keys.push(key);
  }
  return keys;
}

/** Opens Firebase's IndexedDB database if it exists (never creates it); null when it can't be opened. */
function openSignInDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined" || !indexedDB) return resolve(null);
      const request = indexedDB.open(DB_NAME);
      // It doesn't exist: nothing is saved there, and it isn't created just to look.
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Runs `work` on the saved sign-ins in IndexedDB. Resolves false if that couldn't be done. */
async function withSignInStore(mode: IDBTransactionMode, work: (store: IDBObjectStore) => void): Promise<boolean> {
  const db = await openSignInDatabase();
  if (!db) return true;
  try {
    if (!db.objectStoreNames.contains(DB_STORE)) return true;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      work(tx.objectStore(DB_STORE));
    });
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/** The account id of a saved sign-in (null if it can't be read). */
function savedUid(value: unknown): string | null {
  try {
    const user = (typeof value === "string" ? JSON.parse(value) : value) as { uid?: unknown } | null;
    return typeof user?.uid === "string" ? user.uid : null;
  } catch {
    return null;
  }
}

/**
 * Removes every saved sign-in of this account from this browser: from localStorage, this tab's
 * sessionStorage and IndexedDB. Run after signing out, so no copy left in another place (by
 * Firebase moving it, or by an earlier version of the app) can open the account again. Saved
 * sign-ins of other accounts are kept. Resolves false if IndexedDB couldn't be cleared.
 */
export async function forgetSavedSignIns(uid: string): Promise<boolean> {
  for (const storage of [storageOrNull("localStorage"), storageOrNull("sessionStorage")]) {
    if (!storage) continue;
    try {
      for (const key of signInKeys(storage)) if (savedUid(storage.getItem(key)) === uid) storage.removeItem(key);
    } catch {
      /* storage not available */
    }
  }
  return withSignInStore("readwrite", (store) => {
    const request = store.getAll();
    request.onsuccess = () => {
      for (const row of request.result as ({ fbase_key?: unknown; value?: unknown } | undefined)[]) {
        const key = row?.fbase_key;
        if (typeof key === "string" && key.startsWith(SIGN_IN_PREFIX) && savedUid(row?.value) === uid) store.delete(key);
      }
    };
  });
}

/** Whether this tab's sign-in of this account is kept for this tab only (signed in without "Remember me"). */
export function hasTabOnlySignIn(uid: string): boolean {
  const session = storageOrNull("sessionStorage");
  try {
    if (!session) return false;
    return signInKeys(session).some((key) => savedUid(session.getItem(key)) === uid);
  } catch {
    return false;
  }
}

/** Whether a sign-in of this account is saved for all of this site's tabs ("Remember me"). */
export async function hasRememberedSignIn(uid: string): Promise<boolean> {
  const local = storageOrNull("localStorage");
  try {
    if (local) {
      for (const key of signInKeys(local)) if (savedUid(local.getItem(key)) === uid) return true;
    }
  } catch {
    /* unreadable: look in IndexedDB */
  }
  let found = false;
  await withSignInStore("readonly", (store) => {
    const request = store.getAll();
    request.onsuccess = () => {
      found = (request.result as ({ fbase_key?: unknown; value?: unknown } | undefined)[]).some(
        (row) => typeof row?.fbase_key === "string" && row.fbase_key.startsWith(SIGN_IN_PREFIX) && savedUid(row.value) === uid,
      );
    };
  });
  return found;
}

/* ------------------------------------------------------------------ */
/* Logging out in every open tab                                       */
/* ------------------------------------------------------------------ */

const CHANNEL_NAME = "mylifehub:sign-in";
const PAGE = Math.random().toString(36).slice(2);
let channel: BroadcastChannel | null = null;

function signInChannel(): BroadcastChannel | null {
  if (!channel && typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      channel = null;
    }
  }
  return channel;
}

/** Tells this site's other open tabs that this account logged out here. */
export function announceSignOut(uid: string): void {
  try {
    signInChannel()?.postMessage({ type: "signed-out", uid, from: PAGE });
  } catch {
    /* not supported: the other tabs follow the removed saved sign-in instead */
  }
}

/** Calls `onSignOut` with the account's id when another tab logs it out. Returns a function that stops listening. */
export function onSignOutElsewhere(onSignOut: (uid: string) => void): () => void {
  const ch = signInChannel();
  if (!ch) return () => {};
  const handler = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; uid?: unknown; from?: unknown } | null;
    if (data?.type === "signed-out" && typeof data.uid === "string" && data.from !== PAGE) onSignOut(data.uid);
  };
  ch.addEventListener("message", handler);
  return () => ch.removeEventListener("message", handler);
}
