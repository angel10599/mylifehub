// Browser test: signing in with several tabs open, logging out, and what the app says about it.
// - Remember me on: a second tab never signs the first one out; both stay signed in, also after
//   reloading. Log out signs out every tab and leaves no saved sign-in behind, so reopening the
//   site shows the sign-in page, not the account.
// - Remember me off: each tab signs in on its own; logging out signs out that account's other
//   tabs, and removes only that account's saved sign-ins. (Two different accounts open in two tabs
//   at the same time isn't tested: Firestore's shared multi-tab cache runs every tab's queries
//   with the sign-in of the tab that holds the connection, so the second account can't load.)
// - Forms refuse what the cloud would refuse (too long, too large), saying why; nothing is saved.
// - A record the cloud refuses never holds back the others, and Log out says what was really
//   saved: "Everything is saved" only when the cloud confirmed it all.
// Runs against the Firebase emulators only (project demo-mylifehub).
// Run: npm run test:browser (inside `firebase emulators:exec`). Logs: tests/.output/sign-in-safety/.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { continueToPage, inAppNavExpr } from "../support/open-page.mjs";
import { assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, PROJECT_DIR, registerAppHooks } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const OUT = join(OUTPUT_DIR, "sign-in-safety");
rmSync(OUT, { recursive: true, force: true }); // fresh browser profile and logs for every run
mkdirSync(OUT, { recursive: true });
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");
const src = appModule;

let pass = 0, fail = 0;
const failures = [];
const J = JSON.stringify;
const cut = (s, n = 300) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s));
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  PASS  ${label}${detail !== "" ? ` (${cut(detail, 200)})` : ""}`); }
  else { fail++; failures.push(label); console.log(`  FAIL  ${label}${detail !== "" ? ` → ${cut(detail)}` : ""}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- two accounts in the emulator
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate, collection, getDocs } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const mock = await src("data/mock.ts");
const onboarding = await src("data/onboarding.ts");
const nowIso = () => new Date().toISOString();

function client(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  return { auth, db };
}
const A = { email: "avery-tabs@example.com", pw: "avery-pass-1", name: "Avery" };
const B = { email: "blake-tabs@example.com", pw: "blake-pass-1", name: "Blake" };
const seed = client("seed");
await warmUp(seed.db);
emu.setDb(seed.db);
for (const who of [A, B]) {
  const u = (await createUserWithEmailAndPassword(seed.auth, who.email, who.pw)).user;
  who.uid = u.uid;
  const s = mock.emptyState();
  // No events and no alarms, so no reminder pops up over the page during the test
  s.settings = { ...s.settings, name: who.name, alarms: { ...s.settings.alarms, enabled: false } };
  s.tasks = [{ id: `${who.name}-t1`, title: `${who.name}'s first task`, priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: nowIso() }];
  await sync.syncUserProfile(u);
  await sync.saveUserOnboarding(u, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
  await sync.writeFullWorkspace(u.uid, s, false);
}

let readers = 0;
/** The account's records as the cloud has them (read by signing in from here, not the browser). */
async function cloudOf(who) {
  const c = client(`read-${++readers}`);
  const u = (await signInWithEmailAndPassword(c.auth, who.email, who.pw)).user;
  const out = {};
  for (const col of ["tasks", "events", "bills", "wishlist", "notes"]) {
    out[col] = (await getDocs(collection(c.db, "users", u.uid, col))).docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  await terminate(c.db);
  return out;
}

// ---------------------------------------------------------------- the app against the emulators
const EMU_MODULE = `
import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";
const app = getApps().length ? getApps()[0] : initializeApp({ apiKey: "demo-key", authDomain: "demo-mylifehub.firebaseapp.com", projectId: "demo-mylifehub", appId: "1:1:web:1" });
// Created exactly as src/lib/firebase.ts creates it (getAuth: Firebase's own choice of storage)
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), ignoreUndefinedProperties: true });
connectFirestoreEmulator(db, "127.0.0.1", 8085);
const googleProvider = new GoogleAuthProvider();
export const missingFirebaseEnvKeys = [];
export const isFirebaseConfigured = true;
export { app, auth, db, googleProvider };
`;
const vite = await import(pathToFileURL(`${PROJECT_DIR}/node_modules/vite/dist/node/index.js`).href);
const react = (await import(pathToFileURL(`${PROJECT_DIR}/node_modules/@vitejs/plugin-react/dist/index.js`).href)).default;
const tailwind = (await import(pathToFileURL(`${PROJECT_DIR}/node_modules/@tailwindcss/vite/dist/index.mjs`).href)).default;
const emuPlugin = {
  name: "emulator-firebase",
  enforce: "pre",
  resolveId(source, importer) {
    if (importer && /[\\/]src[\\/]/.test(importer) && /(^|\/)lib\/firebase$/.test(source)) return "\0emu-firebase.js";
  },
  load(id) {
    if (id === "\0emu-firebase.js") return EMU_MODULE;
  },
};
const PORT = 5200;
const TEST_ENV_DIR = join(OUTPUT_DIR, "vite-env");
mkdirSync(TEST_ENV_DIR, { recursive: true });
const server = await vite.createServer({
  configFile: false,
  // An empty folder: the project's .env (real Firebase keys) is never loaded into the test page.
  envDir: TEST_ENV_DIR,
  root: PROJECT_DIR,
  cacheDir: join(OUTPUT_DIR, "vite-cache"),
  plugins: [emuPlugin, react(), tailwind()],
  server: { port: PORT, strictPort: true, warmup: { clientFiles: ["./src/main.tsx", "./src/pages/*.tsx"] } },
  logLevel: "warn",
});
await server.listen();
const APP = `http://localhost:${PORT}`;

// ---------------------------------------------------------------- headless Chrome, one connection per tab
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = join(OUT, "chrome-profile");
mkdirSync(profile, { recursive: true });
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const DBG = 9354;
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "about:blank"], { stdio: "ignore" });
const listTargets = async () => { try { return await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json(); } catch { return []; } };
let firstUrl;
for (let i = 0; i < 200 && !firstUrl; i++) {
  firstUrl = (await listTargets()).find((t) => t.type === "page")?.webSocketDebuggerUrl;
  if (!firstUrl) await sleep(200);
}
if (!firstUrl) throw new Error("Chrome debugging page not found");

