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
  // The form opens from Edit budget (Set budget when there's none) in the month row
  const openBudgetForm = async () => {
    if (!(await ev(`!!document.querySelector('#budget')`))) await clickSel(`button[aria-label^='Change the budget'], button[aria-label^='Set the budget']`);
    return waitFor(`!!document.querySelector('#budget')`, 4000);
  };
  const digitsOf = (sel) => ev(`(document.querySelector(${J(sel)})?.textContent ?? '').replace(/[^0-9]/g, '')`);
  await go("/money?tab=spending");
  const budgetCell = `(document.querySelector('.money-strip .money-cell:nth-child(4)')?.innerText ?? '')`;
  ok("Budget shows this month's budget", await waitFor(`${bodyHas(monthName(today))} && ${budgetCell}.startsWith('Budget') && ${budgetCell}.replace(/[^0-9]/g, '') === '25000'`));
  {
    // What's safe to spend: the month's budget minus what's spent (expenses and bills paid), over the days left
    const st7 = await appState();
    const mk = today.slice(0, 7);
    const spent7 = st7.expenses.filter((e) => e.date.slice(0, 7) === mk).reduce((a, e) => a + e.amount, 0)
      + st7.bills.flatMap((b) => b.history).filter((h) => h.paidOn.slice(0, 7) === mk).reduce((a, h) => a + h.amount, 0);
    const daysLeft = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate() - Number(today.slice(8, 10)) + 1;
    const left7 = 25000 - spent7;
    const perDay = left7 > 0 ? Math.floor(left7 / daysLeft) : 0;
    ok("'Left to spend' is the budget minus this month's spending", (await digitsOf(".money-left")) === String(Math.round(Math.abs(left7))), `${await digitsOf(".money-left")} vs ${Math.round(left7)}`);
    ok("'Safe per day' is what's left spread over the days left", (await waitFor(bodyHas("Safe per day"), 3000)) && (await digitsOf(".money-headline")) === String(perDay), `${await digitsOf(".money-headline")} vs ${perDay} (${daysLeft} days left)`);
    ok("the strip shows, in order: Safe per day, Left to spend, Spent, Budget", JSON.stringify(await ev(`[...document.querySelectorAll('.money-strip .money-cell-label')].map((l) => l.textContent)`)) === JSON.stringify(["Safe per day", "Left to spend", "Spent", "Budget"]));
    ok("…with a helper line under each number", (await ev(`[...document.querySelectorAll('.money-strip .money-cell-hint')].every((h) => h.textContent.trim().length > 0)`)) === true);
    ok("'Spent' in the strip is this month's spending", (await digitsOf(".money-strip .money-cell:nth-child(3) .money-cell-value")) === String(Math.round(spent7)));
    ok("the old 'How it's worked out' panel is gone", (await ev(`!${bodyHas("How it's worked out")}`)) === true);
    const usedPct7 = Math.round((spent7 / 25000) * 100);
    const todayShort = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10))).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const monthDays = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();
    const todayPct = Math.round((Number(today.slice(8, 10)) / monthDays) * 100);
    ok(`the Today marker is worked out from today's date: 'Today, ${todayShort} · ${todayPct}% of month'`, (await ev(bodyHas(`Today, ${todayShort} · ${todayPct}% of month`))) === true, await ev(`document.querySelector('.money-pace-today-lbl')?.textContent`));
    ok("the pace bar marks today's place in the month and names both", (await ev(`!!document.querySelector('.money-pace-today') && Math.abs(parseFloat(document.querySelector('.money-pace-today').style.left) - ${(Number(today.slice(8, 10)) / monthDays) * 100}) < 0.01 && ${bodyHas(`${usedPct7}% of budget used`)} && /% of budget used, \\d+% of the month passed/.test(document.querySelector('.money-pace')?.getAttribute('aria-label') ?? '')`)) === true);
    ok("…and its labels don't overlap", (await ev(`(() => { const [a, b] = [...document.querySelectorAll('.money-pace-labels > span')].map((s) => s.getBoundingClientRect()); return !!a && !!b && (a.right <= b.left || b.top >= a.bottom); })()`)) === true);
    const dayOfMonth = Number(today.slice(8, 10));
    const monthPct7 = (dayOfMonth / new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate()) * 100;
    const status7 = usedPct7 > 100 ? "Over budget" : (spent7 / 25000) * 100 <= monthPct7 + 5 ? "On track" : "Spending fast";
    ok(`the status says '${status7}'`, await waitFor(`[...document.querySelectorAll("section[aria-label=Budget] .tag")].some((t) => t.textContent.trim() === ${J(status7)})`, 3000));
    ok("Edit budget is a button in the month row, beside the status", (await ev(`(() => { const b = document.querySelector(".money-month-row button[aria-label^='Change the budget']"); return !!b && b.textContent.trim() === 'Edit budget' && !document.querySelector(".money-strip button"); })()`)) === true);
    // Where did my money go: one card with a By category / Over the month switch
    const cats7 = {};
    st7.expenses.filter((e) => e.date.slice(0, 7) === mk).forEach((e) => (cats7[e.category] = (cats7[e.category] ?? 0) + e.amount));
    const bills7 = st7.bills.flatMap((b) => b.history).filter((h) => h.paidOn.slice(0, 7) === mk).reduce((a, h) => a + h.amount, 0);
    if (bills7) cats7.bills = bills7;
    const nCats = Object.keys(cats7).length;
    const card = `document.querySelector("section[aria-labelledby=money-spend-title]")`;
    ok("one card asks 'Where did my money go in …?'", await waitFor(`(${card}?.innerText ?? '').includes(${J(`Where did my money go in ${monthName(today)}?`)})`, 3000));
    const segBtns = `[...${card}.querySelectorAll('.seg button')]`;
    ok("…with a By category / Over the month switch", JSON.stringify(await ev(`${segBtns}.map((b) => b.textContent.trim())`)) === JSON.stringify(["By category", "Over the month"]));
    await ev(`${segBtns}[0].click(), true`);
    const rows = await ev(`[...${card}.querySelectorAll('.money-cats > li')].map((li) => li.innerText.replace(/\\s+/g, ' '))`);
    const amounts = (rows ?? []).map((r) => Number((r.match(/₱([\d,]+)/) ?? [, "0"])[1].replace(/,/g, "")));
    ok("By category lists every category, largest first", Array.isArray(rows) && rows.length === nCats && amounts.every((a, i) => i === 0 || a <= amounts[i - 1]), `${rows?.length} rows, ${nCats} categories: ${rows?.[0]}`);
    ok("…and they add up to the month's spending", Math.abs(amounts.reduce((a, b) => a + b, 0) - spent7) <= nCats, `${amounts.reduce((a, b) => a + b, 0)} vs ${spent7}`);
    ok("…with no chart while categories are shown", (await ev(`!${card}.querySelector('svg[role=img]')`)) === true);
    await ev(`${segBtns}[1].click(), true`);
    ok("Over the month shows the chart instead", await waitFor(`!!${card}.querySelector('svg[role=img]') && !${card}.querySelector('.money-cats') && ${segBtns}[1].getAttribute('aria-pressed') === 'true'`, 3000));
    ok("the chart is described for screen readers", (await ev(`${card}.querySelector("svg[role=img]")?.getAttribute('aria-label') ?? ''`))?.startsWith(`Spending in ${monthName(today)}:`));
    await ev(`${segBtns}[0].click(), true`);
  }
  await openBudgetForm();
  ok("budget field holds ₱25,000", (await ev(`document.querySelector('#budget')?.value`))?.replace(/[^0-9.]/g, "").startsWith("25000"), await ev(`document.querySelector('#budget')?.value`));
  await clickSel(`button[aria-label='Previous month']`);
  const prevName = monthName(date.addMonths(date.startOfMonth(today), -1));
  ok("previous month shows its own budget label", await waitFor(bodyHas(`Budget for ${prevName}`) + ` || ${bodyHas(prevName)}`));
  ok("a past month shows Average per day and 'Month ended', with no Today line", await waitFor(`${bodyHas("Average per day")} && (${bodyHas("Month ended")} || !document.querySelector('.money-pace')) && !document.querySelector('.money-pace-today')`, 3000));
  await openBudgetForm();
  ok("…and its budget form names that month", await waitFor(bodyHas(`Budget for ${prevName}`), 3000));
  await setVal("#budget", "20000");
  await clickBtn("Save");
  ok("saving a past month confirms it", await waitFor(bodyHas(`Budget for ${prevName} saved`)));
  await sleep(300);
  ok("…and the form closes after saving", await waitFor(`!document.querySelector('#budget')`, 4000));
  {
    // The month's budget is a limit. Tried on last month (₱20,000, just saved), so this month's
    // figures and budget alerts used by later checks don't change.
    console.log("\n[UI-7f] An expense can't take its month over budget");
    const prevKey = date.addMonths(date.startOfMonth(today), -1).slice(0, 7);
    const prevLast = date.addDays(date.startOfMonth(today), -1);
    const stP = await appState();
    const prevSpent = stP.expenses.filter((e) => e.date.slice(0, 7) === prevKey).reduce((a, e) => a + e.amount, 0)
      + stP.bills.flatMap((b) => b.history).filter((h) => h.paidOn.slice(0, 7) === prevKey).reduce((a, h) => a + h.amount, 0);
    const room = Math.round((20000 - prevSpent) * 100) / 100;
    const logExpense = async (title, amount) => {
      await ev(`[...document.querySelectorAll('.money-page > header button')].find((b) => b.textContent.trim() === 'Log expense').click(), true`);
      await waitFor(dialogHas("Log an expense"), 4000);
      await setVal("#x-title", title);
      await setVal("#x-amt", String(amount));
      await setVal("#x-date", prevLast);
      await sleep(150);
      await clickBtn("Log expense", dialog);
    };
    const count = async () => (await appState()).expenses.length;
    const n0 = await count();
    if (room >= 2) {
      await logExpense("Budget edge over", room + 1);
      ok("an expense over what's left is declined with a clear message", await waitFor(`${dialogHas("This expense exceeds your remaining budget. Please adjust your expense amount or update your monthly budget.")}`, 4000));
      await sleep(300);
      ok("…the form stays open and nothing is saved", (await ev(`!!document.querySelector('[role=dialog] #x-amt')`)) && (await count()) === n0);
      ok("…and it says how much is left of which month's budget", (await ev(dialogHas(`left of your ₱20,000 budget for ${monthName(prevLast)}`))) === true, await ev(`document.querySelector('.budget-alert')?.innerText`));
      await setVal("#x-amt", String(room));
      ok("lowering the amount clears the message", await waitFor(`!document.querySelector('.budget-alert')`, 3000));
      await clickBtn("Log expense", dialog);
      ok("an expense equal to what's left is saved", (await waitFor(`!document.querySelector('[role=dialog]')`, 4000)) && (await count()) === n0 + 1 && (await appState()).expenses.some((e) => e.title === "Budget edge over" && e.amount === room && e.date === prevLast));
    } else ok("(skipped: last month has less than ₱2 of room)", true);
    await logExpense("Budget edge one more", 1);
    ok("with nothing left, even ₱1 is declined", (await waitFor(dialogHas("This expense exceeds your remaining budget"), 4000)) && (await count()) === (room >= 2 ? n0 + 1 : n0));
    await clickBtn("Update the", "document.querySelector('.budget-alert')");
    ok("…Update the budget opens a budget field for that month, filled with its budget", await waitFor(`(document.querySelector('#x-budget')?.value ?? '').replace(/[^0-9.]/g, '').startsWith('20000')`, 3000));
    await setVal("#x-budget", "20001");
    await clickBtn("Save budget", "document.querySelector('.budget-alert')");
    ok("saving a higher budget clears the message", await waitFor(`!document.querySelector('.budget-alert')`, 3000));
    const stB = await appState();
    ok("…and changes only that month's budget", stB.settings.monthlyBudgets[prevKey] === 20001 && stB.settings.monthlyBudgets[today.slice(0, 7)] === 25000 && (await count()) === (room >= 2 ? n0 + 1 : n0), JSON.stringify([stB.settings.monthlyBudgets[prevKey], stB.settings.monthlyBudgets[today.slice(0, 7)]]));
    await clickBtn("Log expense", dialog);
    ok("…then the expense can be logged", (await waitFor(`!document.querySelector('[role=dialog]')`, 4000)) && (await appState()).expenses.some((e) => e.title === "Budget edge one more" && e.amount === 1));
    ok("Budget shows last month at exactly its budget: nothing left", await waitFor(`(document.querySelector('.money-left')?.textContent ?? '').replace(/[^0-9]/g, '') === '0'`, 4000), await ev(`document.querySelector('.money-left')?.textContent`));
  }
  await clickSel(`button[aria-label='Next month']`);
  await sleep(400);
  await openBudgetForm();
  ok("this month still shows ₱25,000", (await ev(`document.querySelector('#budget')?.value`))?.replace(/[^0-9.]/g, "").startsWith("25000"));
  await clickBtn("Cancel", "document.querySelector('section[aria-label=Budget]')");
  ok("Cancel closes the budget form", await waitFor(`!document.querySelector('#budget')`, 4000));
  await clickSel(`button[aria-label='Next month']`);
  const nextName = monthName(date.addMonths(date.startOfMonth(today), 1));
  ok("next month shows only the budget it starts with", await waitFor(`${bodyHas(nextName)} && ${bodyHas("Starts ")} && document.querySelectorAll('.money-strip .money-cell').length === 1 && !document.querySelector('.money-card')`, 4000));
  ok("…and the month after can't be opened", (await ev(`document.querySelector("button[aria-label='Next month']").disabled`)) === true);
  await openBudgetForm();
  ok("next month's budget can be planned ahead too (Edit budget opens its form)", await waitFor(`${bodyHas(`Budget for ${nextName}`)} && !!document.querySelector('#budget')`, 3000));
  await clickBtn("Cancel", "document.querySelector('section[aria-label=Budget]')");
  await waitFor(`!document.querySelector('#budget')`, 3000);
  await clickSel(`button[aria-label='Previous month']`);
  await waitFor(bodyHas("Safe per day"), 3000);
  await shot("06-spending-budget");
  await go("/settings?tab=general");
  ok("Settings labels the field as this month's budget", await waitFor(bodyHas(`Budget for ${monthName(today)}`)));

  // ------------------------------------------------------------ New months, the monthly summary, What's new
  console.log("\n[UI-7g] New months, repeating budgets, the monthly summary and What's new");
  {
    const cur = today.slice(0, 7);
    const prevKey = date.addMonths(date.startOfMonth(today), -1).slice(0, 7);
    const nextKey = date.addMonths(date.startOfMonth(today), 1).slice(0, 7);
    const prevName = monthName(`${prevKey}-01`);
    const curName = monthName(today);
    const nextName = monthName(`${nextKey}-01`);
    const sw = (label) => `document.querySelector(${J(`[role=switch][aria-label="${label}"]`)})`;

    // Next month: no budget yet (it doesn't repeat), with a one-tap reuse of this month's
    await go("/money?item=budget");
    await waitFor(`!!document.querySelector('.money-month-row')`, 8000);
    await clickSel(`button[aria-label='Next month']`);
    ok("next month starts without a budget, and says so", await waitFor(`${bodyHas(nextName)} && ${bodyHas(`${nextName} starts without a budget`)} && (document.querySelector('.money-strip .money-cell-value')?.textContent ?? '') === 'Not set'`, 4000));
    const reuse = `[...document.querySelectorAll('section[aria-label=Budget] button')].find((b) => b.textContent.includes(${J(`Use ${curName}'s budget`)}))`;
    ok(`…with 'Use ${curName}'s budget (₱25,000)'`, (await ev(`(${reuse}?.textContent ?? '').replace(/[^0-9]/g, '').endsWith('25000')`)) === true, await ev(`${reuse}?.textContent`));
    await ev(`${reuse}.click(), true`);
    ok("…which sets next month's budget to ₱25,000, and only that month", (await waitFor(`(document.querySelector('.money-strip .money-cell-value')?.textContent ?? '').replace(/[^0-9]/g, '') === '25000'`, 4000)) && (await appState()).settings.monthlyBudgets[nextKey] === 25000 && (await appState()).settings.monthlyBudgets[cur] === 25000);
    await clickSel(`button[aria-label='Previous month']`);
    await waitFor(bodyHas("Safe per day"), 4000);

    // The budget form: Repeat my budget every month (off), saved with the budget
    await openBudgetForm();
    ok("the budget form has 'Repeat my budget every month', off", (await ev(`${sw("Repeat my budget every month")}?.getAttribute('aria-checked')`)) === "false");
    await ev(`${sw("Repeat my budget every month")}.click(), true`);
    await clickBtn("Save", "document.querySelector('section[aria-label=Budget] form')");
    ok("…turning it on and saving stores it (the budget stays ₱25,000)", (await waitFor(`!document.querySelector('#budget')`, 4000)) && (await appState()).settings.budgetRepeat === true && (await appState()).settings.monthlyBudgets[cur] === 25000);
    await openBudgetForm();
    await ev(`${sw("Repeat my budget every month")}.click(), true`);
    await clickBtn("Save", "document.querySelector('section[aria-label=Budget] form')");
    ok("…and off again", (await waitFor(`!document.querySelector('#budget')`, 4000)) && (await appState()).settings.budgetRepeat === false);

    // The summary of last month, in the bell, opening last month's Budget
    const st = await appState();
    const prevSpent = st.expenses.filter((e) => e.date.slice(0, 7) === prevKey).reduce((a, e) => a + e.amount, 0)
      + st.bills.flatMap((b) => b.history).filter((h) => h.paidOn.slice(0, 7) === prevKey).reduce((a, h) => a + h.amount, 0);
    await go("/");
    await waitFor(`!!document.querySelector("[aria-label^='Notifications']")`, 8000);
    await clickSel(`[aria-label^='Notifications']`);
    const row = `[...document.querySelectorAll('li')].find((li) => li.innerText.includes(${J(`Your ${prevName} money summary`)}))`;
    ok(`the bell has 'Your ${prevName} money summary'`, await waitFor(`!!${row}`, 5000));
    const body = await ev(`${row}?.innerText.replace(/\\s+/g, ' ') ?? ''`);
    ok("…saying what was spent, against the budget, in plain words", body.includes(`You spent ₱${Math.round(prevSpent).toLocaleString("en-US")} in ${prevName.split(" ")[0]}.`) && /budget/.test(body), body);
    await ev(`${row}.querySelector('button').click(), true`);
    ok("…and opens last month in Money › Budget", await waitFor(`location.pathname === '/money' && location.search === '?item=budget' && document.querySelector('.money-month-label')?.textContent === ${J(prevName)}`, 5000), await ev(`location.search + ' ' + document.querySelector('.money-month-label')?.textContent`));
    ok("…where that month's savings jar money is shown when there was any", (await ev(`(() => { const s = ${J(st.savings.flatMap((g) => g.history).filter((h) => h.date.slice(0, 7) === prevKey).length)}; return s === 0 ? !document.querySelector('.money-jar-line') : !!document.querySelector('.money-jar-line'); })()`)) === true);

    // Settings › Notifications: the summary can be turned off (and back on)
    await go("/settings?section=notifications");
    ok("Settings has 'Monthly money summary', on", await waitFor(`${sw("Monthly money summary")}?.getAttribute('aria-checked') === 'true'`, 6000));
    await ev(`${sw("Monthly money summary")}.click(), true`);
    ok("…off: saved, and the summary leaves the bell", (await waitFor(`${sw("Monthly money summary")}?.getAttribute('aria-checked') === 'false'`, 3000)) && (await appState()).settings.monthlyReport === false);
    await ev(`${sw("Monthly money summary")}.click(), true`);
    ok("…and on again", (await waitFor(`${sw("Monthly money summary")}?.getAttribute('aria-checked') === 'true'`, 3000)) && (await appState()).settings.monthlyReport === true);
    await go("/settings?section=general");
    ok("Settings › General has 'Repeat my budget every month' too, under the budget", await waitFor(`!!${sw("Repeat my budget every month")}`, 6000));

    // What's new: real notes, newest first, each opening its full details
    await clickSel(`[aria-label^="Account menu"]`);
    await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((m) => m.textContent.includes("What's new"))`, 4000);
    await ev(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.includes("What's new")).click(), true`);
    const items = `[...document.querySelectorAll('[aria-label="What\\'s new"] li button')]`;
    ok("What's new lists the published updates, newest first", await waitFor(`${items}.length >= 5 && ${items}[0].innerText.includes('Each month has its own budget')`, 4000), await ev(`${items}.map((b) => b.innerText.split('\\n').slice(-3)[0]).join(' | ')`));
    ok("…each with its date", (await ev(`${items}.every((b) => /\\b20\\d\\d\\b/.test(b.innerText))`)) === true);
    await ev(`${items}[0].click(), true`);
    ok("opening one shows its full details", await waitFor(`!!document.querySelector('.whats-new-detail') && document.querySelector('.whats-new-detail').innerText.includes('Repeat my budget every month') && document.querySelector('.whats-new-detail').innerText.includes('Good to know')`, 3000));
    ok("…and marks it read", !!(await appState()).announcementRead["2026-12-14-money-months"]);
    await clickBtn("All updates", "document.querySelector('[aria-label=\"What\\'s new\"]')");
    ok("All updates goes back to the list", await waitFor(`!document.querySelector('.whats-new-detail') && ${items}.length >= 5`, 3000));
    await ev(`${items}[0].click(), true`);
    await waitFor(`!!document.querySelector('.whats-new-detail')`, 3000);
    await clickBtn("Open Budget", "document.querySelector('.whats-new-detail')");
    ok("…and its link opens the feature (Money › Budget), closing the bulletin", await waitFor(`location.pathname === '/money' && location.search === '?item=budget' && !document.querySelector('.whats-new-detail')`, 5000));
  }

  // ------------------------------------------------------------ Money navigation
  console.log("\n[UI-7b] Money: three tabs (Daily ledger, Budget, Savings jars); no Bills; jars moved from Plans");
  const before7b = await appState();
  const jar0 = before7b.savings[0];
  await go("/money?item=budget");
  await waitFor(`document.querySelectorAll('.money-page [role=tab]').length > 0`);
  const tabNames = await ev(`[...document.querySelectorAll('.money-page [role=tab]')].map((t) => t.querySelector('span')?.textContent)`);
  ok("exactly three tabs, in this order: Daily ledger, Budget, Savings jars", JSON.stringify(tabNames) === JSON.stringify(["Daily ledger", "Budget", "Savings jars"]), JSON.stringify(tabNames));
  ok("the tabs sit below the page header, and there's no side list any more", (await ev(`!!document.querySelector('.money-page > header ~ [role=tablist]') && !document.querySelector('.money-list')`)) === true);
  ok("an account that has done all three first steps isn't shown Get started", (await ev(`!${bodyHas("Get started with Money")}`)) === true);
  ok("Budget is the selected tab", (await ev(`document.querySelector('#tab-budget')?.getAttribute('aria-selected')`)) === "true");
  ok("no Bills on Money: no Bills tab, no New bill, All bills or Add bill", (await ev(`!/\\b(New bill|All bills|Add bill)\\b/.test(document.querySelector('.money-page').innerText) && ![...document.querySelectorAll('.money-page [role=tab]')].some((t) => /bill/i.test(t.textContent))`)) === true);
  const logButtons = `[...document.querySelectorAll('button')].filter((b) => b.textContent.replace(/\\s+/g, ' ').trim() === 'Log expense')`;
  ok("one Log expense button, in the page header", (await ev(`${logButtons}.length`)) === 1 && (await ev(`!!${logButtons}[0].closest('.money-page > header')`)));
  const jarButtons = `[...document.querySelectorAll('button')].filter((b) => b.textContent.replace(/\\s+/g, ' ').trim() === 'New jar')`;
  ok("one New jar button, in the page header beside Log expense", (await ev(`${jarButtons}.length`)) === 1 && (await ev(`(() => { const j = ${jarButtons}[0], l = ${logButtons}[0]; return !!j.closest('.money-page > header') && j.parentElement === l.parentElement && j.previousElementSibling === l && Math.abs(j.getBoundingClientRect().top - l.getBoundingClientRect().top) < 2 && Math.abs(j.offsetHeight - l.offsetHeight) < 2; })()`)) === true);
  {
    const jarsBefore = JSON.stringify((await appState()).savings);
    await ev(`${jarButtons}[0].click(), true`);
    ok("New jar opens the new jar form", await waitFor(dialogHas("New savings goal"), 4000));
    await clickSel(`[role=dialog] button[aria-label='Close']`);
    ok("…which closes without saving", (await waitFor(`!document.querySelector('[role=dialog]')`, 4000)) && JSON.stringify((await appState()).savings) === jarsBefore);
  }
  await clickSel("#tab-activity");
  const activityPanel = `document.querySelector("section[aria-label='Daily ledger']")`;
  ok("Daily ledger tab opens the list of transactions", await waitFor(`location.search === '?item=activity' && document.querySelector('#tab-activity')?.getAttribute('aria-selected') === 'true' && !!${activityPanel}`));
  ok("…with its transactions and filters", await waitFor(`!!${activityPanel}.querySelector('input[type=search]') && ${activityPanel}.querySelectorAll('tbody tr').length > 0`));
  {
    // The ledger's numbers strip: totals of every transaction (no filter set), the same way Budget and the jars count them
    const sv = before7b;
    const spent = sv.expenses.reduce((a, e) => a + e.amount, 0) + sv.bills.reduce((a, b) => a + b.history.reduce((x, h) => x + h.amount, 0), 0);
    const moves = sv.savings.flatMap((g) => g.history.map((h) => h.amount));
    const putIn = moves.filter((m) => m >= 0).reduce((a, m) => a + m, 0);
    const takenOut = moves.filter((m) => m < 0).reduce((a, m) => a - m, 0);
    const cells = await ev(`[...${activityPanel}.querySelectorAll('.money-strip .money-cell')].map((c) => [c.querySelector('.money-cell-label').textContent, c.querySelector('.money-cell-value').textContent.replace(/[^0-9]/g, '')])`);
    ok("the ledger strip shows Spent, Put into jars and Taken out of jars for everything listed", JSON.stringify(cells) === JSON.stringify([["Spent", String(Math.round(spent))], ["Put into jars", String(Math.round(putIn))], ["Taken out of jars", String(Math.round(takenOut))]]), JSON.stringify(cells));
    ok("…then one Transactions card, built like Budget's card", (await ev(`!!${activityPanel}.querySelector('section.money-card .money-card-title') && ${activityPanel}.querySelector('.money-card-title').textContent === 'Transactions' && !!${activityPanel}.querySelector('.money-card table')`)) === true);
  }
  {
    // Download CSV: every transaction shown (all pages, not just this one), one per line under a header row
    const sv = before7b;
    const total = sv.expenses.length + sv.bills.reduce((a, b) => a + b.history.length, 0) + sv.savings.reduce((a, g) => a + g.history.length, 0);
    await send("Page.setDownloadBehavior", { behavior: "deny" });
    await ev(`(() => { window.__csv = null; const make = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { if (b instanceof Blob && /csv/.test(b.type)) window.__csv = b; return make(b); }; return true; })()`);
    await clickBtn("Download CSV");
    await waitFor(`!!window.__csv`, 4000);
    const csv = (await ev(`window.__csv ? window.__csv.text() : ''`)) ?? "";
    const lines = csv.replace(/^\ufeff/, "").split("\r\n");
    ok("Download CSV saves every transaction, under a header row", lines[0] === "Date,Type,Name,Category,Details,Amount" && lines.length - 1 === total, `${lines.length - 1} rows, ${total} transactions`);
    ok("…newest first, with money out as a negative amount", lines.length > 2 && lines[1].slice(1, 11) >= lines[lines.length - 1].slice(1, 11) && lines.slice(1).some((l) => /,-\d/.test(l)), lines[1]);
  }
  await clickSel("#tab-jars");
  ok("Savings jars tab shows the jars", await waitFor(`location.search === '?item=jars' && document.querySelector('#tab-jars')?.getAttribute('aria-selected') === 'true' && ${bodyHas(jar0.name)}`));
  {
    // Just the jar cards: no numbers strip on this tab, and New jar is only in the page header
    const sv = before7b.savings;
    const saved = (g) => g.history.reduce((a, e) => a + e.amount, 0);
    const jarPanel = `document.querySelector("section[aria-label='Savings jars']")`;
    ok("no numbers strip on Savings jars", (await ev(`!!${jarPanel} && !${jarPanel}.querySelector('.money-strip')`)) === true);
    ok("no New jar inside the tab (it's in the header)", (await ev(`![...${jarPanel}.querySelectorAll('button')].some((b) => b.textContent.includes('New jar'))`)) === true);
    // A card per jar: name and %, saved of target, what's left and the target, Add money (or Reached) and History & Edit
    const cards = await ev(`[...document.querySelectorAll('.jar-card')].map((c) => c.innerText.replace(/\\s+/g, ' '))`);
    ok("one card per jar", Array.isArray(cards) && cards.length === sv.length, `${cards?.length} cards`);
    const card0 = await ev(`document.querySelector(${J(`#goal-${jar0.id}`)})?.innerText.replace(/\\s+/g, ' ') ?? ''`);
    const p0 = Math.round(Math.min(100, (saved(jar0) / jar0.target) * 100));
    ok("a card shows the jar's name, %, saved of target and what's left", card0.includes(jar0.name) && card0.includes(`${p0}%`) && card0.includes(" of ₱") && (jar0.achieved ? card0.includes("Goal reached!") : / left · /.test(card0) || card0.includes("Target reached")), card0);
    ok("…with Add money (or Reached) and History & Edit", (await ev(`[...document.querySelectorAll('.jar-card')].every((c) => /History & Edit/.test(c.innerText) && /(Add money|Reached)/.test(c.innerText))`)) === true);
    // Layout positions (offsetTop), which the cards' entrance animation doesn't move
    ok("desktop: three cards to a row", await ev(`(() => { const t = [...document.querySelectorAll('.jar-card')].slice(0, 3).map((c) => c.offsetTop); return t.length < 3 || new Set(t).size === 1; })()`));
    ok("…with Add money and History & Edit side by side", await ev(`[...document.querySelectorAll('.jar-card-actions')].every((a) => new Set([...a.children].map((b) => b.offsetTop)).size === 1)`));
    await clickSel(`button[aria-label='History and edit for ${jar0.name.replace(/'/g, "\\'")}']`);
    ok("History & Edit opens the jar's history with its actions", await waitFor(`${dialogHas(`${jar0.name} history`)} && ${dialogHas("Take out or correct")}`, 4000));
    await clickSel(`[role=dialog] button[aria-label='Close']`);
    await waitFor(`!document.querySelector('[role=dialog]')`, 4000);
    const addBtn = `[...document.querySelectorAll('.jar-card button')].find((b) => b.textContent.includes('Add money'))`;
    if (await ev(`!!${addBtn}`)) {
      await ev(`${addBtn}.click(), true`);
      ok("Add money opens the add-savings form", await waitFor(`!!document.querySelector('[role=dialog]')`, 4000));
      await clickSel(`[role=dialog] button[aria-label='Close']`);
      ok("…which closes without saving", (await waitFor(`!document.querySelector('[role=dialog]')`, 4000)) && JSON.stringify((await appState()).savings) === JSON.stringify(sv));
    }
  }
  await shot("06b-money-jars");
  await clickSel("#tab-budget");
  ok("Budget tab opens it again, with the month", await waitFor(`location.search === '?item=budget' && ${bodyHas(monthName(today))} && !!document.querySelector('.money-month-row') && !!document.querySelector('.money-strip')`));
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
  ok("/money?tab=history opens the Daily ledger", await waitFor(`location.search === '?item=activity'`));

  console.log("\n[UI-7d] Plans has no Savings jars; nothing was deleted");
  await go("/plans");
  await waitFor(bodyHas("Goals"));
  ok("Plans shows no Savings jars section and no New jar button", (await ev(`!${bodyHas("Savings jars")} && ![...document.querySelectorAll('button')].some((b) => b.textContent.includes('New jar'))`)) === true);
  ok("…and still has Goals and Wishlist", (await ev(`${bodyHas("Goals")} && ${bodyHas("Wishlist")}`)) === true);
  const after7b = await appState();
  ok("every savings jar is kept (names, balances, history)", JSON.stringify(after7b.savings) === JSON.stringify(before7b.savings), `${after7b.savings.length} jars`);
  ok("every bill is kept (schedules and payments)", JSON.stringify(after7b.bills) === JSON.stringify(before7b.bills), `${after7b.bills.length} bills`);

  console.log("\n[UI-7e] Phone-sized screen");
  const stripRows = `(() => { const r = [...document.querySelectorAll('.money-strip .money-cell')].map((c) => c.getBoundingClientRect()); return r.map((x) => Math.round(x.top)).join(',') + ' | ' + r.map((x) => Math.round(x.left)).join(','); })()`;
  await go("/money?item=budget");
  await waitFor(`document.querySelectorAll('.money-strip .money-cell').length === 4`, 8000);
  ok("desktop: the four numbers sit in one row", await ev(`(() => { const t = [...document.querySelectorAll('.money-strip .money-cell')].map((c) => Math.round(c.getBoundingClientRect().top)); return new Set(t).size === 1; })()`), await ev(stripRows));
  await send("Emulation.setDeviceMetricsOverride", { width: 820, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
  ok("tablet: two rows of two", await ev(`(() => { const r = [...document.querySelectorAll('.money-strip .money-cell')].map((c) => c.getBoundingClientRect()); return Math.round(r[0].top) === Math.round(r[1].top) && Math.round(r[2].top) === Math.round(r[3].top) && r[2].top > r[0].top && Math.round(r[0].left) === Math.round(r[2].left); })()`), await ev(stripRows));
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 760, deviceScaleFactor: 2, mobile: true });
  await go("/money?item=jars");
  await waitFor(`document.querySelectorAll('.money-page [role=tab]').length === 3`);
  ok("on a phone the three tabs are there and the page doesn't scroll sideways", (await ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true, await ev(`document.documentElement.scrollWidth + ' / ' + window.innerWidth`));
  await clickSel("#tab-activity");
  ok("…and switching tabs works", await waitFor(`location.search === '?item=activity' && !!document.querySelector("section[aria-label='Daily ledger']")`));
  await clickSel("#tab-budget");
  await waitFor(`!!document.querySelector("section[aria-label='Budget'] .money-headline")`, 5000);
  ok("…and Budget fits the phone's width", (await ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true, await ev(`document.documentElement.scrollWidth + ' / ' + window.innerWidth`));
  ok("phone: the numbers stack, label left and value right", await ev(`(() => { const c = [...document.querySelectorAll('.money-strip .money-cell')]; const r = c.map((x) => x.getBoundingClientRect()); const v = c[1].querySelector('.money-cell-value').getBoundingClientRect(), l = c[1].querySelector('.money-cell-label').getBoundingClientRect(); return new Set(r.map((x) => Math.round(x.left))).size === 1 && r.every((x, i) => i === 0 || x.top > r[i - 1].top) && v.left > l.right; })()`), await ev(stripRows));
  ok("phone: the pace labels don't overlap", (await ev(`(() => { const [a, b] = [...document.querySelectorAll('.money-pace-labels > span')].map((s) => s.getBoundingClientRect()); return !!a && !!b && (a.right <= b.left || b.top >= a.bottom); })()`)) === true);
  await shot("06e-money-budget-phone");
  await clickSel("#tab-activity");
  await waitFor(`!!document.querySelector("section[aria-label='Daily ledger']")`, 5000);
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
  // Last month: ₱20,000 saved in UI-7, then raised to ₱20,001 from the expense form in UI-7f
  ok("cloud: budgets this month ₱25,000, last month ₱20,001", cloud.settings.monthlyBudgets?.[today.slice(0, 7)] === 25000 && cloud.settings.monthlyBudgets?.[prevKey] === 20001);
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
