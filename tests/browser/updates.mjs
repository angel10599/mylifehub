// Browser test of "MyLifeHub has been updated!" and of the error screens, against the Firebase
// emulators (no live project involved).
//
// Builds the app several times with the real vite.config.ts (each build is a "deployment": A, B,
// C with a page that crashes, D), serves them with a small server that behaves like Vercel (files
// first, everything else gets index.html, no caching of version.json), and swaps the served build
// underneath an open tab, like a real deployment does. Drives headless Chrome with real mouse input.
// Run: npm run test:browser (inside `firebase emulators:exec`). Screenshots and the console log go
// to tests/.output/updates/.
import { spawn } from "node:child_process";
import { SPLASH_GONE, continueToPage } from "../support/open-page.mjs";
import { appendFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertEmulatorOnly, TEST_PROJECT_ID, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, PROJECT_DIR, registerAppHooks } from "../support/hooks.mjs";
assertEmulatorOnly();
await waitForEmulators();
const PROJECT = PROJECT_DIR;
const OUT = join(OUTPUT_DIR, "updates");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");

let pass = 0, fail = 0;
const failures = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  PASS  ${label}${detail ? ` (${detail})` : ""}`); }
  else { fail++; failures.push(label); console.log(`  FAIL  ${label}${detail ? ` → ${detail}` : ""}`); }
};
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- seed the account
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const mock = await appModule("data/mock.ts");
const onboarding = await appModule("data/onboarding.ts");
const date = await appModule("lib/date.ts");
const today = date.todayISO();
const nowIso = () => new Date().toISOString();

const seedApp = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, "seed-updates");
const seedAuth = getAuth(seedApp);
connectAuthEmulator(seedAuth, "http://127.0.0.1:9099", { disableWarnings: true });
const seedDb = getFirestore(seedApp);
connectFirestoreEmulator(seedDb, "127.0.0.1", 8085);
await warmUp(seedDb);
emu.setDb(seedDb);
const ACC = { email: "ui-update@example.com", password: "ui-update-pw-1" };
const user = (await createUserWithEmailAndPassword(seedAuth, ACC.email, ACC.password)).user;
{
  const state = mock.seedState();
  // No timed items and no alarms: an alarm pop-up would cover what these steps click on.
  state.settings = { ...state.settings, name: "Ulla", alarms: { ...state.settings.alarms, enabled: false } };
  state.events = [];
  state.reminders = [];
  // Only the three tasks below on the Tasks page (bills and planned purchases would page them away).
  state.bills = [];
  state.wishlist = [];
  const mk =(over) => ({ priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: nowIso(), dueDate: today, ...over });
  state.tasks = [mk({ id: "u-task", title: "Update task" }), mk({ id: "u-save", title: "Save me" }), mk({ id: "u-offline", title: "Offline me" })];
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
  await sync.writeFullWorkspace(user.uid, state, false);
}
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`;
const cloudTaskDone = async (id) =>
  (await (await fetch(`${FS}/users/${user.uid}/tasks/${id}`, { headers: { Authorization: "Bearer owner" } })).json()).fields?.completed?.booleanValue === true;
console.log("seeded account", user.uid.slice(0, 6));

