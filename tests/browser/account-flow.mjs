// Browser test: registration → onboarding → setup → Dashboard, account switching, refresh,
// failed load with retry, page skeletons and the inline save indicator. Runs against the
// Firebase emulators only. Run: npm run test:browser (inside `firebase emulators:exec`).
// Screenshots and the browser console log go to tests/.output/account-flow/.
import { spawn } from "node:child_process";
import { continueToPage, inAppNavExpr } from "../support/open-page.mjs";
import { mkdirSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, PROJECT_DIR, registerAppHooks } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const PROJECT = PROJECT_DIR;
const OUT = join(OUTPUT_DIR, "account-flow");
rmSync(OUT, { recursive: true, force: true }); // fresh browser profile and logs for every run
mkdirSync(OUT, { recursive: true });
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");
const src = appModule;

let pass = 0, fail = 0;
const failures = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  PASS  ${label}${detail ? ` (${detail})` : ""}`); }
  else { fail++; failures.push(label); console.log(`  FAIL  ${label}${detail ? ` → ${detail}` : ""}`); }
};

// ---------------------------------------------------------------- seed an existing account (Alice)
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate, doc, getDoc, getDocs, collection } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const mock = await src("data/mock.ts");
const onboarding = await src("data/onboarding.ts");
const date = await src("lib/date.ts");
const today = date.todayISO();
const nowIso = () => new Date().toISOString();

function client(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  return { auth, db };
}
const A_EMAIL = "alice-ui@example.com", A_PW = "alice-pass-1";
const N_EMAIL = "newbie-ui@example.com", N_PW = "newbie-pass-1";
const ca = client("seed-a");
await warmUp(ca.db);
emu.setDb(ca.db);
const alice = (await createUserWithEmailAndPassword(ca.auth, A_EMAIL, A_PW)).user;
const aState = mock.emptyState();
aState.settings = { ...aState.settings, name: "Alice", monthlyBudget: 25000 };
const mk = (over) => ({ priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: nowIso(), ...over });
aState.tasks = [mk({ id: "a1", title: "ALICE-PRIVATE task", dueDate: today }), mk({ id: "a2", title: "ALICE second task", dueDate: date.addDays(today, 2) })];
aState.expenses = [{ id: "ax", title: "ALICE groceries", amount: 640, category: "food", date: today }];
aState.notes = [{ id: "an", kind: "note", title: "ALICE diary", body: "private", tags: [], pinned: false, color: "mint", date: today, createdAt: nowIso(), updatedAt: nowIso() }];
await sync.syncUserProfile(alice);
await sync.saveUserOnboarding(alice, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
await sync.writeFullWorkspace(alice.uid, aState, false);
const ALICE_MARKERS = ["ALICE-PRIVATE", "ALICE second", "ALICE groceries", "ALICE diary"];

async function cloudOf(email, pw, name) {
  const c = client(name);
  const u = (await signInWithEmailAndPassword(c.auth, email, pw)).user;
  const ws = await getDoc(doc(c.db, "users", u.uid, "appData", "workspace"));
  let total = 0;
  const all = [];
  for (const col of sync.DOMAIN_COLLECTIONS) {
    const snap = await getDocs(collection(c.db, "users", u.uid, col));
    total += snap.size;
    snap.forEach((d) => all.push(JSON.stringify(d.data())));
  }
  const profile = (await getDoc(doc(c.db, "users", u.uid))).data();
  await terminate(c.db);
  return { ws: ws.exists() ? ws.data() : null, total, text: all.join("\n"), profile };
}

// ---------------------------------------------------------------- app against the emulators
const EMU_MODULE = `
import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";
const app = getApps().length ? getApps()[0] : initializeApp({ apiKey: "demo-key", authDomain: "demo-mylifehub.firebaseapp.com", projectId: "demo-mylifehub", appId: "1:1:web:1" });
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
// Same Firestore setup as src/lib/firebase.ts (persistent cache), pointed at the emulator
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), ignoreUndefinedProperties: true });
connectFirestoreEmulator(db, "127.0.0.1", 8085);
const googleProvider = new GoogleAuthProvider();
export const missingFirebaseEnvKeys = [];
export const isFirebaseConfigured = true;
export { app, auth, db, googleProvider };
`;
const vite = await import(pathToFileURL(`${PROJECT}/node_modules/vite/dist/node/index.js`).href);
const react = (await import(pathToFileURL(`${PROJECT}/node_modules/@vitejs/plugin-react/dist/index.js`).href)).default;
const tailwind = (await import(pathToFileURL(`${PROJECT}/node_modules/@tailwindcss/vite/dist/index.mjs`).href)).default;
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
const PORT = 5192;
// The test's own Vite dependency cache (not shared with the dev server or the other browser
// suite), with every page scanned up front, so Vite never re-bundles dependencies mid-test.
const TEST_ENV_DIR = join(OUTPUT_DIR, "vite-env");
mkdirSync(TEST_ENV_DIR, { recursive: true });
const server = await vite.createServer({
  configFile: false,
  // An empty folder: the project's .env (real Firebase keys) is never loaded into the test page.
  envDir: TEST_ENV_DIR,
  root: PROJECT,
  // Both browser suites use the same Vite settings and one shared test cache, so switching suites
  // never makes Vite rebuild its dependency cache. The entry and pages are compiled at start-up.
  cacheDir: join(OUTPUT_DIR, "vite-cache"),
  plugins: [emuPlugin, react(), tailwind()],
  server: { port: PORT, strictPort: true, warmup: { clientFiles: ["./src/main.tsx", "./src/pages/*.tsx"] } },
  logLevel: "warn",
});
await server.listen();
const APP = `http://localhost:${PORT}`;

