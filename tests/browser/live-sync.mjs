// Browser test of live updates between two real browsers: Google Chrome and Microsoft Edge (both
// headless), signed in to the same account, each with its own profile (its own on-device Firestore
// storage), on a production build served like Vercel does, against the Firebase emulators.
// Everything is done through the app's own screens (clicks and typing), and nothing is reloaded:
// what one browser saves must appear in the other by itself.
//
// LB1-LB4: a task added, then a task ticked, in each direction (Edge → Chrome, Chrome → Edge).
// LB5: Edge offline ticks a task (not saved to the cloud yet) while Chrome adds one; back online,
//      Edge shows Chrome's task and keeps its own tick, which then reaches Chrome and the cloud.
// LB6: nothing doubled or uploaded back: each new task once in each browser and in the cloud.
// Run: npm run test:browser (inside `firebase emulators:exec`). Set CHROME_PATH / EDGE_PATH if the
// browsers aren't in the default place. Output goes to tests/.output/live-sync-browser/.
import { spawn } from "node:child_process";
import { continueToPage } from "../support/open-page.mjs";
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertEmulatorOnly, TEST_PROJECT_ID, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, PROJECT_DIR, registerAppHooks } from "../support/hooks.mjs";
assertEmulatorOnly();
await waitForEmulators();
const OUT = join(OUTPUT_DIR, "live-sync-browser");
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

// ---------------------------------------------------------------- the account
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const mock = await appModule("data/mock.ts");
const onboarding = await appModule("data/onboarding.ts");
const date = await appModule("lib/date.ts");
const seedApp = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, "seed-live-sync");
const seedAuth = getAuth(seedApp);
connectAuthEmulator(seedAuth, "http://127.0.0.1:9099", { disableWarnings: true });
const seedDb = getFirestore(seedApp);
connectFirestoreEmulator(seedDb, "127.0.0.1", 8085);
await warmUp(seedDb);
emu.setDb(seedDb);
const ACC = { email: "live-liv@example.com", password: "live-liv-pw-1" };
{
  const user = (await createUserWithEmailAndPassword(seedAuth, ACC.email, ACC.password)).user;
  ACC.uid = user.uid;
  const s = mock.seedState();
  s.settings = { ...s.settings, name: "Liv", alarms: { ...s.settings.alarms, enabled: false, soundEnabled: false, browserNotifications: false } };
  s.events = []; s.reminders = []; s.bills = []; s.wishlist = [];
  const now = new Date().toISOString();
  s.tasks = [1, 2, 3].map((n) => ({ id: `liv${n}`, title: `LIV task ${n}`, priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: now, dueDate: date.todayISO() }));
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: now });
  await sync.writeFullWorkspace(user.uid, s, false);
}
await terminate(seedDb);
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`;
const OWNER = { Authorization: "Bearer owner" };
/** The account's tasks in the cloud: [{ id, title, completed, syncedAt }]. */
async function cloudTasks() {
  const list = await (await fetch(`${FS}/users/${ACC.uid}/tasks?pageSize=300`, { headers: OWNER })).json();
  return (list.documents ?? []).map((d) => ({
    id: d.name.split("/").pop(),
    title: d.fields?.title?.stringValue,
    completed: d.fields?.completed?.booleanValue === true,
    syncedAt: d.fields?.syncedAt?.timestampValue,
  }));
}
console.log("seeded account LIV (3 tasks due today)");

// ---------------------------------------------------------------- a production build using the emulators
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
const vite = await import(pathToFileURL(`${PROJECT_DIR}/node_modules/vite/dist/node/index.js`).href);
const TEST_ENV_DIR = join(OUTPUT_DIR, "vite-env");
mkdirSync(TEST_ENV_DIR, { recursive: true });
const BUILD_DIR = join(OUT, "build");
await vite.build({
  configFile: join(PROJECT_DIR, "vite.config.ts"),
  root: PROJECT_DIR,
  envDir: TEST_ENV_DIR, // never the project's .env (real Firebase keys)
  logLevel: "error",
  plugins: [{
    name: "emulator-firebase",
    enforce: "pre",
    resolveId(source, importer) {
      if (importer && /[\\/]src[\\/]/.test(importer) && /(^|\/)lib\/firebase$/.test(source)) return "\0emu-firebase.js";
    },
    load(id) {
      if (id === "\0emu-firebase.js") return EMU_MODULE;
    },
  }],
  build: { outDir: BUILD_DIR, emptyOutDir: true },
});

// ---------------------------------------------------------------- served like Vercel
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const vercel = JSON.parse(readFileSync(join(PROJECT_DIR, "vercel.json"), "utf8"));
const headerFor = (path) => Object.fromEntries((vercel.headers.find((h) => h.source === path)?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));
const PORT = 5199;
const site = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
  let file = rel ? join(BUILD_DIR, rel) : null;
  if (!file || !existsSync(file) || statSync(file).isDirectory()) file = join(BUILD_DIR, "index.html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "public, max-age=0, must-revalidate", ...headerFor(`/${rel}`) });
  createReadStream(file).pipe(res);
});
await new Promise((r) => site.listen(PORT, "127.0.0.1", r));
const APP = `http://localhost:${PORT}`;

