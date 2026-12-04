// Shared Node setup for MyLifeHub tests: load the app's TypeScript sources directly (Node type
// stripping) and swap the two Vite-only modules for stand-ins.
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

/** Project root (the folder containing package.json), without a trailing slash. */
export const PROJECT_DIR = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
/** Sample workspace used to seed emulator accounts (a mock.seedState() snapshot). */
export const SAMPLE_STATE_PATH = fileURLToPath(new URL("./sample-state.json", import.meta.url));
/** Where tests write screenshots, logs and browser profiles (git-ignored). */
export const OUTPUT_DIR = join(PROJECT_DIR, "tests", ".output");

/** Imports a module from src/, e.g. appModule("data/store.ts"). */
export const appModule = (path) => import(pathToFileURL(`${PROJECT_DIR}/src/${path}`).href);

/**
 * Registers the module hooks:
 * - `../lib/firebase` (imported by src/data/firestoreSync.ts and src/data/accountDeletion.ts) → `firebaseStandIn`
 *   (support/emu-firebase.mjs for emulator tests, support/firebase-null.mjs for pure logic tests);
 * - `./stickers` (Vite's import.meta.glob) → support/stickers-stub.mjs;
 * - the app's extensionless relative imports → `.ts`.
 */
export function registerAppHooks(firebaseStandIn) {
  const PROJECT_URL = pathToFileURL(PROJECT_DIR + "/").href;
  const SYNC_URL = pathToFileURL(PROJECT_DIR + "/src/data/firestoreSync.ts").href;
  const DELETION_URL = pathToFileURL(PROJECT_DIR + "/src/data/accountDeletion.ts").href;
  const STICKERS_URL = new URL("./stickers-stub.mjs", import.meta.url).href;
  const FIREBASE_URL = new URL(firebaseStandIn, import.meta.url).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "../lib/firebase" && (context.parentURL === SYNC_URL || context.parentURL === DELETION_URL)) {
        return { url: FIREBASE_URL, shortCircuit: true };
      }
      if (specifier === "./stickers" && context.parentURL?.startsWith(PROJECT_URL + "src/data/")) return { url: STICKERS_URL, shortCircuit: true };
      if (specifier.startsWith(".") && context.parentURL?.startsWith(PROJECT_URL + "src/") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(specifier + ".ts", context);
      }
      return nextResolve(specifier, context);
    },
  });
  return { SYNC_URL, FIREBASE_URL };
}

/** Browser globals the store touches (timers, localStorage, pagehide listener). */
export function installBrowserGlobals() {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => void mem.set(k, String(v)),
    removeItem: (k) => void mem.delete(k),
    clear: () => mem.clear(),
    get length() {
      return mem.size;
    },
    key: (i) => [...mem.keys()][i] ?? null,
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  globalThis.window = { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {} };
  return storage;
}
