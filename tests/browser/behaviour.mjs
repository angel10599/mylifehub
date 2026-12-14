// Browser test of the behavior spec against the Firebase emulators (no live project involved).
// Seeds a test account with the app's own sync code, serves the app with Vite (Firebase pointed at
// the emulators), and drives headless Chrome. Run: npm run test:browser (inside
// `firebase emulators:exec`). Screenshots and the console log go to tests/.output/behaviour/.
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
const OUT = join(OUTPUT_DIR, "behaviour");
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

// ---------------------------------------------------------------- seed the account
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const mock = await src("data/mock.ts");
const onboarding = await src("data/onboarding.ts");
const date = await src("lib/date.ts");

const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, "seed");
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = getFirestore(app);
connectFirestoreEmulator(db, "127.0.0.1", 8085);
await warmUp(db);
emu.setDb(db);
const EMAIL = "ui-tester@example.com", PASSWORD = "ui-password-1";
const user = (await createUserWithEmailAndPassword(auth, EMAIL, PASSWORD)).user;

const DAY = 86_400_000;
const today = date.todayISO();
const nowIso = () => new Date().toISOString();
const seed = mock.seedState();
const mk = (over) => ({ priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: nowIso(), ...over });
seed.tasks = [
  mk({ id: "ui-oneoff", title: "UI one-off", dueDate: today }),
  mk({ id: "ui-daily", title: "UI daily", dueDate: today, recurring: "daily" }),
  mk({ id: "ui-old", title: "UI old done", completed: true, completedAt: new Date(Date.now() - 31 * DAY).toISOString(), dueDate: date.addDays(today, -32) }),
  mk({ id: "ui-10d", title: "UI done ten days ago", completed: true, completedAt: new Date(Date.now() - 10 * DAY).toISOString(), dueDate: date.addDays(today, -10) }),
  mk({ id: "ui-later", title: "UI later", dueDate: date.addDays(today, 3) }),
];
seed.wishlist = [{ id: "ui-lamp", name: "UI Lamp", price: 1150, category: "home", priority: "medium", plannedDate: today, purchased: false, createdAt: nowIso() }, ...seed.wishlist];
seed.settings = { ...seed.settings, name: "Tester", monthlyBudget: 25000 };
delete seed.settings.monthlyBudgets;
await sync.syncUserProfile(user);
const done = { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() };
await sync.saveUserOnboarding(user, done);
await sync.writeFullWorkspace(user.uid, seed, false);
console.log("seeded", seed.tasks.length, "tasks,", seed.wishlist.length, "wishlist items,", seed.expenses.length, "expenses");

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
const PORT = 5193;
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
const DBG = 9343;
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
/** Requests the browser couldn't complete (e.g. net::ERR_INSUFFICIENT_RESOURCES on a low-memory PC). */
let failedRequests = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Network.loadingFailed" && !m.params.canceled) {
    failedRequests.push(m.params.errorText);
    appendFileSync(logFile, `[request failed] ${m.params.errorText}\n`);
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

