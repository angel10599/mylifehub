// Browser test of a month change: December 2026 → January 2027 (a new year too), against the
// Firebase emulators. The page's clock is set to 31 December 2026, 11:57:30 PM (local time) and
// then runs on normally, so the open app passes midnight by itself; other steps reload the page
// (opening the app in January) and sign out and in again. Two test accounts: one whose budget
// doesn't repeat (the default) and one with "Repeat my budget every month" on.
// Checks: each month's own budget entry (made once), December's history kept, January's spending
// from zero, savings jars unchanged, the December money summary (once, in plain words, opening
// December), and the cloud copy. Run inside `firebase emulators:exec` (see tests/browser/README or
// package.json). Screenshots and the console log go to tests/.output/month-change/.
import { spawn } from "node:child_process";
import { continueToPage } from "../support/open-page.mjs";
import { mkdirSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, PROJECT_DIR, registerAppHooks } from "../support/hooks.mjs";
assertEmulatorOnly();
await waitForEmulators();
const PROJECT = PROJECT_DIR;
const OUT = join(OUTPUT_DIR, "month-change");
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

// ---------------------------------------------------------------- seed two accounts
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const mock = await src("data/mock.ts");
const onboarding = await src("data/onboarding.ts");
const date = await src("lib/date.ts");
const sel = await src("data/selectors.ts");
const storeMod = await src("data/store.ts");

const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, "seed");
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = getFirestore(app);
connectFirestoreEmulator(db, "127.0.0.1", 8085);
await warmUp(db);
emu.setDb(db);
const nowIso = () => new Date().toISOString();

// December 2026 records (fixed dates, so the test doesn't depend on today's real date)
const DEC = "2026-12", JAN = "2027-01", NOV = "2026-11";
function seedFor(name, repeat) {
  const s = mock.seedState();
  s.tasks = []; s.events = []; s.reminders = []; s.wishlist = []; s.goals = []; s.notes = []; s.storedNotifs = [];
  s.expenses = [
    { id: "x-dec-1", title: "Noche Buena groceries", amount: 3500, category: "food", date: "2026-12-24" },
    { id: "x-dec-2", title: "Jeepney and train", amount: 640, category: "transport", date: "2026-12-10" },
    { id: "x-dec-3", title: "Gifts", amount: 2200, category: "shopping", date: "2026-12-18" },
    { id: "x-nov-1", title: "November groceries", amount: 2900, category: "food", date: "2026-11-20" },
  ];
  s.bills = [{ id: "b-power", name: "Electricity", amount: 1800, category: "electricity", dueDate: "2027-01-15", frequency: "monthly", offsets: [], history: [{ id: "bp-dec", paidOn: "2026-12-15", amount: 1800, forDue: "2026-12-15" }] }];
  s.savings = [
    { id: "j-trip", name: "Japan trip", target: 85000, targetDate: "2027-07-14", color: "#e598d8", icon: "piggy", achieved: false, createdAt: "2026-10-01T00:00:00.000Z",
      history: [{ id: "jt-1", date: "2026-10-05", amount: 30000 }, { id: "jt-2", date: "2026-12-05", amount: 5000 }, { id: "jt-3", date: "2026-12-28", amount: -1000, note: "Fare" }] },
    { id: "j-fund", name: "Emergency fund", target: 60000, color: "#6ec5a7", icon: "piggy", achieved: false, createdAt: "2026-09-01T00:00:00.000Z",
      history: [{ id: "jf-1", date: "2026-09-02", amount: 20000 }, { id: "jf-2", date: "2026-12-20", amount: 2500 }] },
  ];
  s.settings = { ...s.settings, name, monthlyBudget: 25000, monthlyBudgets: { [NOV]: 22000, [DEC]: 25000 },
    alarms: { ...s.settings.alarms, enabled: false, soundEnabled: false, browserNotifications: false } };
  if (repeat) s.settings.budgetRepeat = true;
  else delete s.settings.budgetRepeat;
  return s;
}
const ACC = {
  A: { email: "month-a@example.com", password: "month-a-pw-1", seed: seedFor("Mara", false) },
  B: { email: "month-b@example.com", password: "month-b-pw-1", seed: seedFor("Bea", true) },
};
for (const a of Object.values(ACC)) {
  const user = (await createUserWithEmailAndPassword(auth, a.email, a.password)).user;
  a.uid = user.uid;
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
  await sync.writeFullWorkspace(user.uid, a.seed, false);
}
/** The account's cloud copy, read as that account. */
async function cloudOf(a) {
  await signInWithEmailAndPassword(auth, a.email, a.password);
  return (await sync.fetchUserWorkspace(a.uid)).rawState;
}
// What December should add up to, worked out here from the seeded records
const seedA = ACC.A.seed;
const decSpent = seedA.expenses.filter((e) => e.date.startsWith(DEC)).reduce((a, e) => a + e.amount, 0) + 1800; // + the bill paid on Dec 15
const decIn = 5000 + 2500, decOut = 1000;
const balances = (s) => Object.fromEntries(s.savings.map((g) => [g.id, storeMod.savedAmount(g)]).sort(([a], [b]) => a.localeCompare(b)));
const seedBalances = balances(seedA);
const peso = (n) => "₱" + Math.round(n).toLocaleString("en-US");
console.log("seeded 2 accounts; December spent", decSpent, "jar balances", JSON.stringify(seedBalances));