// ---------------------------------------------------------------- build the "deployments"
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
/** What differs between the test deployments: B and D change the Tasks page; C also makes Journal crash. */
const variantPlugin = (variant) => ({
  name: "test-deployment-variant",
  enforce: "pre",
  transform(code, id) {
    const file = id.replace(/\\/g, "/");
    if (variant !== "A" && file.endsWith("/src/pages/Tasks.tsx")) return `${code}\n(globalThis as Record<string, unknown>).__mlhTestBuild = ${J(variant)};\n`;
    if (variant === "C" && file.endsWith("/src/pages/Journal.tsx")) {
      return code.replace("export default function Journal() {", 'export default function Journal() {\n  throw new Error("Test crash in Journal (build C)");');
    }
  },
});
const TEST_ENV_DIR = join(OUTPUT_DIR, "vite-env");
mkdirSync(TEST_ENV_DIR, { recursive: true });
async function buildDeployment(name, variant) {
  const outDir = join(OUT, "builds", name);
  await vite.build({
    configFile: join(PROJECT, "vite.config.ts"), // the real config, including the version plugin
    root: PROJECT,
    envDir: TEST_ENV_DIR, // an empty folder: the project's .env (real Firebase keys) is never used
    logLevel: "error",
    plugins: [emuPlugin, variantPlugin(variant)],
    build: { outDir, emptyOutDir: true },
  });
  const html = readFileSync(join(outDir, "index.html"), "utf8");
  const meta = /<meta name="mylifehub-build" content="([^"]+)"/.exec(html)?.[1] ?? null;
  const json = JSON.parse(readFileSync(join(outDir, "version.json"), "utf8"));
  const assets = readdirSync(join(outDir, "assets"));
  const chunk = (page) => assets.find((f) => new RegExp(`^${page}-[\\w-]+\\.js$`).test(f));
  return { name, dir: outDir, meta, json, chunk };
}
console.log("\n[U0] Every build gets an ID; index.html and version.json agree");
const A = await buildDeployment("A", "A");
const A2 = await buildDeployment("A-again", "A");
const B = await buildDeployment("B", "B");
const C = await buildDeployment("C", "C");
const D = await buildDeployment("D", "D");
for (const b of [A, B, C, D]) ok(`build ${b.name}: <meta> and version.json hold the same ID`, !!b.meta && b.meta === b.json.version, `${b.meta}`);
ok("building the same code again gives the same ID (re-deploying doesn't announce an update)", A.meta === A2.meta);
ok("changed code gives a new ID (A, B, C and D all differ)", new Set([A.meta, B.meta, C.meta, D.meta]).size === 4);
ok("the Tasks page file name changes between deployments (old tabs will miss it)", A.chunk("Tasks") !== B.chunk("Tasks") && D.chunk("Tasks") !== B.chunk("Tasks"), `${A.chunk("Tasks")} → ${B.chunk("Tasks")}`);

// ---------------------------------------------------------------- a server that behaves like Vercel
// plan.root: the deployment served; plan.missing: files that "aren't there"; plan.versionFrom: a
// different deployment's version.json (an inconsistent cache in between).
let plan = { root: A.dir };
let docLoads = 0;
const versionRequests = [];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const PORT = 5197;
const site = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (req.headers["sec-fetch-dest"] === "document") docLoads++;
  if (rel === "version.json") versionRequests.push(Date.now());
  const dir = rel === "version.json" && plan.versionFrom ? plan.versionFrom : plan.root;
  let file = rel && !(plan.missing ?? []).includes(rel) ? join(dir, rel) : null;
  if (!file || !existsSync(file) || statSync(file).isDirectory()) file = join(plan.root, "index.html"); // the SPA rewrite
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": file.endsWith("version.json") ? "no-store, max-age=0" : "public, max-age=0, must-revalidate",
  });
  createReadStream(file).pipe(res);
});
await new Promise((r) => site.listen(PORT, "127.0.0.1", r));
const APP = `http://localhost:${PORT}`;
const deploy = (next) => { plan = next; };