// Console errors are counted, except while a step expects them (the cloud refusing a write)
let errorsAllowed = false;
let unexpectedErrors = 0;
let cdpTimeouts = 0;
function connect(url, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let n = 0;
    const pend = new Map();
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
      const isError = (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") || m.method === "Runtime.exceptionThrown";
      if (isError) {
        const text = m.method === "Runtime.exceptionThrown"
          ? m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text
          : m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
        if (!errorsAllowed) unexpectedErrors++;
        appendFileSync(logFile, `[${name}]${errorsAllowed ? " [expected: a refused write]" : ""} ${String(text).slice(0, 400)}\n`);
      }
    });
    ws.addEventListener("error", (e) => reject(e), { once: true });
    ws.addEventListener("open", () => {
      const send = (method, params = {}) => new Promise((res) => {
        const id = ++n;
        const timer = setTimeout(() => {
          pend.delete(id);
          cdpTimeouts++;
          console.log(`  (${name} did not answer ${method} within 30 s)`);
          res({ error: { message: `timeout: ${method}` } });
        }, 30_000);
        pend.set(id, (m) => { clearTimeout(timer); res(m); });
        ws.send(JSON.stringify({ id, method, params }));
      });
      const ev = async (expression) => {
        const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text };
        return r.result?.result?.value;
      };
      const waitFor = async (expr, ms = 15000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) { if ((await ev(expr)) === true) return true; await sleep(200); }
        return false;
      };
      resolve({ name, send, ev, waitFor, close: () => { try { ws.close(); } catch {} } });
    }, { once: true });
  });
}
const T1 = await connect(firstUrl, "tab 1");
await T1.send("Runtime.enable");
await T1.send("Page.enable");
async function newTab(url, name) {
  let targetId = (await T1.send("Target.createTarget", { url })).result?.targetId;
  if (!targetId) {
    try { targetId = (await (await fetch(`http://127.0.0.1:${DBG}/json/new?${url}`, { method: "PUT" })).json()).id; } catch {}
  }
  let u;
  for (let i = 0; i < 50 && !u; i++) { u = (await listTargets()).find((t) => t.id === targetId)?.webSocketDebuggerUrl; if (!u) await sleep(200); }
  const tab = await connect(u, name);
  await tab.send("Runtime.enable");
  await tab.send("Page.enable");
  tab.closeTab = async () => { tab.close(); await T1.send("Target.closeTarget", { targetId }); await sleep(600); };
  return tab;
}

