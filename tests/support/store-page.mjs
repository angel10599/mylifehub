// One "MyLifeHub page" for the data-safety emulator tests (tests/emulator/data-safety.mjs): the
// app's real store and sync code in its own Node process. Its localStorage is a folder (one file
// per key, written atomically) shared by the pages of one "device". The test drives it over IPC and
// closes it the hard way, by killing the process. That is harsher than a browser: Firestore's own
// queue of unsent writes (memory cache in Node) dies with it, so only what the app kept survives.
// Storage writes Windows refuses because another process has the file open are retried (a browser's
// localStorage has no such failure); see device-storage.mjs.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FILE_IN_USE, harnessLogFile } from "./device-storage.mjs";
import { assertEmulatorOnly, warmUp } from "./emulator.mjs";
import { appModule, registerAppHooks } from "./hooks.mjs";

assertEmulatorOnly();
const DIR = process.env.MLH_STORAGE_DIR;
if (!DIR) throw new Error("MLH_STORAGE_DIR is not set");
mkdirSync(DIR, { recursive: true });
const TMP = "~tmp-";
const file = (k) => join(DIR, encodeURIComponent(k));
const keys = () => readdirSync(DIR).filter((n) => !n.startsWith(TMP)).map(decodeURIComponent).sort();
let tmpN = 0;
const pause = new Int32Array(new SharedArrayBuffer(4));
/**
 * Runs a file operation of the storage stand-in, the way a browser's localStorage behaves: it doesn't
 * fail because Windows refuses to replace or remove a file that another process has open at that
 * moment (EPERM/EACCES/EBUSY). Such refusals are retried for up to 3 s and noted in the device's
 * harness log (see device-storage.mjs); one that never succeeds is noted as FAILED and thrown.
 */
function withFileRetry(what, k, op) {
  const started = Date.now();
  for (let attempt = 1; ; attempt++) {
    try {
      const result = op();
      if (attempt > 1) appendFileSync(harnessLogFile(DIR), `retried ${what} ${k} (${attempt} attempts, ${Date.now() - started} ms)\n`);
      return result;
    } catch (e) {
      if (!FILE_IN_USE.has(e?.code) || Date.now() - started > 3000) {
        appendFileSync(harnessLogFile(DIR), `FAILED ${what} ${k}: ${e?.code ?? ""} ${e?.message ?? e}\n`);
        throw e;
      }
      Atomics.wait(pause, 0, 0, Math.min(5 * attempt, 50)); // a short synchronous wait, as the write is synchronous
    }
  }
}
globalThis.localStorage = {
  getItem: (k) =>
    withFileRetry("read", k, () => {
      try {
        return readFileSync(file(k), "utf8");
      } catch (e) {
        if (e?.code === "ENOENT") return null;
        throw e;
      }
    }),
  setItem: (k, v) => {
    const tmp = join(DIR, `${TMP}${process.pid}-${++tmpN}`);
    writeFileSync(tmp, String(v));
    try {
      // atomic: a page killed mid-write leaves the old value or the new one
      withFileRetry("write", k, () => renameSync(tmp, file(k)));
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
  },
  removeItem: (k) => withFileRetry("remove", k, () => rmSync(file(k), { force: true })),
  clear: () => keys().forEach((k) => withFileRetry("remove", k, () => rmSync(file(k), { force: true }))),
  get length() {
    return keys().length;
  },
  key: (i) => keys()[i] ?? null,
};
globalThis.window = { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {} };
// Web Locks shared by the pages of one device, like a browser's: a lock is a file holding the page's
// process id, and counts as held only while that process lives (a killed page's locks are gone).
const LOCKS = `${DIR}~locks`;
mkdirSync(LOCKS, { recursive: true });
const lockFile = (name) => join(LOCKS, encodeURIComponent(name));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
Object.defineProperty(globalThis.navigator, "locks", {
  configurable: true,
  value: {
    async request(name, callback) {
      withFileRetry("lock", name, () => writeFileSync(lockFile(name), String(process.pid)));
      try {
        return await callback({ name, mode: "exclusive" });
      } finally {
        withFileRetry("unlock", name, () => rmSync(lockFile(name), { force: true }));
      }
    },
    async query() {
      // A lock released between listing and reading is not held; one being written right now (still
      // empty) is: the page writing it is alive.
      const isHeld = (n) =>
        withFileRetry("read lock", n, () => {
          try {
            const text = readFileSync(join(LOCKS, n), "utf8");
            return text === "" || alive(Number(text));
          } catch (e) {
            if (e?.code === "ENOENT") return false;
            throw e;
          }
        });
      const held = readdirSync(LOCKS)
        .filter(isHeld)
        .map((n) => ({ name: decodeURIComponent(n), mode: "exclusive", clientId: String(process.pid) }));
      return { held, pending: [] };
    },
  },
});

const { FIREBASE_URL } = registerAppHooks("./emu-firebase.mjs");
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, disableNetwork, enableNetwork } = await import("firebase/firestore");
const emu = await import(FIREBASE_URL);
const store = await appModule("data/store.ts");

let db = null;
let signIns = 0;
const json = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));
const commands = {
  async signIn({ email, password }) {
    const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, `page-${process.pid}-${++signIns}`);
    const auth = getAuth(app);
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    db = getFirestore(app);
    connectFirestoreEmulator(db, "127.0.0.1", 8085);
    await warmUp(db);
    emu.setDb(db);
    const user = (await signInWithEmailAndPassword(auth, email, password)).user;
    const res = await store.bindAuthenticatedUser(user);
    return { workspaceReady: res.workspaceReady, recovery: store.getLastRecovery() };
  },
  offline: () => disableNetwork(db),
  online: () => enableNetwork(db),
  /** Calls one of the store's exported actions with plain arguments (waiting for it, if it's asynchronous). */
  call: async ({ fn, args = [] }) => json(await store[fn](...args)),
  addCapture: ({ id, text }) => store.setState((s) => ({ ...s, captures: [{ id, text, createdAt: new Date().toISOString() }, ...s.captures] })),
  state: () => json(store.getState()),
  flush: () => store.flushCloudSync(),
  signOut: () => store.clearAuthenticatedSession(),
  /** Names of the Web Locks held on this device (by pages still running). */
  locks: async () => (await navigator.locks.query()).held.map((l) => l.name),
  /** Ids of the uploaded images this page has loaded. */
  files: () => Object.keys(store.getStorageState().files),
  /** What the app's message would be told when it starts listening: changes not applied (conflicts). */
  conflictsToAnnounce: () => {
    let count = 0;
    store.subscribeRecoveryConflicts((n) => (count += n))();
    return count;
  },
};

process.on("message", async ({ id, cmd, args }) => {
  try {
    const result = await commands[cmd](args ?? {});
    process.send({ id, ok: true, result: json(result) });
  } catch (e) {
    process.send({ id, ok: false, error: `${e?.code ?? ""} ${e?.message ?? e}`.trim() });
  }
});
process.send({ ready: true });