// ---------------------------------------------------------------- two real browsers, driven over CDP
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const READY = `!document.querySelector('[role=status].fixed img[alt=MyLifeHub]') && !!document.querySelector('main#main, #auth-email, [data-error-kind], [role=alert] h1')`;

async function launch(name, exe, port) {
  if (!existsSync(exe)) throw new Error(`${name} not found at ${exe}`);
  const profile = join(OUT, `${name.toLowerCase()}-profile`);
  mkdirSync(profile, { recursive: true });
  const proc = spawn(exe, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-features=msEdgeSidebarV2,EdgeCollections", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "about:blank"], { stdio: "ignore" });
  let wsUrl;
  for (let i = 0; i < 200 && !wsUrl; i++) {
    try { wsUrl = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch {}
    if (!wsUrl) await sleep(200);
  }
  if (!wsUrl) throw new Error(`${name} didn't start`);
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let msgId = 0;
  const pending = new Map();
  const exceptions = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) {
      appendFileSync(logFile, `[${name} console.${m.params.type}] ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}\n`);
    } else if (m.method === "Runtime.exceptionThrown") {
      const text = m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text;
      exceptions.push(text);
      appendFileSync(logFile, `[${name} exception] ${text.slice(0, 400)}\n`);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const n = ++msgId;
    const timer = setTimeout(() => { pending.delete(n); resolve({ error: { message: `timeout: ${method}` } }); }, 30_000);
    pending.set(n, (m) => { clearTimeout(timer); resolve(m); });
    ws.send(JSON.stringify({ id: n, method, params, sessionId }));
  });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const sid = (await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true })).result.sessionId;
  const s = (method, params = {}) => send(method, params, sid);
  await s("Runtime.enable"); await s("Page.enable"); await s("Network.enable");
  const ev = async (expression) => {
    const r = await s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  const b = { name, s, ev, exceptions };
  b.waitFor = async (expr, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if ((await ev(expr)) === true) return Date.now() - t0; await sleep(100); }
    return false;
  };
  b.go = async (path) => {
    await ev(`window.__lsOldDoc = true`);
    await s("Page.navigate", { url: APP + path });
    await b.waitFor(`!window.__lsOldDoc && document.readyState !== "loading"`, 30000);
    const ready = await b.waitFor(READY, 45000);
    // A fresh load shows Home (the app always opens there); other pages are opened inside the app
    return ready !== false && (await continueToPage(path, ev)) ? ready : false;
  };
  b.shot = async (file) => { const r = await s("Page.captureScreenshot", { format: "png" }); if (r.result?.data) writeFileSync(join(OUT, `${file}.png`), Buffer.from(r.result.data, "base64")); };
  /** Real mouse click at the element's centre; false if it isn't there or something covers it. */
  b.click = async (selector) => {
    const rect = await ev(`(() => { const el = document.querySelector(${J(selector)}); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); return { x, y, hit: !!at && (at === el || el.contains(at)) }; })()`);
    if (!rect || !rect.hit) return false;
    for (const type of ["mousePressed", "mouseReleased"]) await s("Input.dispatchMouseEvent", { type, x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    return true;
  };
  b.offline = (offline) => s("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  b.kill = async () => { try { ws.close(); } catch {} proc.kill(); };
  return b;
}

const box = (title) => `[role=checkbox][aria-label=${J(`Mark "${title}" done`)}]`;
const listed = (title) => `!!document.querySelector(${J(box(title))})`;
/** Done: no longer listed to do, while the list itself is shown (other tasks still are). */
const ticked = (title) => `(!document.querySelector(${J(box(title))}) && !!document.querySelector("[role=checkbox][aria-label^='Mark \\"']"))`;
const countListed = (title) => `document.querySelectorAll(${J(box(title))}).length`;
/** Adds a task through the app's own "New task" form. */
async function addTask(b, title) {
  const opened = await b.ev(`(() => { const btn = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'New task'); btn?.click(); return !!btn; })()`);
  if (!opened || !(await b.waitFor(`!!document.querySelector('#t-title')`, 8000))) return false;
  await b.ev(`(() => { const el = document.querySelector('#t-title'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${J(title)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const submitted = await b.ev(`(() => { const btn = [...document.querySelectorAll('button[type=submit]')].find((x) => x.textContent.trim() === 'Add task'); btn?.click(); return !!btn; })()`);
  return submitted && (await b.waitFor(`!document.querySelector('#t-title')`, 8000)) !== false;
}

let edge, chrome;
try {
  chrome = await launch("Chrome", process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", 9371);
  edge = await launch("Edge", process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", 9372);
  console.log(`browsers: ${await chrome.ev("navigator.userAgent")} | ${await edge.ev("navigator.userAgent")}`);

  console.log("\n[LB0] Both browsers sign in to the same account");
  for (const b of [chrome, edge]) {
    await b.go("/login");
    await b.waitFor(`!!document.querySelector('#auth-email')`, 30000);
    await b.ev(`(() => { const set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
      set('#auth-email', ${J(ACC.email)}); set('#auth-password', ${J(ACC.password)}); document.querySelector('button[type=submit]').click(); return true; })()`);
    ok(`${b.name} signs in`, (await b.waitFor(`location.pathname === '/' && !!document.querySelector('main#main')`, 45000)) !== false);
    await b.go("/tasks?tab=today");
    ok(`${b.name} shows the account's tasks`, (await b.waitFor(listed("LIV task 1"), 20000)) !== false);
  }

  console.log("\n[LB1] A task added in Edge appears in Chrome (no reload)");
  ok("Edge adds a task through the New task form", await addTask(edge, "Added in Edge"));
  let ms = await chrome.waitFor(listed("Added in Edge"), 15000);
  ok("Chrome shows it by itself", ms !== false, ms !== false ? `${ms} ms after Edge saved it` : "");

  console.log("\n[LB2] A task added in Chrome appears in Edge (no reload)");
  ok("Chrome adds a task through the New task form", await addTask(chrome, "Added in Chrome"));
  ms = await edge.waitFor(listed("Added in Chrome"), 15000);
  ok("Edge shows it by itself", ms !== false, ms !== false ? `${ms} ms after Chrome saved it` : "");

  console.log("\n[LB3] A task ticked in Edge shows as done in Chrome");
  ok("Edge ticks LIV task 1", (await edge.click(box("LIV task 1"))) && (await edge.waitFor(ticked("LIV task 1"), 8000)) !== false);
  ms = await chrome.waitFor(ticked("LIV task 1"), 15000);
  ok("Chrome shows it done by itself", ms !== false, ms !== false ? `${ms} ms` : "");

  console.log("\n[LB4] A task ticked in Chrome shows as done in Edge");
  ok("Chrome ticks LIV task 2", (await chrome.click(box("LIV task 2"))) && (await chrome.waitFor(ticked("LIV task 2"), 8000)) !== false);
  ms = await edge.waitFor(ticked("LIV task 2"), 15000);
  ok("Edge shows it done by itself", ms !== false, ms !== false ? `${ms} ms` : "");
  await chrome.shot("chrome-after-lb4");
  await edge.shot("edge-after-lb4");

  console.log("\n[LB5] Edge offline with an unsaved tick while Chrome adds a task");
  await edge.offline(true);
  await edge.waitFor(`document.body.innerText.includes("You're offline")`, 8000);
  ok("offline, Edge ticks LIV task 3", (await edge.click(box("LIV task 3"))) && (await edge.waitFor(ticked("LIV task 3"), 8000)) !== false);
  await sleep(1500);
  ok("…the cloud doesn't have that tick yet (Edge is offline)", !(await cloudTasks()).find((t) => t.id === "liv3")?.completed);
  ok("Chrome adds a task meanwhile", await addTask(chrome, "Added in Chrome while Edge was offline"));
  await sleep(1500);
  ok("…Edge, offline, doesn't have it yet, and still shows its own tick", (await edge.ev(`!(${listed("Added in Chrome while Edge was offline")}) && ${ticked("LIV task 3")}`)) === true);
  await edge.offline(false);
  ms = await edge.waitFor(listed("Added in Chrome while Edge was offline"), 20000);
  ok("back online, Edge shows Chrome's new task by itself", ms !== false, ms !== false ? `${ms} ms` : "");
  ok("…and keeps its own unsaved tick (not replaced by the cloud's older copy)", (await edge.ev(ticked("LIV task 3"))) === true);
  ms = await chrome.waitFor(ticked("LIV task 3"), 20000);
  ok("Edge's tick then reaches Chrome", ms !== false, ms !== false ? `${ms} ms` : "");
  let cloudDone3 = false;
  for (let k = 0; k < 20 && !cloudDone3; k++) { cloudDone3 = (await cloudTasks()).find((t) => t.id === "liv3")?.completed === true; if (!cloudDone3) await sleep(500); }
  ok("…and the cloud", cloudDone3);
  await chrome.shot("chrome-after-lb5");
  await edge.shot("edge-after-lb5");

  console.log("\n[LB6] Nothing doubled, nothing uploaded back");
  const titles = ["Added in Edge", "Added in Chrome", "Added in Chrome while Edge was offline"];
  const before = await cloudTasks();
  for (const title of titles) {
    const inCloud = before.filter((t) => t.title === title);
    const inChrome = await chrome.ev(countListed(title));
    const inEdge = await edge.ev(countListed(title));
    ok(`"${title}": once in the cloud, once in Chrome, once in Edge`, inCloud.length === 1 && inChrome === 1 && inEdge === 1, J({ cloud: inCloud.length, chrome: inChrome, edge: inEdge }));
  }
  await sleep(3000);
  const after = await cloudTasks();
  const rewritten = after.filter((t) => before.find((x) => x.id === t.id)?.syncedAt !== t.syncedAt);
  ok("no task was written again after both browsers received it (no echo)", rewritten.length === 0, J(rewritten.map((t) => t.title)));
  ok("the cloud holds exactly the seeded and added tasks", after.length === 6, `${after.length} tasks`);

  const unexpected = [...chrome.exceptions, ...edge.exceptions].filter((x) => !/Failed to fetch|NetworkError|network|offline|ERR_INTERNET_DISCONNECTED|unavailable|Could not reach Cloud Firestore/i.test(x));
  ok("no unexpected exceptions in either browser (network errors while offline are expected)", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
} catch (e) {
  fail++;
  failures.push("test crashed");
  console.log("CRASH", e);
} finally {
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
  await chrome?.kill();
  await edge?.kill();
  site.close();
  process.exit(fail ? 1 : 0);
}