// ---------------------------------------------------------------- page helpers (each takes the tab)
const HOME_READY = `location.pathname === '/' && !!document.querySelector('main#main') && !document.querySelector('.app-splash') && !document.querySelector('.page-skeleton')`;
const AT_LOGIN = `location.pathname === '/login' && !!document.querySelector('#auth-email') && !document.querySelector('.app-splash')`;
const SIGNED_IN = `!!document.querySelector('main#main') && !document.querySelector('#auth-email')`;
/** Saved sign-ins in this browser, by account id, in each place Firebase can keep one. */
const STORAGE = `(async () => {
  const uidOf = (v) => { try { return (typeof v === 'string' ? JSON.parse(v) : v)?.uid ?? '?'; } catch { return '?'; } };
  const keys = (s) => Object.keys(s).filter((k) => k.startsWith('firebase:authUser')).map((k) => uidOf(s.getItem(k)));
  const dbs = (await indexedDB.databases()).map((d) => d.name);
  let idb = [];
  if (dbs.includes('firebaseLocalStorageDb')) idb = await new Promise((res) => {
    const rq = indexedDB.open('firebaseLocalStorageDb');
    rq.onsuccess = () => { const d = rq.result; try { const g = d.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll();
      g.onsuccess = () => { res(g.result.filter((r) => String(r.fbase_key).startsWith('firebase:authUser')).map((r) => uidOf(r.value))); d.close(); };
      g.onerror = () => { res(['error']); d.close(); }; } catch (e) { res(['no store']); d.close(); } };
    rq.onerror = () => res(['open error']);
  });
  return { session: keys(sessionStorage), local: keys(localStorage), indexedDB: idb };
})()`;
const NONE_SAVED = J({ session: [], local: [], indexedDB: [] });
const setValJs = (t, sel, valueJs) => t.ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${valueJs});
  el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const setVal = (t, sel, v) => setValJs(t, sel, J(v));