try {
  // ------------------------------------------------------------ sign in
  console.log("\n[UI-1] Sign in and load");
  await go("/login");
  await waitFor(`!!document.querySelector('#auth-email')`);
  await setVal("#auth-email", EMAIL);
  await setVal("#auth-password", PASSWORD);
  await ev(`document.querySelector('button[type=submit]').click(), true`);
  ok("signed in to the emulator account and reached Home", await waitFor(`location.pathname === '/' && ${bodyHas("Today's tasks")}`, 25000));
  await sleep(1500);
  let st = await appState();
  ok("on load, the task completed 31 days ago was removed", st && !st.tasks?.some((t) => t.id === "ui-old"), `${st?.tasks?.length} tasks`);
  ok("on load, this month's budget was recorded (₱25,000)", st?.settings?.monthlyBudgets?.[today.slice(0, 7)] === 25000);

  // ------------------------------------------------------------ Tasks
  console.log("\n[UI-2] Tasks: completing removes from Active, shows in Completed");
  await go("/tasks?tab=today");
  await waitFor(`!!document.querySelector(${J(checkbox("UI one-off"))})`);
  ok("Today lists the open task", await listHas("UI one-off"));
  await clickSel(checkbox("UI one-off"));
  ok("toast confirms and offers Undo", await waitFor(`${bodyHas("Task completed")} && [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Undo')`));
  await sleep(400);
  ok("the completed task left Today immediately", !(await listHas("UI one-off")));
  await shot("01-tasks-today-after-complete");
  await clickBtn("Undo");
  ok("Undo brings it back to Today", await waitFor(`[...document.querySelectorAll('li')].some(li => li.innerText.includes('UI one-off'))`));
  await clickSel(checkbox("UI one-off"));
  await sleep(500);
  await go("/tasks?tab=all");
  await sleep(500);
  // The list is shown (an open task is in it), so the completed ones are really absent from it.
  const allListsOpen = await listHas("UI later");
  ok("All statuses doesn't list completed tasks", allListsOpen && !(await listHas("UI one-off")) && !(await listHas("UI done ten days ago")));
  ok("All statuses still lists open tasks", allListsOpen);
  await go("/tasks?tab=completed");
  await sleep(500);
  ok("Completed lists the task just finished, 'clears in 30 days'", await ev(`[...document.querySelectorAll('li')].some(li => li.innerText.includes('UI one-off') && li.innerText.includes('clears in 30 days'))`));
  ok("Completed lists the one finished 10 days ago, 'clears in 20 days'", await ev(`[...document.querySelectorAll('li')].some(li => li.innerText.includes('UI done ten days ago') && li.innerText.includes('clears in 20 days'))`));
  ok("Completed explains the 30-day retention", await ev(bodyHas("stay here for 30 days after you finish them")));
  ok("the task completed 31 days ago is gone", !(await listHas("UI old done")));
  await shot("02-tasks-completed");
  await clickSel(checkbox("UI done ten days ago", "not done"));
  await sleep(500);
  await go("/tasks?tab=today");
  await sleep(500);
  ok("reopening from Completed returns the task to Active (Today, since it's overdue)", await listHas("UI done ten days ago"));

  console.log("\n[UI-3] Tasks: recurring task gets its next occurrence");
  await clickSel(checkbox("UI daily"));
  ok("toast names the next date", await waitFor(bodyHas("next one scheduled")));
  await sleep(400);
  ok("the daily task left Today", !(await ev(`[...document.querySelectorAll('li')].some(li => li.innerText.includes('UI daily'))`)));
  st = await appState();
  const copies = st.tasks.filter((t) => t.title === "UI daily" && !t.completed);
  ok("exactly one open next occurrence, due tomorrow", copies.length === 1 && copies[0].dueDate === date.addDays(today, 1), copies.map((c) => c.dueDate).join(","));
  await go("/tasks?type=tasks&tab=upcoming");
  ok("Upcoming shows the next occurrence", await waitFor(`[...document.querySelectorAll('li')].some(li => li.innerText.includes('UI daily'))`, 10000));
  await shot("02b-tasks-upcoming");

  // ------------------------------------------------------------ Dashboard
  console.log("\n[UI-4] Dashboard: Today's tasks");
  await go("/");
  await waitFor(bodyHas("Today's tasks"));
  await sleep(600);
  const panel = `[...document.querySelectorAll('section.home-panel')].find(el => el.querySelector('h2')?.textContent.trim().startsWith("Today's tasks"))`;
  const panelText = await ev(`(${panel})?.innerText ?? ''`);
  ok("completed tasks aren't listed", !panelText.includes("UI one-off") && !panelText.includes("UI daily"), panelText.split("\n").slice(0, 6).join(" | "));
  st = await appState();
  const expectDone = 2; // UI one-off and UI daily completed today
  const openDue = st.tasks.filter((t) => !t.completed && t.dueDate && t.dueDate <= today).length;
  ok("progress counts today's completions", panelText.includes(`${expectDone}/${expectDone + openDue}`), `expected ${expectDone}/${expectDone + openDue}`);
  await shot("03-dashboard");

  // ------------------------------------------------------------ Wishlist purchase
  console.log("\n[UI-5] Wishlist: purchase asks about an expense");
  await go("/plans?tab=wishlist");
  await waitFor(bodyHas("UI Lamp"));
  await ev(`(() => { const card = [...document.querySelectorAll('article')].find(a => a.innerText.includes('UI Lamp')); const b = [...card.querySelectorAll('button')].find(b => b.textContent.includes('Bought it')); b?.click(); return !!b; })()`);
  ok("dialog asks 'Create an expense?' with the price and category", await waitFor(`${dialogHas("Create an expense?")} && ${dialog}.innerText.includes('1,150') && ${dialog}.innerText.includes('Home')`));
  await shot("04-purchase-dialog");
  await clickBtn("Create expense", dialog);
  ok("toast confirms the expense", await waitFor(bodyHas("expense logged")));
  await sleep(500);
  st = await appState();
  const lamp = st.wishlist.find((w) => w.id === "ui-lamp");
  const lampX = st.expenses.find((x) => x.id === lamp?.expenseId);
  ok("item bought today and linked to a ₱1,150 Home expense dated today", lamp?.purchased && lamp.purchasedOn === today && lampX?.amount === 1150 && lampX.category === "home" && lampX.date === today);
  await sleep(500);
  await ev(`(() => { const card = [...document.querySelectorAll('article')].find(a => a.innerText.includes('UI Lamp')); const b = [...card.querySelectorAll('button')].find(b => b.textContent.includes('Back to wishlist')); b?.click(); return !!b; })()`);
  ok("returning it asks whether to also remove the expense", await waitFor(dialogHas("Also remove the")));
  await shot("05-unmark-dialog");
  await clickBtn("Keep expense", dialog);
  await sleep(600);
  st = await appState();
  ok("'Keep expense' keeps it; item back on the wishlist, unlinked", !st.wishlist.find((w) => w.id === "ui-lamp").purchased && st.expenses.some((x) => x.id === lampX.id) && !st.wishlist.find((w) => w.id === "ui-lamp").expenseId);

  console.log("\n[UI-6] Same prompt from the Tasks page");
  await go("/tasks?tab=today");
  await waitFor(`!!document.querySelector(${J(checkbox("Buy uI Lamp"))}) || !!document.querySelector(${J(checkbox("Buy uI lamp"))})`, 4000);
  const buyLabel = await ev(`[...document.querySelectorAll('[role=checkbox]')].map(c => c.getAttribute('aria-label')).find(l => /UI Lamp/i.test(l) && l.endsWith(' done') && !l.endsWith('not done'))`);
  await clickSel(`[role=checkbox][aria-label=${J(buyLabel)}]`);
  ok("ticking the planned purchase on Tasks asks 'Create an expense?'", await waitFor(dialogHas("Create an expense?")), buyLabel);
  await clickBtn("No, just mark bought", dialog);
  await sleep(500);
  st = await appState();
  ok("'No' marks it bought (with today's date) without an expense", st.wishlist.find((w) => w.id === "ui-lamp").purchased && st.wishlist.find((w) => w.id === "ui-lamp").purchasedOn === today && !st.wishlist.find((w) => w.id === "ui-lamp").expenseId);

  // ------------------------------------------------------------ Budgets
  console.log("\n[UI-7] Budgets per month");
  const monthName = (iso) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  await go("/money?tab=spending");
  ok("Spending & Budget shows this month's budget", await waitFor(bodyHas(`Budget for ${monthName(today)}`)));
  ok("budget field holds ₱25,000", (await ev(`document.querySelector('#budget')?.value`))?.replace(/[^0-9.]/g, "").startsWith("25000"), await ev(`document.querySelector('#budget')?.value`));
  await clickSel(`button[aria-label='Previous month']`);
  const prevName = monthName(date.addMonths(date.startOfMonth(today), -1));
  ok("previous month shows its own budget label", await waitFor(bodyHas(`Budget for ${prevName}`)));
  await setVal("#budget", "20000");
  await clickBtn("Save");
  ok("saving a past month confirms it", await waitFor(bodyHas(`Budget for ${prevName} saved`)));
  await sleep(300);
  await clickSel(`button[aria-label='Next month']`);
  await sleep(400);
  ok("this month still shows ₱25,000", (await ev(`document.querySelector('#budget')?.value`))?.replace(/[^0-9.]/g, "").startsWith("25000"));
  await shot("06-spending-budget");
  await go("/settings?tab=general");
  ok("Settings labels the field as this month's budget", await waitFor(bodyHas(`Budget for ${monthName(today)}`)));

  // ------------------------------------------------------------ Money navigation
  console.log("\n[UI-7b] Money: three tabs (All activity, Spending & budget, Savings jars); no Bills; jars moved from Plans");
  const before7b = await appState();
  const jar0 = before7b.savings[0];
  await go("/money?item=budget");
  await waitFor(`document.querySelectorAll('.money-page [role=tab]').length > 0`);
  const tabNames = await ev(`[...document.querySelectorAll('.money-page [role=tab]')].map((t) => t.querySelector('span')?.textContent)`);
  ok("exactly three tabs, in this order: All activity, Spending & budget, Savings jars", JSON.stringify(tabNames) === JSON.stringify(["All activity", "Spending & budget", "Savings jars"]), JSON.stringify(tabNames));
  ok("the tabs sit below the page header, and there's no side list any more", (await ev(`!!document.querySelector('.money-head + [role=tablist]') && !document.querySelector('.money-list')`)) === true);
  ok("Spending & budget is the selected tab", (await ev(`document.querySelector('#tab-budget')?.getAttribute('aria-selected')`)) === "true");
  ok("no Bills on Money: no Bills tab, no New bill, All bills or Add bill", (await ev(`!/\\b(New bill|All bills|Add bill)\\b/.test(document.querySelector('.money-page').innerText) && ![...document.querySelectorAll('.money-page [role=tab]')].some((t) => /bill/i.test(t.textContent))`)) === true);
  const logButtons = `[...document.querySelectorAll('button')].filter((b) => b.textContent.replace(/\\s+/g, ' ').trim() === 'Log expense')`;
  ok("one Log expense button, in the page header", (await ev(`${logButtons}.length`)) === 1 && (await ev(`!!${logButtons}[0].closest('.money-head')`)));
  await clickSel("#tab-activity");
  ok("All activity tab opens the activity list", await waitFor(`location.search === '?item=activity' && document.querySelector('#tab-activity')?.getAttribute('aria-selected') === 'true' && document.querySelector('.money-detail')?.getAttribute('aria-label') === 'All activity'`));
  ok("…with its transactions and filters", await waitFor(`!!document.querySelector('.money-detail input[type=search]') && ${bodyHas("History")}`));
  await clickSel("#tab-jars");
  ok("Savings jars tab shows the jars", await waitFor(`location.search === '?item=jars' && document.querySelector('#tab-jars')?.getAttribute('aria-selected') === 'true' && ${bodyHas(jar0.name)} && ${bodyHas("Saved in total")}`));
  ok("…with New jar and Add savings", (await ev(`[...document.querySelectorAll('.money-page button')].some((b) => b.textContent.includes('New jar')) && [...document.querySelectorAll('.money-page button')].some((b) => b.textContent.includes('Add savings'))`)) === true);
  await shot("06b-money-jars");
  await clickSel("#tab-budget");
  ok("Spending & budget tab opens it again, with the month", await waitFor(`location.search === '?item=budget' && ${bodyHas(`Budget for ${monthName(today)}`)} && !!document.querySelector('.money-month')`));
  await shot("06c-money-budget");
  const expensesBefore = (await appState()).expenses.length;
  await ev(`${logButtons}[0].click()`);
  ok("the header's Log expense opens the expense form", await waitFor(dialogHas("Log an expense")));
  await clickSel(`[role=dialog] button[aria-label='Close']`);
  ok("the form closes", await waitFor(`!document.querySelector('[role=dialog]')`, 4000));
  await sleep(300);
  ok("closing it saved nothing", (await appState()).expenses.length === expensesBefore);

  console.log("\n[UI-7c] Older links still open the right place");
  // In the app, as a tapped link or a saved notification would: these addresses redirect
  const inApp = (p) => ev(`(history.pushState(null, "", ${J(p)}), dispatchEvent(new PopStateEvent("popstate")), true)`);
  await inApp("/money?tab=bills");
  ok("/money?tab=bills opens Tasks' All list, where bills are", await waitFor(`location.pathname === '/tasks' && location.search.includes('tab=all') && ${bodyHas("Pay ")}`));
  await inApp(`/money?item=jar-${jar0.id}`);
  ok("a single jar's old link opens Savings jars with that jar highlighted", await waitFor(`location.search === ${J(`?item=jars&focus=${jar0.id}`)} && !!document.querySelector(${J(`#goal-${jar0.id}.halo`)})`));
  await inApp("/plans?type=savings");
  ok("/plans?type=savings opens Money › Savings jars", await waitFor(`location.pathname === '/money' && location.search === '?item=jars'`));
  await inApp("/money?tab=history");
  ok("/money?tab=history opens All activity", await waitFor(`location.search === '?item=activity'`));

  console.log("\n[UI-7d] Plans has no Savings jars; nothing was deleted");
  await go("/plans");
  await waitFor(bodyHas("Goals"));
  ok("Plans shows no Savings jars section and no New jar button", (await ev(`!${bodyHas("Savings jars")} && ![...document.querySelectorAll('button')].some((b) => b.textContent.includes('New jar'))`)) === true);
  ok("…and still has Goals and Wishlist", (await ev(`${bodyHas("Goals")} && ${bodyHas("Wishlist")}`)) === true);
  const after7b = await appState();
  ok("every savings jar is kept (names, balances, history)", JSON.stringify(after7b.savings) === JSON.stringify(before7b.savings), `${after7b.savings.length} jars`);
  ok("every bill is kept (schedules and payments)", JSON.stringify(after7b.bills) === JSON.stringify(before7b.bills), `${after7b.bills.length} bills`);

  console.log("\n[UI-7e] Phone-sized screen");
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 760, deviceScaleFactor: 2, mobile: true });
  await go("/money?item=jars");
  await waitFor(`document.querySelectorAll('.money-page [role=tab]').length === 3`);
  ok("on a phone the three tabs are there and the page doesn't scroll sideways", (await ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true, await ev(`document.documentElement.scrollWidth + ' / ' + window.innerWidth`));
  await clickSel("#tab-activity");
  ok("…and switching tabs works", await waitFor(`location.search === '?item=activity' && document.querySelector('.money-detail')?.getAttribute('aria-label') === 'All activity'`));
  await shot("06d-money-phone");
  await send("Emulation.clearDeviceMetricsOverride");

  // ------------------------------------------------------------ storage card
  console.log("\n[UI-9] Settings: per-account cloud image storage and backup");
  await go("/settings?section=data");
  ok("storage card says each account has its own 5 MiB allowance", await waitFor(bodyHas("Each account has its own 5 MiB cloud image storage allowance.")));
  ok("usage is shown in MiB", await waitFor(`(${bodyHas("0 MiB of your 5 MiB used")}) || (${bodyHas(" MiB / 5 MiB")})`));
  ok("the old shared-allowance wording is gone", !(await ev(`${bodyHas("shares a 5 MB")} || ${bodyHas("5 MB")}`)));
  await clickBtn("Download backup");
  ok("Download backup loads the image list from the cloud, then confirms", await waitFor(bodyHas("Backup downloaded")));
  await shot("07-settings-storage");

  // ------------------------------------------------------------ cloud copy
  console.log("\n[UI-8] Everything reached the cloud");
  await sleep(2500);
  const cloud = (await sync.fetchUserWorkspace(user.uid)).rawState;
  const prevKey = date.addMonths(date.startOfMonth(today), -1).slice(0, 7);
  ok("cloud: expired task deleted, completed tasks have completion times", !cloud.tasks.some((t) => t.id === "ui-old") && cloud.tasks.find((t) => t.id === "ui-oneoff")?.completed === true);
  ok("cloud: one open next occurrence of the daily task", cloud.tasks.filter((t) => t.title === "UI daily" && !t.completed).length === 1);
  ok("cloud: budgets this month ₱25,000, last month ₱20,000", cloud.settings.monthlyBudgets?.[today.slice(0, 7)] === 25000 && cloud.settings.monthlyBudgets?.[prevKey] === 20000);
  ok("cloud: kept expense still there, lamp bought without a link", cloud.expenses.some((x) => x.id === lampX.id) && cloud.wishlist.find((w) => w.id === "ui-lamp").purchased && !cloud.wishlist.find((w) => w.id === "ui-lamp").expenseId);
  const syncErr = await ev(`import('/src/data/store.ts').then(m => m.getStorageError())`);
  ok("no sync error reported by the app", !syncErr, String(syncErr));
  ok("no console errors or exceptions", consoleErrors === 0, `${consoleErrors} (see console.log)`);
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