// ---------------------------------------------------------------- headless Chrome
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = join(OUT, "chrome-profile");
mkdirSync(profile, { recursive: true });
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const DBG = 9347;
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "about:blank"], { stdio: "ignore" });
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
const exceptions = [];
const warnings = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) {
    const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (m.params.type === "warning") warnings.push(text);
    appendFileSync(logFile, `[console.${m.params.type}] ${text.slice(0, 400)}\n`);
  } else if (m.method === "Runtime.exceptionThrown") {
    const text = m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text;
    exceptions.push(text);
    appendFileSync(logFile, `[exception] ${text.slice(0, 400)}\n`);
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const n = ++msgId;
  const timer = setTimeout(() => { pending.delete(n); console.log(`  (browser did not answer ${method} within 30 s)`); resolve({ error: { message: `timeout: ${method}` } }); }, 30_000);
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
  while (Date.now() - t0 < ms) { if ((await ev(expr)) === true) return true; await sleep(150); }
  return false;
};
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  if (r.result?.data) writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, "base64"));
};
const READY = `!document.querySelector('[role=status].fixed img[alt=MyLifeHub]') && !!document.querySelector('main#main, #auth-email, [data-error-kind]')`;
const go = async (path) => {
  await send("Page.navigate", { url: APP + path });
  await sleep(300);
  await waitFor(READY, 40000);
  // A fresh load shows Home (the app always opens there); other pages are opened inside the app
  await continueToPage(path, ev);
  await sleep(400);
};
/** Clicks with a real mouse press at the element's centre: whatever is on top there gets it. */
async function realClick(target, scope = "document") {
  const rect = await ev(`(() => {
    const t = ${J(target)};
    const el = t.startsWith("css:") ? ${scope}?.querySelector(t.slice(4))
      : [...(${scope}?.querySelectorAll('button, a') ?? [])].find(b => b.textContent.replace(/\\s+/g,' ').trim() === t && !b.disabled);
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!rect) return false;
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: rect.x, y: rect.y, button: "left", clickCount: 1 });
  return true;
}
const typeText = (text) => send("Input.insertText", { text });
const setOffline = (offline) => send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
const bodyHas = (text) => `document.body.innerText.includes(${J(text)})`;
const NOTICE = `document.querySelector('#update-notice-title')?.closest('section')`;
const noticeShown = `!!document.querySelector('#update-notice-title')`;
const pageKind = `(document.querySelector('[data-error-kind]')?.dataset.errorKind ?? null)`;
const PAGE_MSG = `document.querySelector('[data-error-kind]')`;
const ALERT = `document.querySelector('[role=alertdialog]')`;
const runningBuild = () => ev(`document.querySelector('meta[name="mylifehub-build"]')?.content ?? null`);
const updatedCount = () => ev(`(document.body.innerText.match(/MyLifeHub has been updated!/g) || []).length`);
/** The checks that skip the 30 s wait (a tab restored from the back/forward cache). */
const forceCheck = () => ev(`(window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })), true)`);
const mark = (v) => ev(`(window.__notReloaded = ${J(v)}, true)`);
const stillSamePage = (v) => ev(`window.__notReloaded === ${J(v)}`);
const navClick = (path) => realClick(`css:aside.sidebar a.nav-item[href="${path}"]`);

await send("Runtime.enable");
await send("Page.enable");
await send("Network.enable");
// These steps cover a tab without the service worker (a first visit, or a browser without one),
// where files that a deployment removed are really gone. The worker's side is tests/browser/pwa.mjs.
await send("Network.setBypassServiceWorker", { bypass: true });

try {
  // ======================================================== signed out
  console.log("\n[U1] A page of the app fails to load outside the app shell (full-screen message)");
  deploy({ root: A.dir, missing: [`assets/${A.chunk("LoginPage")}`] });
  await go("/login");
  ok("a full-screen message replaces the blank page", (await waitFor(`${pageKind} === 'page-failed'`, 15000)) && (await ev(bodyHas("This page couldn't be loaded"))));
  ok("…it doesn't claim an update (the deployed version is the same)", (await updatedCount()) === 0);
  ok("…and offers Reload MyLifeHub", await ev(`[...${PAGE_MSG}.querySelectorAll('button')].some(b => b.textContent.includes('Reload MyLifeHub'))`));
  await shot("u1-screen-page-failed");
  deploy({ root: A.dir });
  let loads = docLoads;
  await realClick("Reload MyLifeHub", PAGE_MSG);
  ok("Reload loads the app again: the sign-in page works", (await waitFor(`!!document.querySelector('#auth-email')`, 20000)) && docLoads === loads + 1);

  console.log("\n[U2] Up to date: no notice");
  await sleep(2500);
  ok("the app asked which version is deployed when it opened", versionRequests.length >= 1);
  ok("this tab runs the deployed version, so no notice", (await runningBuild()) === A.meta && !(await ev(noticeShown)));
  await ev(`(document.dispatchEvent(new Event('visibilitychange')), window.dispatchEvent(new Event('online')), true)`);
  await sleep(1500);
  ok("returning to the tab or coming back online doesn't show it either", !(await ev(noticeShown)));

  console.log("\n[U3] A new version is deployed while the app is open (sign-in page)");
  await mark("u3");
  deploy({ root: B.dir });
  const since = Date.now() - versionRequests.at(-1);
  if (since < 31_000) await sleep(31_000 - since); // checks are at most every 30 s
  loads = docLoads;
  await ev(`(document.dispatchEvent(new Event('visibilitychange')), true)`); // the user comes back to the tab
  ok("the notice appears: \"MyLifeHub has been updated!\"", await waitFor(noticeShown, 8000));
  ok("…with a short explanation and a Reload MyLifeHub button", await ev(`${NOTICE}.innerText.includes('A new version is ready') && [...${NOTICE}.querySelectorAll('button')].some(b => b.textContent.includes('Reload MyLifeHub'))`));
  ok("…announced politely to screen readers", await ev(`document.querySelector('#update-notice-title').closest('[role=status]')?.getAttribute('aria-live') === 'polite'`));
  await shot("u3-notice-desktop");
  await sleep(5000);
  ok("the app does not reload by itself", (await stillSamePage("u3")) && docLoads === loads);
  ok("only one notice", (await ev(`document.querySelectorAll('#update-notice-title').length`)) === 1);

  console.log("\n[U4] Later: no repeated notices for the same version; a newer one shows again");
  await realClick("Later", NOTICE);
  ok("Later hides it", await waitFor(`!(${noticeShown})`, 3000));
  await forceCheck();
  await sleep(1500);
  ok("checking again doesn't bring it back for the same version", !(await ev(noticeShown)));
  deploy({ root: D.dir });
  await forceCheck();
  ok("another new version shows the notice again", await waitFor(noticeShown, 8000));

  console.log("\n[U5] Reload MyLifeHub loads the new version");
  loads = docLoads;
  await realClick("Reload MyLifeHub", NOTICE);
  ok("the page reloads once", (await waitFor(`!!document.querySelector('#auth-email')`, 20000)) && docLoads === loads + 1);
  ok("…into the new version", (await runningBuild()) === D.meta);
  await sleep(2500);
  ok("…and the notice is gone (up to date now)", !(await ev(noticeShown)));

  // ======================================================== signed in
  await ev(`(sessionStorage.clear(), true)`); // the rest starts like a new tab
  console.log("\n[U6] Open tab, new deployment, then a page whose code is gone");
  deploy({ root: D.dir });
  await go("/login");
  await ev(`(() => { const set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('#auth-email', ${J(ACC.email)}); set('#auth-password', ${J(ACC.password)}); document.querySelector('button[type=submit]').click(); return true; })()`);
  ok("signed in on version D (Home)", (await waitFor(`location.pathname === '/' && !!document.querySelector('main#main') && ${bodyHas("Today's tasks")}`, 40000)) && (await runningBuild()) === D.meta);
  await mark("u6");
  loads = docLoads;
  deploy({ root: B.dir }); // D's Tasks page file no longer exists
  await navClick("/tasks");
  ok("opening Tasks shows \"MyLifeHub has been updated!\" in the page, not an error", await waitFor(`${pageKind} === 'update'`, 15000));
  ok("…with Reload MyLifeHub", await ev(`[...${PAGE_MSG}.querySelectorAll('button')].some(b => b.textContent.includes('Reload MyLifeHub'))`));
  ok("…once (the floating notice waits while the page shows it)", (await updatedCount()) === 1);
  ok("…the sidebar still works around it", await ev(`!!document.querySelector('aside.sidebar a.nav-item[href="/"]') && !!document.querySelector('main#main [data-error-kind]')`));
  await shot("u6-page-update");
  await sleep(3000);
  ok("no automatic reload", (await stillSamePage("u6")) && docLoads === loads);
  await navClick("/");
  ok("going Home works (that page is already loaded)", await waitFor(`${bodyHas("Today's tasks")} && !${PAGE_MSG}`, 8000));
  ok("…and the floating notice shows there", await waitFor(noticeShown, 5000));
  await navClick("/tasks");
  ok("back to Tasks: the page message again, still one notice", (await waitFor(`${pageKind} === 'update'`, 8000)) && (await updatedCount()) === 1);
  await realClick("Reload MyLifeHub", PAGE_MSG);
  ok("Reload opens Tasks in the new version", (await waitFor(`location.pathname === '/tasks' && ${bodyHas("Update task")}`, 30000)) && docLoads === loads + 1 && (await runningBuild()) === B.meta);
  await sleep(2500);
  ok("…without a notice", !(await ev(noticeShown)) && !(await ev(PAGE_MSG)));
  ok("…and the reload is no longer remembered (it worked)", (await ev(`sessionStorage.getItem('mylifehub:update-reload')`)) === null);

  console.log("\n[U7] Unsaved theme edits are protected");
  await go("/settings?section=appearance");
  ok("the theme editor is open", await waitFor(`!!document.querySelector('#theme-name')`, 15000));
  deploy({ root: D.dir });
  await forceCheck();
  ok("the notice shows on Settings", await waitFor(noticeShown, 8000));
  await realClick("css:#theme-name");
  await ev(`document.querySelector('#theme-name').select(), true`);
  await typeText("My unsaved theme");
  await mark("u7");
  loads = docLoads;
  await realClick("Reload MyLifeHub", NOTICE);
  ok("Reload asks first: \"You have unsaved changes…\"", (await waitFor(`!!${ALERT} && ${ALERT}.innerText.includes('You have unsaved changes')`, 5000)));
  await sleep(400);
  ok("…Keep Editing is focused (the safe choice)", await ev(`document.activeElement?.textContent.trim() === 'Keep Editing'`));
  await realClick("Keep Editing", ALERT);
  await sleep(1200);
  ok("Keep Editing: no reload, the edit is still there", (await stillSamePage("u7")) && docLoads === loads && (await ev(`document.querySelector('#theme-name').value`)) === "My unsaved theme");
  await realClick("Reload MyLifeHub", NOTICE);
  await waitFor(`!!${ALERT} && ${ALERT}.innerText.includes('You have unsaved changes')`, 5000);
  await realClick("Discard Changes", ALERT);
  ok("Discard Changes: reloads into the new version", (await waitFor(`!!document.querySelector('#theme-name')`, 30000)) && docLoads === loads + 1 && (await runningBuild()) === D.meta);

  console.log("\n[U8] Changes are saved before reloading");
  await go("/tasks");
  deploy({ root: B.dir });
  await forceCheck();
  await waitFor(noticeShown, 8000);
  ok("notice shown", await ev(noticeShown));
  loads = docLoads;
  ok("ticked \"Save me\"", await realClick(`css:[role=checkbox][aria-label=${J('Mark "Save me" done')}]`));
  const clickedAt = Date.now();
  await realClick("Reload MyLifeHub", NOTICE); // right away, before the usual short save delay
  // Watch for the reload on the server side: the page itself can't answer while it reloads.
  while (docLoads === loads && Date.now() - clickedAt < 30_000) await sleep(100);
  const tookMs = Date.now() - clickedAt;
  ok("reloads after saving", docLoads === loads + 1 && (await waitFor(`location.pathname === '/tasks' && ${bodyHas("Update task")}`, 30000)), `reloaded after ${tookMs} ms`);
  ok("…the task completed just before is saved in the cloud", await cloudTaskDone("u-save"));

  console.log("\n[U9] If changes can't be saved (offline), it asks before reloading");
  deploy({ root: D.dir });
  await forceCheck();
  ok("notice shown", await waitFor(noticeShown, 8000));
  // The reload above shows the opening splash for a moment; the page can be used once it has faded
  await waitFor(SPLASH_GONE, 15000);
  await setOffline(true);
  const offBox =`document.querySelector(${J(`[role=checkbox][aria-label=${J('Mark "Offline me" done')}]`)})`;
  const beforeOff = await ev(`(() => { const b = ${offBox}; if (!b) return { box: false, path: location.pathname + location.search, text: document.body.innerText.slice(0, 300) }; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { box: true, path: location.pathname + location.search, hit: !!at && (at === b || b.contains(at)), at: at ? at.tagName + "." + String(at.className).slice(0, 80) : null }; })()`);
  const tickedOff = (await realClick(`css:[role=checkbox][aria-label=${J('Mark "Offline me" done')}]`)) && (await waitFor(bodyHas("Task completed"), 4000));
  if (!tickedOff) await shot("u9-tick-not-registered");
  const afterOff = tickedOff ? null : await ev(`({ boxStill: !!${offBox}, notDone: !!document.querySelector(${J(`[role=checkbox][aria-label=${J('Mark "Offline me" not done')}]`)}), toasts: [...document.querySelectorAll('[role=status], [role=alert]')].map((e) => e.innerText.slice(0, 60)).filter(Boolean) })`);
  ok("ticked \"Offline me\" while offline", tickedOff, tickedOff ? "" : J({ before: beforeOff, after: afterOff }));
  await mark("u9");
  loads = docLoads;
  await realClick("Reload MyLifeHub", NOTICE);
  ok("the button shows it's saving", await waitFor(`${NOTICE}?.innerText.includes('Saving your changes')`, 3000));
  ok("…then asks: \"Some changes haven't been saved yet. Reload anyway?\"", await waitFor(`!!${ALERT} && ${ALERT}.innerText.includes("Some changes haven't been saved yet")`, 20000));
  await sleep(400);
  ok("…with Stay Here focused and Reload Anyway", await ev(`document.activeElement?.textContent.trim() === 'Stay Here' && ${ALERT}.innerText.includes('Reload Anyway')`));
  await shot("u9-not-saved-question");
  await realClick("Stay Here", ALERT);
  await sleep(1200);
  ok("Stay Here: no reload, the notice is still there and usable", (await stillSamePage("u9")) && docLoads === loads && (await ev(`${noticeShown} && [...${NOTICE}.querySelectorAll('button')].some(b => b.textContent.includes('Reload MyLifeHub') && !b.disabled)`)));
  await setOffline(false);
  let synced = false;
  for (let i = 0; i < 60 && !synced; i++) { synced = await cloudTaskDone("u-offline"); if (!synced) await sleep(500); }
  ok("back online, the change made offline reaches the cloud (Stay Here lost nothing)", synced);
  await realClick("Reload MyLifeHub", NOTICE);
  ok("…then Reload reloads into the new version", (await waitFor(`location.pathname === '/tasks' && ${bodyHas("Update task")}`, 40000)) && docLoads === loads + 1 && (await runningBuild()) === D.meta);

  console.log("\n[U10] A page fails to load but nothing new is deployed");
  deploy({ root: D.dir, missing: [`assets/${D.chunk("Settings")}`] });
  await go("/");
  await mark("u10");
  loads = docLoads;
  await navClick("/settings");
  ok("\"This page couldn't be loaded\" (not an update)", (await waitFor(`${pageKind} === 'page-failed'`, 15000)) && (await updatedCount()) === 0);
  await sleep(2000);
  ok("no automatic reload", (await stillSamePage("u10")) && docLoads === loads);
  deploy({ root: D.dir });
  await realClick("Reload MyLifeHub", PAGE_MSG);
  ok("Reload opens Settings", (await waitFor(`location.pathname === '/settings' && !!document.querySelector('#theme-name, main#main h1') && !${PAGE_MSG}`, 30000)) && docLoads === loads + 1);

  console.log("\n[U11] Offline when opening a page that isn't loaded yet");
  await go("/");
  await setOffline(true);
  await navClick("/journal");
  ok("\"You seem to be offline\"", (await waitFor(`${pageKind} === 'offline'`, 20000)) && (await ev(bodyHas("You seem to be offline"))));
  await shot("u11-offline");
  await setOffline(false);
  await sleep(1500);
  await realClick("Reload MyLifeHub", PAGE_MSG);
  ok("back online, Reload opens Journal", await waitFor(`location.pathname === '/journal' && !!document.querySelector('main#main') && !${PAGE_MSG}`, 30000));

  console.log("\n[U12] A real error while showing a page");
  deploy({ root: C.dir });
  await go("/journal");
  ok("\"Something went wrong\" with Reload MyLifeHub, instead of a blank page", (await waitFor(`${pageKind} === 'crash'`, 15000)) && (await ev(`${PAGE_MSG}.innerText.includes('Something went wrong') && [...${PAGE_MSG}.querySelectorAll('button')].some(b => b.textContent.includes('Reload MyLifeHub'))`)));
  ok("…details (collapsed) name the error", await ev(`!!${PAGE_MSG}.querySelector('details')?.textContent.includes('Test crash in Journal')`));
  ok("…the sidebar still works around it", await ev(`!!document.querySelector('aside.sidebar a.nav-item[href="/"]')`));
  await shot("u12-crash");
  await mark("u12");
  loads = docLoads;
  await sleep(3000);
  ok("no automatic reload", (await stillSamePage("u12")) && docLoads === loads);
  await realClick("Reload MyLifeHub", PAGE_MSG);
  ok("Reload reloads once; the same error shows again (no loop)", (await waitFor(`${pageKind} === 'crash'`, 30000)) && docLoads === loads + 1);
  await sleep(4000);
  ok("…and stays put", docLoads === loads + 1);
  await navClick("/");
  ok("other pages keep working", await waitFor(`${bodyHas("Today's tasks")} && !${PAGE_MSG}`, 10000));

  console.log("\n[U13] A reload that doesn't bring the new version can't loop");
  await ev(`(sessionStorage.clear(), true)`);
  deploy({ root: D.dir, versionFrom: B.dir }); // pages from D, but version.json says B (stale cache in between)
  await go("/");
  loads = docLoads;
  ok("notice shown (B is announced)", await waitFor(noticeShown, 8000));
  await realClick("Reload MyLifeHub", NOTICE);
  await waitFor(READY, 30000);
  ok("reloaded once, still the old version", docLoads === loads + 1 && (await runningBuild()) === D.meta);
  ok("the notice is offered once more (a retry)", await waitFor(noticeShown, 8000));
  await realClick("Reload MyLifeHub", NOTICE);
  await waitFor(READY, 30000);
  await sleep(2500);
  await forceCheck();
  await sleep(2500);
  ok("after the second try it stops offering it", !(await ev(noticeShown)) && docLoads === loads + 2);
  ok("…remembered for this tab (2 attempts)", (await ev(`JSON.parse(sessionStorage.getItem('mylifehub:update-reload') || '{}').attempts`)) === 2);
  ok("…and says so in the console", warnings.some((w) => w.includes("the update notice is paused")));
  deploy({ root: B.dir });
  await go("/");
  ok("once the new version really loads, that memory is cleared", (await runningBuild()) === B.meta && (await ev(`sessionStorage.getItem('mylifehub:update-reload')`)) === null);

  console.log("\n[U14] Phone layout");
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 740, deviceScaleFactor: 2, mobile: true });
  await go("/");
  deploy({ root: D.dir });
  await forceCheck();
  ok("the notice shows on a phone", await waitFor(noticeShown, 8000));
  await sleep(600);
  const box = await ev(`(() => { const r = ${NOTICE}.getBoundingClientRect(); const b = [...${NOTICE}.querySelectorAll('button')].find(x => x.textContent.includes('Reload MyLifeHub')).getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, button: b.bottom <= innerHeight && b.right <= innerWidth && b.width > 0, overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
  ok("it fits the screen and the button is visible", box && box.left >= 0 && box.right <= 375 && box.top >= 0 && box.button && !box.overflow, JSON.stringify(box));
  await shot("u14-notice-phone");
  await send("Emulation.clearDeviceMetricsOverride");

  const unexpected = exceptions.filter((x) => !/dynamically imported module|Test crash in Journal|MIME type|Failed to fetch/i.test(x));
  ok("no unexpected exceptions (only the simulated failures)", unexpected.length === 0, unexpected.slice(0, 3).join(" | ") || `${exceptions.length} expected`);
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
  site.close();
  await terminate(seedDb).catch(() => {});
  process.exit(fail ? 1 : 0);
}