// ---------------------------------------------------------------- headless Chrome via DevTools
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = join(OUT, "chrome-profile");
mkdirSync(profile, { recursive: true });
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const DBG = 9342;
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required",
  `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 200 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json()).find((t) => t.type === "page")?.webSocketDebuggerUrl; } catch {}
  if (!wsUrl) await sleep(200);
}
if (!wsUrl) throw new Error("Chrome debugging page not found");
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let msgId = 0;
const pending = new Map();
let errorsAllowed = false;
let unexpectedErrors = 0;
let intercept = null; // (params) => Promise<void> while request interception is on
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Fetch.requestPaused" && intercept) { void intercept(m.params); return; }
  const isError = (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") || m.method === "Runtime.exceptionThrown";
  if (isError) {
    const text = m.method === "Runtime.exceptionThrown"
      ? m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text
      : m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (!errorsAllowed) unexpectedErrors++;
    appendFileSync(logFile, `${errorsAllowed ? "[expected during network failure] " : ""}${text.slice(0, 400)}\n`);
  }
});
// DevTools commands time out after 30 s, so an unresponsive browser fails the test instead of hanging it.
let cdpTimeouts = 0;
const send = (method, params = {}) => new Promise((resolve) => {
  const n = ++msgId;
  const timer = setTimeout(() => {
    pending.delete(n);
    cdpTimeouts++;
    console.log(`  (browser did not answer ${method} within 30 s)`);
    resolve({ error: { message: `timeout: ${method}` } });
  }, 30_000);
  pending.set(n, (m) => { clearTimeout(timer); resolve(m); });
  ws.send(JSON.stringify({ id: n, method, params }));
});
const ev = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text };
  return r.result?.result?.value;
};
const waitFor = async (expr, ms = 15000, every = 150) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if ((await ev(expr)) === true) return Date.now() - t0; await sleep(every); }
  return -1;
};
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, "base64"));
};
const J = JSON.stringify;
// A fresh load shows Home (the app always opens there); other pages are opened inside the app
const go = async (path) => { await send("Page.navigate", { url: APP + path }); await sleep(500); await continueToPage(path, ev); };
const setVal = (sel, v) => ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${J(v)});
  el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const clickBtn = (text, scope = "document") => ev(`(() => { const b = [...${scope}.querySelectorAll('button, [role=menuitem]')].find(b => b.textContent.replace(/\\s+/g,' ').trim().includes(${J(text)}) && !b.disabled && b.getAttribute('aria-disabled') !== 'true'); b?.click(); return !!b; })()`);
const bodyHas = (text) => `document.body.innerText.includes(${J(text)})`;
const catVisible = `[...document.querySelectorAll('[role=status]')].some(el => el.classList.contains('fixed') && el.querySelector('img[alt=MyLifeHub]'))`;
const catLabel = `([...document.querySelectorAll('[role=status]')].find(el => el.classList.contains('fixed') && el.querySelector('img[alt=MyLifeHub]'))?.getAttribute('aria-label') ?? '')`;
const appState = () => ev(`import('/src/data/store.ts').then(m => JSON.parse(JSON.stringify(m.getState())))`);
const recordCount = (s) => ["tasks", "events", "reminders", "savings", "bills", "expenses", "wishlist", "goals", "notes"].reduce((k, c) => k + (s?.[c]?.length ?? 0), 0);
const showsAlice = () => ev(`(${J(ALICE_MARKERS)}).some(t => document.body.innerText.includes(t))`);
const path = () => ev("location.pathname");
async function login(email, pw) {
  await go("/login");
  await waitFor(`!!document.querySelector('#auth-email')`, 20000);
  await setVal("#auth-email", email);
  await setVal("#auth-password", pw);
  await ev(`document.querySelector('button[type=submit]').click(), true`);
}
async function logout() {
  await ev(`document.querySelector('.nav-avatar')?.click(), true`);
  await sleep(300);
  await clickBtn("Log out");
  // Logging out asks first; confirm in the dialog.
  await waitFor(`!!document.querySelector('[role=alertdialog]')`, 8000);
  await clickBtn("Log Out", `document.querySelector('[role=alertdialog]')`);
  await waitFor(`location.pathname === '/login' && !!document.querySelector('#auth-email')`, 15000);
}
/** Samples the screen while something loads, to catch any moment another account's data shows. */
async function watchFor(ms, probe) {
  const seen = [];
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { seen.push(await ev(probe)); await sleep(80); }
  return seen;
}

await send("Runtime.enable");
await send("Page.enable");
await send("Network.enable");

// Warm-up: load the app and wait until the page stays put. A first run may make Vite optimise its
// dependencies and reload the page once; this way that happens before any test step.
for (let round = 1; round <= 6; round++) {
  await send("Page.navigate", { url: APP + "/login" });
  await waitFor(`!!document.querySelector('#auth-email')`, 120000);
  await ev(`(window.__warmRound = ${round}, true)`);
  await sleep(4000);
  if ((await ev("window.__warmRound")) === round && (await ev(`!!document.querySelector('#auth-email')`)) === true) break;
  console.log(`  (dev server reloaded the page during warm-up, round ${round})`);
}

try {
  // ------------------------------------------------------------ registration → onboarding
  console.log("\n[U1] New user registration");
  await go("/login");
  await waitFor(`!!document.querySelector('#auth-email')`, 20000);
  await clickBtn("Create an account");
  await waitFor(`!!document.querySelector('#auth-name')`);
  await setVal("#auth-name", "Nora");
  await setVal("#auth-email", N_EMAIL);
  await setVal("#auth-password", N_PW);
  await setVal("#auth-confirm", N_PW);
  await ev(`document.querySelector('button[type=submit]').click(), true`);
  const seenDuringSignup = await watchFor(3500, `JSON.stringify({ p: location.pathname, dash: document.body.innerText.includes("Today's tasks") })`);
  ok("never shows the Dashboard before onboarding", seenDuringSignup.every((x) => !JSON.parse(x).dash), seenDuringSignup.map((x) => JSON.parse(x).p).filter((v, i, a) => a.indexOf(v) === i).join(" → "));
  ok("lands on the 5-question onboarding", (await waitFor(`location.pathname === '/onboarding' && ${bodyHas("What is your main reason for using MyLifeHub?")}`, 20000)) >= 0);
  let cloudNew = await cloudOf(N_EMAIL, N_PW, "check-n1");
  ok("before finishing onboarding: profile saved, no workspace, no records", !!cloudNew.profile && cloudNew.ws === null && cloudNew.total === 0);
  await shot("u1-onboarding-q1");

  console.log("\n[U2] Answer the five questions, then setup");
  await clickBtn("Manage my monthly budget");
  await clickBtn("Continue");
  await waitFor(`!!document.querySelector('#onb-income')`);
  await setVal("#onb-income", "30000");
  await clickBtn("Continue");
  await waitFor(`!!document.querySelector('#onb-budget')`);
  await setVal("#onb-budget", "18000");
  await clickBtn("Continue");
  await waitFor(bodyHas("What financial activities do you want to track?"));
  await clickBtn("Monthly budget");
  await clickBtn("Continue");
  await waitFor(bodyHas("When would you like to receive reminders?"));
  await clickBtn("When approaching my budget limit");
  // Slow the network so the setup screen is observable (setup waits for real completion)
  await send("Network.emulateNetworkConditions", { offline: false, latency: 700, downloadThroughput: -1, uploadThroughput: -1 });
  await clickBtn("Finish setup");
  const catMs = await waitFor(`${catVisible} && ${catLabel}.includes('Setting up')`, 8000, 50);
  ok("finishing shows the cat 'Setting up your little space...' screen", catMs >= 0);
  if (catMs >= 0) { await sleep(1500); if (await ev(catVisible)) await shot("u2-setting-up"); }
  const dashMs = await waitFor(`location.pathname === '/' && ${bodyHas("Today's tasks")} && !${catVisible}`, 40000);
  ok("then opens the Dashboard by itself (no refresh)", dashMs >= 0, `${dashMs} ms after the cat`);
  await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await sleep(800);
  let st = await appState();
  ok("new workspace is completely empty (0 records, 0 captures)", recordCount(st) === 0 && st.captures.length === 0, `${recordCount(st)} records`);
  ok("onboarding answers applied (budget 18,000, budget-first dashboard)", st.settings.monthlyBudget === 18000 && st.settings.dashboard.order[1] === "money");
  ok("Dashboard shows empty states", await ev(`${bodyHas("Nothing due today")} || ${bodyHas("A clear day")}`));
  await shot("u2-new-dashboard");
  cloudNew = await cloudOf(N_EMAIL, N_PW, "check-n2");
  ok("cloud: workspace created, 0 records, onboarding completed", !!cloudNew.ws && cloudNew.total === 0 && cloudNew.profile.onboarding?.completed === true);

  // Money for someone new: Get started (the budget from onboarding is already ticked) and empty
  // states that say what to do. Nothing here saves anything to the account.
  console.log("\n[U2b] Money for a brand-new account");
  const inApp = (p) => ev(`(history.pushState(null, "", ${J(p)}), dispatchEvent(new PopStateEvent("popstate")), true)`);
  const startCard = `document.querySelector('[aria-labelledby=money-start]')`;
  await inApp("/money?item=budget");
  ok("Money shows Get started, with the budget from onboarding ticked (1 of 3 done)", (await waitFor(`!!${startCard} && ${bodyHas("1 of 3 done")}`, 15000)) >= 0);
  ok("…its other two steps can be done from there", (await ev(`[...${startCard}.querySelectorAll('button:not([disabled])')].map((b) => b.textContent).join('|')`))?.includes("Log your first expense"));
  ok("Budget shows a safe amount to spend each day", (await waitFor(`${bodyHas("Safe per day")} && !!document.querySelector('.money-headline.is-accent')`, 8000)) >= 0);
  ok("…with no spending yet: Spent ₱0, and By category says nothing's spent", (await waitFor(`(document.querySelector('.money-strip .money-cell:nth-child(3) .money-cell-value')?.textContent ?? '').replace(/[^0-9]/g, '') === '0' && ${bodyHas("Nothing spent in")} && !document.querySelector('.money-cats')`, 4000)) >= 0);
  await shot("u2-money-new");
  await ev(`document.querySelector('#tab-activity').click(), true`);
  ok("Daily ledger says nothing's there yet and how to start", (await waitFor(`${bodyHas("Nothing in your ledger yet")} && ${bodyHas("Log expense")}`, 8000)) >= 0);
  await ev(`document.querySelector('#tab-jars').click(), true`);
  ok("Savings jars offers to create the first jar", (await waitFor(`${bodyHas("No savings jars yet")} && ${bodyHas("Create your first jar")}`, 8000)) >= 0);
  await ev(`[...${startCard}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Hide').click(), true`);
  ok("Hide puts Get started away", (await waitFor(`!${startCard}`, 4000)) >= 0);
  await inApp("/");
  await waitFor(`location.pathname === '/'`, 5000);
  await inApp("/money?item=budget");
  await waitFor(`!!document.querySelector('#tab-budget')`, 8000);
  await sleep(400);
  ok("…and it stays away when Money is opened again", (await ev(`!${startCard}`)) === true);
  st = await appState();
  ok("looking around Money saved nothing (still 0 records)", recordCount(st) === 0, `${recordCount(st)} records`);

  // ------------------------------------------------------------ switching accounts
  console.log("\n[U3] New user signs out, Alice signs in");
  await logout();
  ok("sign-out returns to the login page", (await path()) === "/login");
  // Signed out, a page's address shows the sign-in screen; signing in there still goes to Home
  await send("Page.navigate", { url: APP + "/money?tab=bills" });
  ok("signed out, a page's address shows the sign-in screen", (await waitFor(`location.pathname === '/login' && !!document.querySelector('#auth-email')`, 20000)) >= 0, await path());
  // A protected page asked for inside the app (no reload): the sign-in screen, which used to
  // continue to that page afterwards; now it continues to Home
  await ev(`(history.pushState(null, "", "/money?tab=bills"), dispatchEvent(new PopStateEvent("popstate")), true)`);
  await sleep(300);
  await waitFor(`location.pathname === '/login' && !!document.querySelector('#auth-email')`, 20000);
  await setVal("#auth-email", A_EMAIL);
  await setVal("#auth-password", A_PW);
  await ev(`document.querySelector('button[type=submit]').click(), true`);
  ok("Alice skips onboarding and gets her Dashboard", (await waitFor(`location.pathname === '/' && ${bodyHas("ALICE-PRIVATE task")}`, 25000)) >= 0);
  st = await appState();
  ok("Alice's store holds exactly her 4 records", recordCount(st) === 4 && st.settings.name === "Alice");

  console.log("\n[U4] Alice signs out, the new user signs in again (slow network)");
  await logout();
  await send("Network.emulateNetworkConditions", { offline: false, latency: 500, downloadThroughput: -1, uploadThroughput: -1 });
  await login(N_EMAIL, N_PW);
  const seen = await watchFor(5000, `JSON.stringify({ alice: ${J(ALICE_MARKERS)}.some(t => document.body.innerText.includes(t)), cat: ${catVisible}, dash: document.body.innerText.includes("Today's tasks") })`);
  const parsed = seen.map((x) => JSON.parse(x));
  ok("while loading, the cat shows and no Dashboard appears early", parsed.some((x) => x.cat) && !parsed.some((x) => x.dash && x.cat));
  ok("at no moment is any of Alice's data on screen", parsed.every((x) => !x.alice), `${parsed.length} samples`);
  await waitFor(`location.pathname === '/' && ${bodyHas("Today's tasks")} && !${catVisible}`, 30000);
  await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  st = await appState();
  ok("the new user's workspace is still empty, none of Alice's records", recordCount(st) === 0 && !(await showsAlice()));
  // Typing a page's address loads the app afresh: it opens on Home, never on the typed page
  await send("Page.navigate", { url: APP + "/tasks?tab=all" });
  const tasksSamples = await watchFor(4000, `${J(ALICE_MARKERS)}.some(t => document.body.innerText.includes(t))`);
  // The detail counts each kind of sample: true = Alice's text on screen; anything else that isn't false = the probe got no answer
  ok("loading the app again never shows any of Alice's data", tasksSamples.every((x) => x === false), `${tasksSamples.length} samples: ${JSON.stringify(tasksSamples.reduce((m, x) => ((m[String(x)] = (m[String(x)] ?? 0) + 1), m), {}))}`);
  ok("a typed page address opens on Home", (await waitFor(`location.pathname === '/' && !${catVisible} && ${bodyHas("Today's tasks")}`, 25000)) >= 0, await ev("location.pathname"));
  await ev(inAppNavExpr("/tasks?tab=all"));
  ok("Tasks page shows its empty state once loaded", (await waitFor(`location.pathname === '/tasks' && !${catVisible} && (${bodyHas("No tasks yet")} || ${bodyHas("Nothing")})`, 25000)) >= 0, await ev("document.body.innerText.slice(0, 120).replace(/\n/g, ' | ')"));

  console.log("\n[U5] Browser refresh");
  // Record, from inside the reloading page itself, whether the cat loading screen appeared, so the
  // check doesn't depend on catching it by polling while the browser is busy loading.
  const watcher = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const record = () => {
        const el = [...document.querySelectorAll('[role=status]')].find((e) => e.classList.contains('fixed') && e.querySelector('img[alt=MyLifeHub]'));
        if (el && !window.__catSeen) window.__catSeen = el.getAttribute('aria-label') || 'cat';
      };
      new MutationObserver(record).observe(document, { childList: true, subtree: true, attributes: true });
    })();`,
  });
  await ev("(window.__beforeReload = true, true)");
  const reloadSent = await send("Page.reload", {});
  await sleep(500);
  await waitFor(`location.pathname === '/' && !${catVisible}`, 25000);
  const after = await ev(`JSON.stringify({ reloaded: !window.__beforeReload, nav: performance.getEntriesByType('navigation')[0]?.type, cat: window.__catSeen || '' })`);
  const r = typeof after === "string" ? JSON.parse(after) : { reloaded: false, nav: "?", cat: "" };
  ok("refresh really reloaded the page", r.reloaded && r.nav === "reload", `${after}${reloadSent?.error ? " · reload error: " + reloadSent.error.message : ""}`);
  ok("refresh shows the cat while restoring", r.cat.length > 0, r.cat || after);
  if (watcher?.result?.identifier) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: watcher.result.identifier });
  ok("then restores the same (new) user's workspace, on Home (not the Tasks page that was open)", (await waitFor(`location.pathname === '/' && !${catVisible} && ${bodyHas("Today's tasks")}`, 25000)) >= 0, await ev("location.pathname"));
  st = await appState();
  ok("still 0 records and the onboarding budget", recordCount(st) === 0 && st.settings.monthlyBudget === 18000 && !(await showsAlice()));

  // ------------------------------------------------------------ failed load + retry
  console.log("\n[U6] Firebase unreachable during load → error and retry");
  errorsAllowed = true;
  intercept = (p) => send("Fetch.failRequest", { requestId: p.requestId, errorReason: "ConnectionRefused" });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*127.0.0.1:8085*" }] });
  await send("Page.reload", {});
  const errMs = await waitFor(`${bodyHas("We couldn't open your space")} && [...document.querySelectorAll('button')].some(b => b.textContent.includes('Try again'))`, 60000, 300);
  ok("shows a clear error with Try again (not an empty Dashboard)", errMs >= 0, `${errMs} ms`);
  ok("the Dashboard isn't shown behind it", !(await ev(bodyHas("Today's tasks"))));
  await shot("u6-load-error");
  await send("Fetch.disable", {});
  intercept = null;
  let attempts = 0;
  let retryMs = -1;
  while (attempts < 4 && retryMs < 0) {
    attempts++;
    await clickBtn("Try again");
    retryMs = await waitFor(`!${catVisible} && !${bodyHas("We couldn't open your space")} && location.pathname === '/'`, 20000, 300);
  }
  ok("Try again loads the workspace once the connection is back", retryMs >= 0, `attempt ${attempts}`);
  st = await appState();
  ok("…the right one (still empty, budget 18,000)", recordCount(st) === 0 && st.settings.monthlyBudget === 18000, `${recordCount(st)} records, budget ${st?.settings?.monthlyBudget}, name ${JSON.stringify(st?.settings?.name)}`);
  cloudNew = await cloudOf(N_EMAIL, N_PW, "check-n3");
  ok("the failed load didn't change the cloud workspace", !!cloudNew.ws && cloudNew.total === 0 && cloudNew.ws.settings.monthlyBudget === 18000);
  await sleep(1500);
  errorsAllowed = false;

  // ------------------------------------------------------------ skeleton for page loading
  console.log("\n[U7] Ordinary page loading uses skeletons, not the cat");
  await go("/");
  await waitFor(`${bodyHas("Today's tasks")} && !${catVisible}`, 20000);
  intercept = async (p) => { await sleep(1800); await send("Fetch.continueRequest", { requestId: p.requestId }); };
  await send("Fetch.enable", { patterns: [{ urlPattern: "*src/pages/Journal.tsx*" }] });
  await ev(`(() => { const a = [...document.querySelectorAll('a[href="/journal"]')][0]; a?.click(); return !!a; })()`);
  const skMs = await waitFor(`!!document.querySelector('[aria-label="Loading page"]')`, 1500, 40);
  ok("opening a page shows its skeleton while it loads", skMs >= 0);
  ok("…and no full-screen cat", !(await ev(catVisible)));
  await shot("u7-page-skeleton");
  ok("the page then replaces the skeleton", (await waitFor(`!document.querySelector('[aria-label="Loading page"]') && location.pathname === '/journal'`, 10000)) >= 0);
  await send("Fetch.disable", {});
  intercept = null;

  // ------------------------------------------------------------ inline save indicator
  console.log("\n[U8] Saving a record uses a small inline indicator");
  // Hold Firestore's write requests for 2.5 s so the upload is observably in progress
  intercept = async (p) => { await sleep(2500); await send("Fetch.continueRequest", { requestId: p.requestId }); };
  await send("Fetch.enable", { patterns: [{ urlPattern: "*Firestore/Write/channel*" }] });
  await ev(`import('/src/data/store.ts').then(m => { m.upsert('tasks', { id: 't-ui', title: 'Newly added task', priority: 'medium', category: 'personal', recurring: 'none', completed: false, createdAt: new Date().toISOString(), dueDate: ${J(today)} }); return true; })`);
  const savingMs = await waitFor(`[...document.querySelectorAll('.nav-sync')].some(el => el.textContent.includes('Saving'))`, 4000, 50);
  const probe = `(() => { const el = document.querySelector('.nav-sync'); if (!el) return 'absent'; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return JSON.stringify({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), op: cs.opacity, disp: cs.display, vis: cs.visibility, text: el.textContent }); })()`;
  await sleep(350);
  console.log("    nav-sync:", await ev(probe));
  await shot("u8-saving-indicator");
  ok("'Saving...' appears beside the page title while uploading", savingMs >= 0);
  ok("…with no full-screen loading", !(await ev(catVisible)));
  ok("and disappears once saved", (await waitFor(`!document.querySelector('.nav-sync')`, 20000)) >= 0);
  await send("Fetch.disable", {});
  intercept = null;
  cloudNew = await cloudOf(N_EMAIL, N_PW, "check-n4");
  ok("the task reached the new user's cloud (and only there)", cloudNew.total === 1 && cloudNew.text.includes("Newly added task"));

  console.log("\n[U10] A ringing alarm stops when the account signs out");
  await go("/");
  await waitFor(`${bodyHas("Today's tasks")} && !${catVisible}`, 20000);
  // Record the alarm sound's repeat timer (started by src/lib/alarmAudio.ts) and whether it is cleared
  await ev(`(() => {
    window.__alarmLoops = new Set();
    const si = window.setInterval.bind(window), ci = window.clearInterval.bind(window);
    window.setInterval = (fn, ms, ...rest) => { const id = si(fn, ms, ...rest); if (ms === 3400) window.__alarmLoops.add(id); return id; };
    window.clearInterval = (id) => { window.__alarmLoops.delete(id); return ci(id); };
    return true;
  })()`);
  await ev(`import('/src/data/store.ts').then(m => { m.updateAlarmSettings({ defaultPreset: 'persistent', soundEnabled: true }); return true; })`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 700, y: 120, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 700, y: 120, button: "left", clickCount: 1 });
  await sleep(300);
  await ev(`window.dispatchEvent(new CustomEvent('daydream:test-alarm', { detail: { mode: 'active' } })), true`);
  const ringing = await waitFor(`window.__alarmLoops.size > 0`, 5000);
  ok("the test alarm rings with a repeating sound", ringing >= 0);
  await shot("u10-alarm-ringing");
  await logout();
  ok("after sign-out the alarm sound loop is stopped", (await ev(`window.__alarmLoops.size`)) === 0, `${await ev("window.__alarmLoops.size")} loops left`);
  await login(N_EMAIL, N_PW);
  await waitFor(`location.pathname === '/' && !${catVisible}`, 25000);
  await ev(`import('/src/data/store.ts').then(m => { m.updateAlarmSettings({ defaultPreset: 'standard' }); return true; })`);

  console.log("\n[U9] Alice's data after everything");
  const cloudA = await cloudOf(A_EMAIL, A_PW, "check-a");
  ok("Alice still has exactly her 4 records, none of the new user's", cloudA.total === 4 && !cloudA.text.includes("Newly added task") && cloudA.ws.settings.name === "Alice");
  ok("no unexpected console errors or exceptions", unexpectedErrors === 0, `${unexpectedErrors} (see console.log)`);
} catch (e) {
  fail++;
  failures.push("test crashed");
  console.log("CRASH", e);
} finally {
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
  try { await send("Browser.close"); } catch {}
  await sleep(500);
  try { chrome.kill(); } catch {}
  await server.close();
  await terminate(ca.db);
  process.exit(fail ? 1 : 0);
}