const clickText = (t, sel, re) => t.ev(`(() => { const re = ${re.toString()}; const el = [...document.querySelectorAll(${J(sel)})].find((x) => re.test((x.innerText || x.textContent || '').trim())); if (!el) return false; el.click(); return true; })()`);
const press = async (t, key, code, vk) => {
  await t.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk });
  await t.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
};
const readToasts = (t) => t.ev(`[...document.querySelectorAll('.toast')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
const storeEval = (t, body) => t.ev(`import('/src/data/store.ts').then((m) => { ${body} })`);
const DIALOGS = `[...document.querySelectorAll('[role=dialog], [role=alertdialog]')]`;
const dialogWith = (text) => `${DIALOGS}.some((d) => d.innerText.includes(${J(text)}))`;
const dialogText = (t, text) => t.ev(`${DIALOGS}.map((d) => d.innerText.replace(/\\s+/g, ' ').trim()).find((x) => x.includes(${J(text)})) || ''`);
const clickDialogButton = (t, label) => t.ev(`(() => { const b = [...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find((x) => x.textContent.trim() === ${J(label)} && !x.disabled); b?.click(); return !!b; })()`);

async function dismissDialogs(t) {
  for (let i = 0; i < 6; i++) {
    const closed = await t.ev(`(() => { const d = ${DIALOGS}.find((x) => /Missed reminder|Reminder|What's new/.test(x.innerText)); if (!d) return false; const b = [...d.querySelectorAll('button')].find((x) => /^(Dismiss|Close|Got it|Done)/.test(x.textContent.trim()) || x.getAttribute('aria-label') === 'Close'); b?.click(); return !!b; })()`);
    if (!closed) break;
    await sleep(700);
  }
}
/** Signs in as `who`; false unless the sign-in page was showing and that account's Home opened. */
async function signIn(t, who, { remember }) {
  if ((await t.ev(AT_LOGIN)) !== true) {
    await t.send("Page.navigate", { url: APP + "/login" });
    // Already signed in (as anyone) the app leaves /login: that's a mistake in the test's steps
    if (!(await t.waitFor(AT_LOGIN, 90000))) return false;
  }
  if (!/Log in/.test((await t.ev(`document.querySelector('button[type=submit]')?.textContent || ''`)) ?? "")) {
    await clickText(t, "button:not([type=submit])", /^(Back to login|Log in)$/);
    await sleep(400);
  }
  await setVal(t, "#auth-email", who.email);
  await setVal(t, "#auth-password", who.pw);
  const checked = await t.ev(`document.querySelector('button[role=checkbox]')?.getAttribute('aria-checked')`);
  if ((checked === "true") !== remember) await t.ev(`(document.querySelector('button[role=checkbox]').click(), true)`);
  await t.ev(`(document.querySelector('button[type=submit]').click(), true)`);
  const reached = await t.waitFor(HOME_READY, 60000);
  if (reached) { await continueToPage("/", t.ev); await dismissDialogs(t); }
  return reached && (await storeEval(t, "return m.getState().settings.name;")) === who.name;
}
/** Opens Log out from the account menu; resolves with the question it asks. */
async function askToLogOut(t) {
  await t.ev(`(document.querySelector('[aria-label^="Account menu"]')?.click(), true)`);
  await t.waitFor(`!!document.querySelector('[role=menu][aria-label=Account]')`, 5000);
  await clickText(t, "[role=menu][aria-label=Account] [role=menuitem]", /^Log out$/);
  await t.waitFor(dialogWith("Are you sure you want to log out?"), 8000);
  return dialogText(t, "Are you sure you want to log out?");
}
/** Logs out (nothing unsaved expected) and resolves with the messages shown afterwards. */
async function logOut(t) {
  await askToLogOut(t);
  await clickDialogButton(t, "Log Out");
  const out = await t.waitFor(AT_LOGIN, 40000);
  await sleep(300);
  return { out, toasts: (await readToasts(t)) ?? [] };
}
/** What a tab ends up showing over `ms`: the app, the sign-in page, or still loading; and whether the app ever showed. */
async function settle(t, ms = 30000) {
  const t0 = Date.now();
  const seen = [];
  let s;
  while (Date.now() - t0 < ms) {
    s = await t.ev(`({ login: !!document.querySelector('#auth-email'), app: !!document.querySelector('main#main'), splash: !!document.querySelector('.app-splash') })`);
    const key = s ? (s.login ? "sign-in page" : s.app ? "app" : "loading") : "no answer";
    if (seen[seen.length - 1] !== key) seen.push(key);
    if (s && (s.app || s.login) && !s.splash && Date.now() - t0 > 6000) break;
    await sleep(300);
  }
  return { final: s?.login ? "sign-in page" : s?.app ? "app (signed in)" : "still loading", appShowed: seen.includes("app"), timeline: seen.join(" → ") };
}
async function closeModal(t) {
  for (let i = 0; i < 4; i++) {
    if ((await t.ev(`!!document.querySelector('.modal')`)) !== true) return true;
    await press(t, "Escape", "Escape", 27);
    await sleep(450);
    await clickDialogButton(t, "Discard Changes");
    await sleep(350);
  }
  return (await t.ev(`!document.querySelector('.modal')`)) === true;
}
async function openNew(t, label, ready = `!!document.querySelector('.modal button[type=submit]')`) {
  await closeModal(t);
  await t.ev(`(document.querySelector('.nav-new')?.click(), true)`);
  await t.waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((x) => x.offsetParent)`, 4000);
  await t.ev(`(() => { const b = [...document.querySelectorAll('[role=menuitem]')].find((x) => x.innerText.trim().split('\\n')[0].trim() === ${J(label)}); b?.click(); return !!b; })()`);
  return t.waitFor(ready, 6000);
}
const submitModal = (t) => t.ev(`(document.querySelector('.modal button[type=submit]')?.click(), true)`);
/** Submits the open form and resolves with the field messages shown (the form stays open when refused). */
async function submitAndReadErrors(t) {
  await submitModal(t);
  await t.waitFor(`!!document.querySelector('.modal .field-error') || !document.querySelector('.modal')`, 6000);
  await sleep(150);
  return { open: (await t.ev(`!!document.querySelector('.modal')`)) === true, errors: (await t.ev(`[...document.querySelectorAll('.modal .field-error')].map((e) => e.textContent.trim())`)) ?? [] };
}
const counts = (t) => storeEval(t, `const s = m.getState(); return { tasks: s.tasks.length, events: s.events.length, bills: s.bills.length, wishlist: s.wishlist.length, notes: s.notes.length, captures: s.captures.length, budget: s.settings.monthlyBudget };`);

// Warm-up: load the app and wait until the page stays put (a first run may make Vite optimise its
// dependencies and reload the page once; this way that happens before any test step).
for (let round = 1; round <= 6; round++) {
  await T1.send("Page.navigate", { url: APP + "/login" });
  await T1.waitFor(`!!document.querySelector('#auth-email')`, 120000);
  await T1.ev(`(window.__warmRound = ${round}, true)`);
  await sleep(4000);
  if ((await T1.ev("window.__warmRound")) === round && (await T1.ev(`!!document.querySelector('#auth-email')`)) === true) break;
  console.log(`  (dev server reloaded the page during warm-up, round ${round})`);
}
if (cdpTimeouts) console.log(`  NOTE  the page didn't answer ${cdpTimeouts} time(s) while the dev server compiled it at start-up (not a test step)`);
cdpTimeouts = 0;

try {
  // ------------------------------------------------------------------
  console.log("\n[1] Remember me on: a second tab never signs the first one out");
  ok("signed in with Remember me on", await signIn(T1, A, { remember: true }));
  ok("the sign-in is kept in IndexedDB only (shared by every tab, never moved)", J(await T1.ev(STORAGE)) === J({ session: [], local: [], indexedDB: [A.uid] }), J(await T1.ev(STORAGE)));
  const T2 = await newTab(APP + "/", "tab 2");
  ok("a second tab opens signed in", await T2.waitFor(HOME_READY, 90000));
  await dismissDialogs(T2);
  // Firebase checks IndexedDB for changes every 0.8 s; before the fix the first tab was signed out within ~1 s
  await sleep(8000);
  ok("8 s later the first tab is still signed in", (await T1.ev(SIGNED_IN)) === true, J(await T1.ev("location.pathname")));
  ok("…and so is the second", (await T2.ev(SIGNED_IN)) === true, J(await T2.ev("location.pathname")));
  ok("the saved sign-in is still there, in IndexedDB only", J(await T1.ev(STORAGE)) === J({ session: [], local: [], indexedDB: [A.uid] }), J(await T1.ev(STORAGE)));
  await T1.send("Page.reload", {});
  ok("reloading the first tab: still signed in", await T1.waitFor(HOME_READY, 90000));
  await continueToPage("/", T1.ev);
  await T2.send("Page.reload", {});
  ok("reloading the second tab: still signed in", await T2.waitFor(HOME_READY, 90000));
  await sleep(4000);
  ok("after both reloads, both tabs are still signed in", (await T1.ev(SIGNED_IN)) === true && (await T2.ev(SIGNED_IN)) === true);
  const tabTwoTask = { id: "tab2-task", title: "Added in the second tab", priority: "low", category: "other", recurring: "none", completed: false, createdAt: nowIso() };
  const flushed2 = await storeEval(T2, `m.upsert('tasks', ${J(tabTwoTask)}); return m.flushCloudSync();`);
  ok("a change made in the second tab is saved to the account", flushed2 === true && (await cloudOf(A)).tasks.some((t) => t.id === "tab2-task"), J(flushed2));
  ok("…and shows in the first tab", await T1.waitFor(`import('/src/data/store.ts').then((m) => m.getState().tasks.some((t) => t.id === 'tab2-task'))`, 20000));

  // ------------------------------------------------------------------
  console.log("\n[2] Log out ends the session in every tab and leaves no saved sign-in");
  // A copy of the sign-in in localStorage, as earlier versions kept it with Remember me
  await T1.ev(`(async () => {
    const rq = indexedDB.open('firebaseLocalStorageDb');
    const row = await new Promise((res) => { rq.onsuccess = () => { const d = rq.result; const g = d.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll(); g.onsuccess = () => { res(g.result.find((r) => String(r.fbase_key).startsWith('firebase:authUser'))); d.close(); }; }; });
    localStorage.setItem(row.fbase_key, JSON.stringify(row.value));
    return true;
  })()`);
  ok("(set up: an older version's copy of the sign-in is in localStorage too)", J(await T1.ev(STORAGE)) === J({ session: [], local: [A.uid], indexedDB: [A.uid] }), J(await T1.ev(STORAGE)));
  const question = await askToLogOut(T1);
  ok("Log out asks first, and says unsaved changes are uploaded first", /Anything not yet saved to the cloud is uploaded first/.test(question), question);
  await clickDialogButton(T1, "Log Out");
  ok("the first tab shows the sign-in page", await T1.waitFor(AT_LOGIN, 40000));
  const toastsAfter = (await readToasts(T1)) ?? [];
  ok("the message says everything is saved (the cloud confirmed it)", toastsAfter.some((x) => x.includes("Signed out") && x.includes("Everything is saved in your account.")), J(toastsAfter));
  ok("the second tab is signed out too", await T2.waitFor(AT_LOGIN, 20000), J(await T2.ev("location.pathname")));
  ok("no saved sign-in is left in this browser (session, local storage, IndexedDB)", J(await T1.ev(STORAGE)) === NONE_SAVED, J(await T1.ev(STORAGE)));
  await T2.closeTab();
  await T1.send("Page.navigate", { url: "about:blank" }); // every MyLifeHub tab closed
  await sleep(2000);
  const T3 = await newTab(APP + "/", "tab 3");
  const reopened = await settle(T3);
  ok("opening MyLifeHub again shows the sign-in page, never the account", reopened.final === "sign-in page" && !reopened.appShowed, `${reopened.final} · ${reopened.timeline}`);
  await T3.closeTab();
  await T1.send("Page.navigate", { url: APP + "/login" });
  await T1.waitFor(AT_LOGIN, 60000);

  // ------------------------------------------------------------------
  console.log("\n[3] Remember me off: kept for one tab; Log out signs out the account's other tabs and forgets only its own sign-ins");
  ok("signed in with Remember me off", await signIn(T1, A, { remember: false }));
  ok("the sign-in is kept for this tab only (session storage)", J(await T1.ev(STORAGE)) === J({ session: [A.uid], local: [], indexedDB: [] }), J(await T1.ev(STORAGE)));
  const T4 = await newTab(APP + "/login", "tab 4");
  const fourth = await settle(T4);
  ok("a new tab asks to sign in (the sign-in wasn't remembered)", fourth.final === "sign-in page" && !fourth.appShowed, `${fourth.final} · ${fourth.timeline}`);
  ok("the same account signs in there too (Remember me off)", await signIn(T4, A, { remember: false }));
  // Saved sign-ins of another account, which logging out must leave alone. They're under an app
  // name this app doesn't use, so Firebase itself never reads them.
  const OTHER_KEY = "firebase:authUser:demo-key:another-app";
  const OTHER = { uid: "another-account", email: "someone@example.com" };
  await T4.ev(`(async () => {
    localStorage.setItem(${J(OTHER_KEY)}, ${J(J(OTHER))});
    const rq = indexedDB.open('firebaseLocalStorageDb');
    await new Promise((res, rej) => { rq.onsuccess = () => { const d = rq.result; const tx = d.transaction('firebaseLocalStorage', 'readwrite'); tx.objectStore('firebaseLocalStorage').put({ fbase_key: ${J(OTHER_KEY)}, value: ${J(OTHER)} }); tx.oncomplete = () => { d.close(); res(); }; tx.onerror = () => rej(tx.error); }; rq.onerror = () => rej(rq.error); });
    return true;
  })()`);
  ok("(set up: another account's saved sign-in is in this browser too)", J(await T4.ev(STORAGE)) === J({ session: [A.uid], local: [OTHER.uid], indexedDB: [OTHER.uid] }), J(await T4.ev(STORAGE)));
  const outA = await logOut(T4);
  ok("Log out in the second tab", outA.out);
  ok("…signs out the first tab too (told by the tab that logged out)", await T1.waitFor(AT_LOGIN, 20000), J(await T1.ev("location.pathname")));
  const othersKept = J({ session: [], local: [OTHER.uid], indexedDB: [OTHER.uid] });
  ok("this account's saved sign-ins are gone from both tabs; the other account's are kept", J(await T1.ev(STORAGE)) === othersKept && J(await T4.ev(STORAGE)) === othersKept, `${J(await T1.ev(STORAGE))} ${J(await T4.ev(STORAGE))}`);
  await T4.ev(`(async () => {
    localStorage.removeItem(${J(OTHER_KEY)});
    const rq = indexedDB.open('firebaseLocalStorageDb');
    await new Promise((res) => { rq.onsuccess = () => { const d = rq.result; const tx = d.transaction('firebaseLocalStorage', 'readwrite'); tx.objectStore('firebaseLocalStorage').delete(${J(OTHER_KEY)}); tx.oncomplete = () => { d.close(); res(); }; }; });
    return true;
  })()`);
  ok("(clean-up: no saved sign-in left)", J(await T1.ev(STORAGE)) === NONE_SAVED, J(await T1.ev(STORAGE)));
  await T4.closeTab();

  // ------------------------------------------------------------------
  console.log("\n[4] Forms refuse what the cloud would refuse, and say why; nothing is saved");
  ok("signed in again (Remember me on)", await signIn(T1, A, { remember: true }));
  const before = await counts(T1);
  const cloudBefore = await cloudOf(A);

  await openNew(T1, "Task");
  await setValJs(T1, "#t-title", `'N'.repeat(2001)`);
  let r = await submitAndReadErrors(T1);
  ok("task name of 2,001 characters: refused, saying why", r.open && r.errors.includes("The name is too long (2,001 characters). The most allowed is 2,000."), J(r));
  await setValJs(T1, "#t-title", `'N'.repeat(2000)`);
  await setValJs(T1, "#t-desc", `'d'.repeat(100001)`);
  r = await submitAndReadErrors(T1);
  ok("task details of 100,001 characters: refused, saying why", r.open && r.errors.includes("The details are too long (100,001 characters). The most allowed is 100,000."), J(r));
  await setValJs(T1, "#t-desc", `'d'.repeat(100000)`);
  r = await submitAndReadErrors(T1);
  ok("at the limits exactly (2,000 and 100,000 characters) the task is saved", !r.open, J(r));

  await openNew(T1, "Event");
  await setVal(T1, "#e-title", "Picnic");
  await setValJs(T1, "#e-loc", `'P'.repeat(2001)`);
  r = await submitAndReadErrors(T1);
  ok("event place of 2,001 characters: refused, saying why", r.open && r.errors.includes("The place is too long (2,001 characters). The most allowed is 2,000."), J(r));
  await closeModal(T1);

  await openNew(T1, "Bill");
  await setVal(T1, "#b-name", "Rent");
  await setVal(T1, "#b-amt", "10000000000000000");
  r = await submitAndReadErrors(T1);
  ok("bill amount of 10,000,000,000,000,000: refused, saying why", r.open && r.errors.includes("The amount is too large. The most allowed is 1,000,000,000,000,000."), J(r));
  await closeModal(T1);

  await openNew(T1, "Wishlist item");
  await setVal(T1, "#w-name", "Lamp");
  await setVal(T1, "#w-price", "100");
  await setValJs(T1, "#w-link", `'https://example.com/' + 'a'.repeat(8173)`);
  r = await submitAndReadErrors(T1);
  ok("product link of 8,193 characters: refused, saying why", r.open && r.errors.includes("That link is too long (8,193 characters). The most allowed is 8,192."), J(r));
  await closeModal(T1);

  await openNew(T1, "Note");
  await setVal(T1, "#n-title", "Long note");
  await setValJs(T1, "#n-body", `'b'.repeat(500001)`);
  r = await submitAndReadErrors(T1);
  ok("note of 500,001 characters: refused, saying why", r.open && r.errors.includes("The note is too long (500,001 characters). The most allowed is 500,000."), J(r));
  await closeModal(T1);

  await openNew(T1, "Brain dump", `!!document.querySelector('#capture-text')`);
  await setValJs(T1, "#capture-text", `'c'.repeat(2001)`);
  await clickText(T1, ".modal button", /^Save$/);
  await T1.waitFor(`!!document.querySelector('#capture-error')`, 5000);
  const captureError = await T1.ev(`document.querySelector('#capture-error')?.textContent.trim() ?? ''`);
  ok("quick capture line of 2,001 characters: refused, saying why", captureError === "This is too long (2,001 characters). The most allowed is 2,000.", captureError);
  await closeModal(T1);

  await T1.ev(inAppNavExpr("/settings"));
  await T1.waitFor(`!!document.querySelector('#set-budget')`, 20000);
  await setVal(T1, "#set-budget", "10000000000000000");
  await T1.ev(`(document.querySelector('#set-budget').closest('form').requestSubmit(), true)`);
  await T1.waitFor(`[...document.querySelectorAll('.toast')].some((x) => x.innerText.includes('The budget is too large'))`, 5000);
  const budgetToasts = (await readToasts(T1)) ?? [];
  ok("budget of 10,000,000,000,000,000: refused, saying why", budgetToasts.some((x) => x.includes("The budget is too large. The most allowed is 1,000,000,000,000,000.")), J(budgetToasts));

  const after = await counts(T1);
  ok("nothing refused was added on this device (only the task at the limits)", J(after) === J({ ...before, tasks: before.tasks + 1 }), `${J(before)} → ${J(after)}`);
  await storeEval(T1, "return m.flushCloudSync();");
  const cloudAfter = await cloudOf(A);
  const atLimit = cloudAfter.tasks.find((t) => t.title === "N".repeat(2000));
  ok("the task at the limits is saved in the account", !!atLimit && atLimit.description?.length === 100000);
  ok("nothing refused reached the account", cloudAfter.tasks.length === cloudBefore.tasks.length + 1 && cloudAfter.events.length === cloudBefore.events.length && cloudAfter.bills.length === cloudBefore.bills.length
    && cloudAfter.wishlist.length === cloudBefore.wishlist.length && cloudAfter.notes.length === cloudBefore.notes.length);
  await T1.ev(inAppNavExpr("/"));
  await T1.waitFor(HOME_READY, 20000);

  // ------------------------------------------------------------------
  console.log("\n[5] A record the cloud refuses never holds back the others; Log out says what was really saved");
  errorsAllowed = true; // the cloud refusing the write may be logged by Firestore
  // Made the way an older version or another device could have made it (the forms no longer allow it)
  const refused = { id: "t-refused", title: "R".repeat(2001), priority: "low", category: "other", recurring: "none", completed: false, createdAt: nowIso() };
  await storeEval(T1, `m.upsert('tasks', ${J(refused)}); return true;`);
  const named = await T1.waitFor(`import('/src/data/store.ts').then((m) => (m.getStorageError() ?? '').includes("Couldn't save the task"))`, 20000);
  const syncError = await storeEval(T1, "return m.getStorageError();");
  ok("the sync error names the refused task and why", named && syncError.includes("“RRRR") && syncError.includes("The title is too long (2,001 characters)"), syncError);
  await openNew(T1, "Task");
  await setVal(T1, "#t-title", "Saved while another is refused");
  r = await submitAndReadErrors(T1);
  ok("a new task is added with the form", !r.open, J(r));
  let cloudNow = null;
  for (let i = 0; i < 40; i++) {
    cloudNow = await cloudOf(A);
    if (cloudNow.tasks.some((t) => t.title === "Saved while another is refused")) break;
    await sleep(500);
  }
  ok("…and it reaches the account, although the refused task is still waiting", cloudNow.tasks.some((t) => t.title === "Saved while another is refused"));
  ok("the refused task isn't in the account", !cloudNow.tasks.some((t) => t.id === "t-refused"));

  await askToLogOut(T1);
  await clickDialogButton(T1, "Log Out");
  const warned = await T1.waitFor(dialogWith("Some changes aren't saved to your account yet"), 30000);
  const warning = await dialogText(T1, "Some changes aren't saved to your account yet");
  ok("Log out warns that not everything is saved, naming the task", warned && warning.includes("Couldn't save the task “RRRR") && warning.includes("If you log out now, they're kept only in this browser until you sign in here again."), warning);
  ok("…offering to stay signed in or log out anyway", /Stay Signed In/.test(warning) && /Log Out Anyway/.test(warning), warning);
  await clickDialogButton(T1, "Stay Signed In");
  await sleep(2500);
  const stayToasts = (await readToasts(T1)) ?? [];
  ok("Stay Signed In: still signed in, nothing said about signing out", (await T1.ev(SIGNED_IN)) === true && !stayToasts.some((x) => x.includes("Signed out")), J(stayToasts));
  ok("…and the sign-in is still saved", J(await T1.ev(STORAGE)) === J({ session: [], local: [], indexedDB: [A.uid] }), J(await T1.ev(STORAGE)));

  await askToLogOut(T1);
  await clickDialogButton(T1, "Log Out");
  await T1.waitFor(dialogWith("Some changes aren't saved to your account yet"), 30000);
  await clickDialogButton(T1, "Log Out Anyway");
  ok("Log Out Anyway signs out", await T1.waitFor(AT_LOGIN, 40000));
  await sleep(300);
  const anywayToasts = (await readToasts(T1)) ?? [];
  ok("the message says some changes weren't saved, and where they are", anywayToasts.some((x) => x.includes("Signed out") && x.includes("Some changes weren't saved to your account. They're kept in this browser for when you sign in here again.")), J(anywayToasts));
  ok("…and never that everything is saved", !anywayToasts.some((x) => /Everything is saved|safely saved/.test(x)), J(anywayToasts));
  ok("no saved sign-in is left", J(await T1.ev(STORAGE)) === NONE_SAVED, J(await T1.ev(STORAGE)));

  ok("signing in again on this browser", await signIn(T1, A, { remember: true }));
  ok("the refused task is back (it was kept in this browser)", await T1.waitFor(`import('/src/data/store.ts').then((m) => m.getState().tasks.some((t) => t.id === 't-refused'))`, 20000));
  ok("…and named again as not saved", await T1.waitFor(`import('/src/data/store.ts').then((m) => (m.getStorageError() ?? '').includes("Couldn't save the task"))`, 20000));
  const cleared = await storeEval(T1, `m.remove('tasks', 't-refused'); return m.flushCloudSync();`);
  ok("once it's deleted, everything is saved", cleared === true && !(await storeEval(T1, "return m.getStorageError();")), J(cleared));
  errorsAllowed = false;
  const finalOut = await logOut(T1);
  ok("Log out then says everything is saved", finalOut.out && finalOut.toasts.some((x) => x.includes("Everything is saved in your account.")), J(finalOut.toasts));
  ok("no message anywhere claimed data was saved when it wasn't (no \"safely saved\")", ![...toastsAfter, ...stayToasts, ...anywayToasts, ...finalOut.toasts].some((x) => /safely saved/.test(x)));
  const cloudEnd = await cloudOf(A);
  ok("the account has every valid record, and none refused", cloudEnd.tasks.some((t) => t.id === "tab2-task") && cloudEnd.tasks.some((t) => t.title === "Saved while another is refused") && !cloudEnd.tasks.some((t) => t.id === "t-refused"));

  ok("no unexpected console errors or exceptions in any tab", unexpectedErrors === 0, `${unexpectedErrors} (see tests/.output/sign-in-safety/console.log)`);
  ok("the browser answered every command", cdpTimeouts === 0, `${cdpTimeouts} timeouts`);
} catch (e) {
  fail++;
  failures.push("test crashed");
  console.log("CRASH", e);
} finally {
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
  try { await T1.send("Browser.close"); } catch {}
  await sleep(500);
  try { chrome.kill(); } catch {}
  await server.close();
  await terminate(seed.db);
  process.exit(fail ? 1 : 0);
}