// The page's clock: 31 Dec 2026, 11:57:30 PM local time, running on from there
const FAKE_START = new Date(2026, 11, 31, 23, 57, 30).getTime();
const CLOCK = (offset) => `(() => { const RealDate = Date; const offset = ${offset};
  class FakeDate extends RealDate { constructor(...a) { if (a.length === 0) super(RealDate.now() + offset); else super(...a); } static now() { return RealDate.now() + offset; } }
  FakeDate.parse = RealDate.parse; FakeDate.UTC = RealDate.UTC; globalThis.Date = FakeDate; })();`;

// ---------------------------------------------------------------- serve the app against the emulators
const EMU_MODULE = `
import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";
const app = getApps().length ? getApps()[0] : initializeApp({ apiKey: "demo-key", authDomain: "demo-mylifehub.firebaseapp.com", projectId: "demo-mylifehub", appId: "1:1:web:1" });
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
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
const PORT = 5195;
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

// ---------------------------------------------------------------- headless Chrome
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = join(OUT, "chrome-profile");
mkdirSync(profile, { recursive: true });
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const DBG = 9345;
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "about:blank"], { stdio: "ignore" });
chrome.on("exit", (code) => console.log("chrome exited", code));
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
let consoleErrors = 0;
/** Warnings that a change from this device was dropped at sign-in (another device changed it first). */
const droppedChanges = [];
/** Requests the browser couldn't complete (e.g. net::ERR_INSUFFICIENT_RESOURCES on a low-memory PC). */
let failedRequests = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Network.loadingFailed" && !m.params.canceled) {
    failedRequests.push(m.params.errorText);
    appendFileSync(logFile, `[request failed] ${m.params.errorText}\n`);
  }
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "warning") {
    const text = m.params.args.map((x) => x.value ?? x.description ?? "").join(" ");
    if (text.includes("weren't applied")) { droppedChanges.push(text); appendFileSync(logFile, `[dropped change] ${text}\n`); }
  }
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
    consoleErrors++;
    appendFileSync(logFile, `[console.error] ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}\n`);
  } else if (m.method === "Runtime.exceptionThrown") {
    consoleErrors++;
    appendFileSync(logFile, `[exception] ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}\n`);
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
const waitFor = async (expr, ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if ((await ev(expr)) === true) return true; await sleep(200); }
  return false;
};
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, "base64"));
};
const loadTimes = [];
const go = async (path) => {
  await ev(`window.__uiOldDoc = true`); // so nothing below is checked on the page being left
  failedRequests = [];
  await send("Page.navigate", { url: APP + path });
  await sleep(300);
  const t0 = Date.now();
  let loaded = false;
  // Wait until the new page's account has loaded (no full-screen loading or error screen) and the
  // page itself rendered: its code loaded, so its skeleton ("Loading page") is gone.
  for (let i = 0; i < 300; i++) {
    const ready = await ev(`!window.__uiOldDoc && !document.querySelector('[role=status].fixed img[alt=MyLifeHub]') && !document.querySelector('.page-skeleton') && !document.querySelector('[role=alert]') && !!document.querySelector('main#main, #auth-email')`);
    if (ready === true) { loaded = true; break; }
    await sleep(100);
  }
  // A fresh load shows Home (the app always opens there); other pages are opened inside the app
  if (loaded) loaded = await continueToPage(path, ev);
  loadTimes.push(`${path}: ${Date.now() - t0} ms`);
  if (!loaded) {
    const counts = {};
    for (const t of failedRequests) counts[t] = (counts[t] ?? 0) + 1;
    const blank = await ev("document.body ? document.body.innerText.trim().length === 0 : true");
    console.log(`  (${path} did not load: ${blank === true ? "blank page" : "page shown but not ready"}; failed requests: ${JSON.stringify(counts)})`);
  }
  await sleep(300);
};
const J = JSON.stringify;
const setVal = (sel, v) => ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${J(v)});
  el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const clickBtn = (text, scope = "document") => ev(`(() => { const b = [...${scope}.querySelectorAll('button')].find(b => b.textContent.replace(/\\s+/g,' ').trim().includes(${J(text)}) && !b.disabled); b?.click(); return !!b; })()`);
const clickSel = (sel) => ev(`(() => { const el = document.querySelector(${J(sel)}); el?.click(); return !!el; })()`);
const bodyHas = (text) => `document.body.innerText.includes(${J(text)})`;
// The top-most dialog: an editor (role=dialog) or a question (role=alertdialog, e.g. confirmations).
const dialog = `[...document.querySelectorAll('[role=dialog], [role=alertdialog]')].pop()`;
const dialogHas = (text) => `!!${dialog} && ${dialog}.innerText.includes(${J(text)})`;
const listHas = (text) => ev(`[...document.querySelectorAll('li')].some(li => li.innerText.includes(${J(text)}))`);
const appState = () => ev(`import('/src/data/store.ts').then(m => JSON.parse(JSON.stringify(m.getState())))`);
const checkbox = (title, state = "done") => `[role=checkbox][aria-label=${J(`Mark "${title}" ${state}`)}]`;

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


const pageDate = () => ev(`(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + d.toTimeString().slice(0, 8); })()`);
const stateHas = (expr) => `import('/src/data/store.ts').then((m) => { const s = m.getState(); return ${expr}; }).catch(() => false)`;
async function login(a) {
  await go("/login");
  await waitFor(`!!document.querySelector('#auth-email')`, 20000);
  await setVal("#auth-email", a.email);
  await setVal("#auth-password", a.password);
  await ev(`document.querySelector('button[type=submit]').click(), true`);
  return waitFor(`location.pathname === '/' && ${bodyHas("Today's tasks")}`, 30000);
}
async function logout() {
  await ev(`document.querySelector('.nav-avatar')?.click(), true`);
  await sleep(300);
  await ev(`(() => { const b = [...document.querySelectorAll('[role=menuitem], button')].find((x) => x.textContent.trim() === 'Log out'); b?.click(); return !!b; })()`);
  await waitFor(`!!document.querySelector('[role=alertdialog]')`, 8000);
  await clickBtn("Log Out", `document.querySelector('[role=alertdialog]')`);
  return waitFor(`location.pathname === '/login' && !!document.querySelector('#auth-email')`, 20000);
}
const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));
const monthIs = (name) => waitFor(`document.querySelector('.money-month-label')?.textContent === ${J(name)} && !!document.querySelector('.money-strip')`, 8000);
const monthShown = () => ev(`document.querySelector('.money-month-label')?.textContent ?? ''`);
const cellValue = (label) => ev(`(() => { const c = [...document.querySelectorAll('.money-strip .money-cell')].find((x) => x.querySelector('.money-cell-label')?.textContent === ${J(label)}); return c ? c.querySelector('.money-cell-value').textContent : null; })()`);
const digits = (t) => (t ?? "").replace(/[^0-9]/g, "");
async function openBell() {
  await ev(`document.querySelector("[aria-label^='Notifications']")?.click(), true`);
  await sleep(500);
}
const summaryRows = `[...document.querySelectorAll('li')].filter((li) => li.innerText.includes('money summary'))`;

let clockScript;
try {
  clockScript = (await send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK(FAKE_START - Date.now()) })).result?.identifier;

  // ------------------------------------------------------------ 31 December, before midnight
  console.log("\n[M1] 31 December 2026, a few minutes before midnight (budget doesn't repeat)");
  await go("/login");
  ok("the page's clock says 31 December 2026, a few minutes before midnight", /^2026-12-31 23:5/.test((await pageDate()) ?? ""), await pageDate());
  ok("Mara signs in", await login(ACC.A));
  ok("on opening, December keeps its own ₱25,000 and no January entry exists yet",
    await waitFor(stateHas(`s.settings.monthlyBudgets['${DEC}'] === 25000 && s.settings.monthlyBudgets['${NOV}'] === 22000 && !('${JAN}' in s.settings.monthlyBudgets)`), 8000));
  await go("/money?item=budget");
  ok("Budget shows December 2026", await monthIs("December 2026"), await monthShown());
  ok(`…spent ${peso(decSpent)} (3 expenses and the electricity bill), budget ₱25,000`, digits(await cellValue("Spent")) === String(decSpent) && digits(await cellValue("Budget")) === "25000", `${await cellValue("Spent")} / ${await cellValue("Budget")}`);
  const before = await appState();
  await openBell();
  ok("the bell has November's summary (still the previous month), not December's", (await ev(`${summaryRows}.length === 1 && ${summaryRows}[0].innerText.includes('Your November 2026 money summary')`)) === true, await ev(`${summaryRows}.map((li) => li.innerText.slice(0, 60)).join(' | ')`));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
  await shot("m1-dec31-budget");

  // ------------------------------------------------------------ midnight passes with the app open
  console.log("\n[M2] Midnight passes while the app is open");
  ok("the page's clock reaches 1 January 2027", await waitFor(`new Date().getFullYear() === 2027`, 200000), await pageDate());
  ok("within a minute, January gets its own budget entry: none set (0), because the budget doesn't repeat",
    await waitFor(stateHas(`s.settings.monthlyBudgets['${JAN}'] === 0 && s.settings.monthlyBudget === 0`), 90000), JSON.stringify((await appState())?.settings?.monthlyBudgets));
  const after = await appState();
  ok("…December (₱25,000) and November (₱22,000) keep their budgets", after.settings.monthlyBudgets[DEC] === 25000 && after.settings.monthlyBudgets[NOV] === 22000);
  ok("…every expense and bill payment is still there, unchanged", J(after.expenses) === J(before.expenses) && J(after.bills.map((b) => b.history)) === J(before.bills.map((b) => b.history)));
  ok("…savings jars aren't reset: same entries, same balances", J(byId(after.savings).map((g) => g.history)) === J(byId(before.savings).map((g) => g.history)) && J(balances(after)) === J(seedBalances), J(balances(after)));
  await openBell();
  ok("the bell now has 'Your December 2026 money summary'", await waitFor(`${summaryRows}.length === 1 && ${summaryRows}[0].innerText.includes('Your December 2026 money summary')`, 8000));
  const body = (await ev(`${summaryRows}[0]?.innerText.replace(/\\s+/g, ' ') ?? ''`)) ?? "";
  ok(`…in plain words: spent ${peso(decSpent)}, within the ₱25,000 budget with ${peso(25000 - decSpent)} left`, body.includes(`You spent ${peso(decSpent)} in December.`) && body.includes(`That's within your ₱25,000 budget, with ${peso(25000 - decSpent)} left over.`), body);
  ok("…top categories, largest first (Food ₱3,500, Shopping ₱2,200, Bills ₱1,800)", body.includes("Most went to Food (₱3,500), Shopping (₱2,200) and Bills (₱1,800)."), body);
  ok(`…and savings: ${peso(decIn)} put in, ${peso(decOut)} taken out (not the jars' balances)`, body.includes(`You put ${peso(decIn)} into your savings jars and took out ${peso(decOut)}.`), body);
  await shot("m2-jan1-bell");
  await ev(`${summaryRows}[0].querySelector('button').click(), true`);
  ok("tapping it opens December in Money › Budget", await waitFor(`location.pathname === '/money' && location.search === '?item=budget' && document.querySelector('.money-month-label')?.textContent === 'December 2026'`, 6000), await monthShown());
  ok("…December's figures are unchanged", digits(await cellValue("Spent")) === String(decSpent) && digits(await cellValue("Budget")) === "25000" && (await ev(bodyHas("Month ended"))) === true);
  ok("…with December's savings line (₱7,500 put in · ₱1,000 taken out)", ((await ev(`document.querySelector('.money-jar-line')?.innerText.replace(/\\s+/g, ' ') ?? ''`)) ?? "").includes("₱7,500 put in · ₱1,000 taken out"), await ev(`document.querySelector('.money-jar-line')?.innerText`));

  // ------------------------------------------------------------ opening the app on 1 January
  console.log("\n[M3] Opening the app on 1 January (reload)");
  await go("/money?item=budget");
  ok("Budget opens on January 2027", await monthIs("January 2027"), await monthShown());
  const recovery = await ev(`import('/src/data/store.ts').then((m) => m.getLastRecovery())`);
  console.log("  (sign-in recovery report: " + J(recovery) + ")");
  ok("…spending starts at ₱0 and there's no budget yet", digits(await cellValue("Spent")) === "0" && (await cellValue("Budget")) === "Not set");
  ok("…it says so, and offers December's budget", (await ev(`${bodyHas("No budget for January 2027 yet")} && [...document.querySelectorAll('button')].some((b) => b.textContent.includes("Use December 2026's budget (₱25,000)"))`)) === true);
  await shot("m3-jan-budget");
  await clickSel(`button[aria-label='Previous month']`);
  ok("Previous month shows December's history: ₱25,000 budget, " + peso(decSpent) + " spent", await waitFor(`document.querySelector('.money-month-label')?.textContent === 'December 2026'`, 3000) && digits(await cellValue("Spent")) === String(decSpent) && digits(await cellValue("Budget")) === "25000");
  await clickSel(`button[aria-label='Previous month']`);
  ok("…and November's: ₱22,000 budget, ₱2,900 spent", await waitFor(`document.querySelector('.money-month-label')?.textContent === 'November 2026'`, 3000) && digits(await cellValue("Spent")) === "2900" && digits(await cellValue("Budget")) === "22000");
  await go("/money?item=budget");
  const keysBefore = Object.keys((await appState()).settings.monthlyBudgets).sort();
  ok("opening the summary in [M2] was remembered as read (so it won't pop up as new)", await waitFor(stateHas(`s.notifRead['month-report:${DEC}'] === true && !s.notifToasted['month-report:${DEC}']`), 6000), J({ read: (await appState()).notifRead?.[`month-report:${DEC}`], toasted: (await appState()).notifToasted?.[`month-report:${DEC}`] }));
  await go("/");
  await go("/money?item=budget");
  const st3 = await appState();
  ok("reloading again adds nothing: the same budget months, January still 0", J(Object.keys(st3.settings.monthlyBudgets).sort()) === J(keysBefore) && st3.settings.monthlyBudgets[JAN] === 0, J(keysBefore));
  await openBell();
  ok("…and still exactly one December summary in the bell", (await ev(`${summaryRows}.length`)) === 1);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);

  // ------------------------------------------------------------ January activity
  console.log("\n[M4] January: an expense, then reusing December's budget");
  await go("/money?item=budget");
  await monthIs("January 2027");
  await ev(`[...document.querySelectorAll('button')].filter((b) => b.textContent.replace(/\\s+/g, ' ').trim() === 'Log expense')[0]?.click(), true`);
  ok("Log expense opens the expense form", await waitFor(dialogHas("Log an expense"), 5000));
  await setVal("#x-title", "New Year lunch");
  await setVal("#x-amt", "450");
  await sleep(150);
  ok("the expense form is dated 1 January 2027", (await ev(`document.querySelector('#x-date')?.value`)) === "2027-01-01", await ev(`document.querySelector('#x-date')?.value`));
  await clickBtn("Log expense", dialog);
  ok("a January expense is saved (no budget yet, so no limit)", (await waitFor(`!document.querySelector('[role=dialog]')`, 5000)) && (await appState()).expenses.some((e) => e.title === "New Year lunch" && e.date === "2027-01-01"));
  ok("January's spending is now ₱450", await waitFor(`(document.querySelector('.money-strip')?.innerText ?? '').includes('₱450')`, 4000) && digits(await cellValue("Spent")) === "450", await cellValue("Spent"));
  await ev(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes("Use December 2026's budget")).click(), true`);
  ok("'Use December 2026's budget' sets January to ₱25,000 (December keeps its own)", await waitFor(stateHas(`s.settings.monthlyBudgets['${JAN}'] === 25000 && s.settings.monthlyBudgets['${DEC}'] === 25000`), 5000));
  ok("…and January shows ₱24,550 left to spend", digits(await cellValue("Left to spend")) === "24550", await cellValue("Left to spend"));
  await openBell();
  const body2 = (await ev(`${summaryRows}[0]?.innerText.replace(/\\s+/g, ' ') ?? ''`)) ?? "";
  ok("the December summary didn't change (January's spending isn't in it)", body2.includes(`You spent ${peso(decSpent)} in December.`), body2);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);

  // ------------------------------------------------------------ cloud, and signing out and in
  console.log("\n[M5] Saved to the cloud; the same after signing out and in");
  await sleep(3000);
  const cloudA = await cloudOf(ACC.A);
  ok("cloud: January ₱25,000, December ₱25,000, November ₱22,000 (one entry each)", cloudA.settings.monthlyBudgets[JAN] === 25000 && cloudA.settings.monthlyBudgets[DEC] === 25000 && cloudA.settings.monthlyBudgets[NOV] === 22000, J(cloudA.settings.monthlyBudgets));
  ok("cloud: all December and November expenses kept, plus January's", ["x-dec-1", "x-dec-2", "x-dec-3", "x-nov-1"].every((id) => cloudA.expenses.some((e) => e.id === id)) && cloudA.expenses.some((e) => e.title === "New Year lunch"));
  ok("cloud: jars unchanged", J(balances(cloudA)) === J(seedBalances), J(balances(cloudA)));
  ok("cloud: the summary is remembered as read", cloudA.notifRead?.[`month-report:${DEC}`] === true, J(cloudA.notifRead));
  ok("Mara signs out", await logout());
  ok("…and back in", await login(ACC.A));
  const st5 = await appState();
  ok("after signing in again: same budgets, nothing duplicated", J(st5.settings.monthlyBudgets) === J(cloudA.settings.monthlyBudgets) && st5.expenses.length === cloudA.expenses.length);
  await openBell();
  ok("…one December summary", (await ev(`${summaryRows}.length`)) === 1);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
  ok("Mara signs out", await logout());

  // ------------------------------------------------------------ repeating budget
  console.log("\n[M6] An account whose budget repeats, opened on 1 January");
  ok("Bea signs in (repeat on)", await login(ACC.B));
  ok("on opening, January starts with December's ₱25,000", await waitFor(stateHas(`s.settings.monthlyBudgets['${JAN}'] === 25000 && s.settings.monthlyBudget === 25000 && s.settings.monthlyBudgets['${DEC}'] === 25000`), 10000), J((await appState())?.settings?.monthlyBudgets));
  await go("/money?item=budget");
  ok("Budget shows January 2027: ₱25,000 budget, ₱0 spent", (await monthIs("January 2027")) && digits(await cellValue("Budget")) === "25000" && digits(await cellValue("Spent")) === "0");
  await shot("m6-repeat-jan");
  await openBell();
  ok("Bea gets her December summary too", await waitFor(`${summaryRows}.length === 1`, 6000));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
  await sleep(2500);
  const cloudB = await cloudOf(ACC.B);
  ok("cloud: Bea's January ₱25,000, December ₱25,000", cloudB.settings.monthlyBudgets[JAN] === 25000 && cloudB.settings.monthlyBudgets[DEC] === 25000);

  // ------------------------------------------------------------ the monthly summary turned off
  console.log("\n[M7] With the monthly summary turned off");
  await go("/settings?section=notifications");
  ok("Settings › Notifications shows 'Monthly money summary', on", await waitFor(`document.querySelector('[role=switch][aria-label="Monthly money summary"]')?.getAttribute('aria-checked') === 'true'`, 8000));
  await ev(`document.querySelector('[role=switch][aria-label="Monthly money summary"]').click(), true`);
  ok("turned off in Settings", await waitFor(stateHas(`s.settings.monthlyReport === false`), 4000));
  await go("/");
  await openBell();
  ok("…the December summary isn't in the bell", (await ev(`${summaryRows}.length`)) === 0);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);

  const syncErr = await ev(`import('/src/data/store.ts').then(m => m.getStorageError())`);
  ok("no sync error reported by the app", !syncErr, String(syncErr));
  ok("no console errors or exceptions", consoleErrors === 0, `${consoleErrors} (see console.log)`);
  ok("no change from this device was dropped as a conflict on any reload or sign-in", droppedChanges.length === 0, droppedChanges.join(" | "));
} catch (e) {
  fail++;
  failures.push("test crashed");
  console.log("CRASH", e);
} finally {
  console.log("load times:", loadTimes.join(" | "));
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
  try { await send("Browser.close"); } catch {}
  await sleep(500);
  try { chrome.kill(); } catch {}
  await server.close();
  await terminate(db);
  process.exit(fail ? 1 : 0);
}
