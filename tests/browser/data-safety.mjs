// Browser test of data safety: a task ticked right before MyLifeHub is closed must not be lost,
// offline or online. Real headless Chrome (Firestore with its on-device storage, a real tab close)
// against the Firebase emulators, on a production build served like Vercel does.
//
// Each attempt: tick a task (offline, or online), close the tab after 0, 0.3, 1 or 2.5 seconds.
// An in-page probe confirms the tick registered (and was written to this device in the same
// click) before the tab closed, so a click that didn't land can't pass as "lost" or "kept". Then
// check what this device kept (read from a page of the site that doesn't run the app, before
// MyLifeHub opens again), reopen MyLifeHub online and check that the tick is shown, reaches the
// cloud, and is no longer kept once the cloud confirmed it. Each timing runs several times.
// Run: npm run test:browser (inside `firebase emulators:exec`). Output goes to tests/.output/data-safety-browser/.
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
const OUT = join(OUTPUT_DIR, "data-safety-browser");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");
const ROUNDS = Number(process.env.DATA_SAFETY_ROUNDS || 3);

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
const seedApp = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, "seed-data-safety");
const seedAuth = getAuth(seedApp);
connectAuthEmulator(seedAuth, "http://127.0.0.1:9099", { disableWarnings: true });
const seedDb = getFirestore(seedApp);
connectFirestoreEmulator(seedDb, "127.0.0.1", 8085);
await warmUp(seedDb);
emu.setDb(seedDb);
const ACC = { email: "safety-sam@example.com", password: "safety-sam-pw-1" };
const TASKS = 4 * ROUNDS + ROUNDS + 2;
{
  const user = (await createUserWithEmailAndPassword(seedAuth, ACC.email, ACC.password)).user;
  ACC.uid = user.uid;
  const s = mock.seedState();
  s.settings = { ...s.settings, name: "Sam", alarms: { ...s.settings.alarms, enabled: false, soundEnabled: false, browserNotifications: false } };
  s.events = []; s.reminders = []; s.bills = []; s.wishlist = [];
  const now = new Date().toISOString();
  s.tasks = Array.from({ length: TASKS }, (_, i) => ({ id: `s${i + 1}`, title: `SAM task ${i + 1}`, priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: now, dueDate: date.todayISO() }));
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: now });
  await sync.writeFullWorkspace(user.uid, s, false);
}
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`;
const cloudDone = async (id) => (await (await fetch(`${FS}/users/${ACC.uid}/tasks/${id}`, { headers: { Authorization: "Bearer owner" } })).json()).fields?.completed?.booleanValue === true;
console.log(`seeded account SAM (${TASKS} tasks)`);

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

// ---------------------------------------------------------------- served like Vercel; can be made unreachable
const plan = { down: false };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const vercel = JSON.parse(readFileSync(join(PROJECT_DIR, "vercel.json"), "utf8"));
const headerFor = (path) => Object.fromEntries((vercel.headers.find((h) => h.source === path)?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));
const PORT = 5199;
const site = createServer((req, res) => {
  if (plan.down) return req.socket.destroy();
  const rel = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
  let file = rel ? join(BUILD_DIR, rel) : null;
  if (!file || !existsSync(file) || statSync(file).isDirectory()) file = join(BUILD_DIR, "index.html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "public, max-age=0, must-revalidate", ...headerFor(`/${rel}`) });
  createReadStream(file).pipe(res);
});
await new Promise((r) => site.listen(PORT, "127.0.0.1", r));
const APP = `http://localhost:${PORT}`;

// ---------------------------------------------------------------- headless Chrome
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = join(OUT, "chrome-profile");
mkdirSync(profile, { recursive: true });
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const DBG = 9353;
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
  `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, "--window-size=1366,900", "about:blank"], { stdio: "ignore" });
let wsUrl;
for (let i = 0; i < 200 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${DBG}/json/version`)).json()).webSocketDebuggerUrl; } catch {}
  if (!wsUrl) await sleep(200);
}
if (!wsUrl) throw new Error("Chrome didn't start");
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let msgId = 0;
const pending = new Map();
const exceptions = [];
/** What the in-page probe saw right after each tick click (see PROBE), newest last. */
const probes = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.consoleAPICalled" && String(m.params.args[0]?.value ?? "").startsWith("[ds-probe] ")) {
    try { probes.push(JSON.parse(m.params.args[0].value.slice(11))); } catch {}
    appendFileSync(logFile, `[${m.sessionId?.slice(0, 6)} probe] ${m.params.args[0].value.slice(11)}\n`);
  } else if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) {
    appendFileSync(logFile, `[${m.sessionId?.slice(0, 6)} console.${m.params.type}] ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}\n`);
  } else if (m.method === "Runtime.exceptionThrown") {
    const text = m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text;
    exceptions.push(text);
    appendFileSync(logFile, `[${m.sessionId?.slice(0, 6)} exception] ${text.slice(0, 400)}\n`);
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve) => {
  const n = ++msgId;
  const timer = setTimeout(() => { pending.delete(n); resolve({ error: { message: `timeout: ${method}` } }); }, 30_000);
  pending.set(n, (m) => { clearTimeout(timer); resolve(m); });
  ws.send(JSON.stringify({ id: n, method, params, sessionId }));
});
const READY = `!document.querySelector('[role=status].fixed img[alt=MyLifeHub]') && !!document.querySelector('main#main, #auth-email, [data-error-kind], [role=alert] h1')`;
async function openTab() {
  const t = await send("Target.createTarget", { url: "about:blank" });
  const targetId = t.result.targetId;
  const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
  const s = (method, params = {}) => send(method, params, sid);
  await s("Runtime.enable"); await s("Page.enable"); await s("Network.enable");
  const ev = async (expression) => {
    const r = await s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  const tab = { s, ev };
  tab.waitFor = async (expr, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if ((await ev(expr)) === true) return true; await sleep(150); }
    return false;
  };
  // The old document is marked first, so nothing is checked (or clicked) on it while the new one loads.
  tab.open = async (path) => {
    await ev(`window.__dsOldDoc = true`);
    await s("Page.navigate", { url: APP + path });
    await tab.waitFor(`!window.__dsOldDoc && document.readyState !== "loading"`, 30000);
  };
  // A fresh load shows Home (the app always opens there); other pages are opened inside the app
  tab.go = async (path) => { await tab.open(path); const ready = await tab.waitFor(READY, 45000); return ready && (await continueToPage(path, ev)); };
  tab.shot = async (name) => { const r = await s("Page.captureScreenshot", { format: "png" }); if (r.result?.data) writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, "base64")); };
  /**
   * Real mouse click at the element's centre. Returns false if the element isn't there, else
   * whether the click point was on the element (not covered by something else) and when it ended.
   */
  tab.click = async (selector) => {
    const rect = await ev(`(() => { const el = document.querySelector(${J(selector)}); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); return { x, y, hit: !!at && (at === el || el.contains(at)), at: at ? at.tagName + (at.getAttribute("aria-label") ? "[" + at.getAttribute("aria-label") + "]" : "") : null }; })()`);
    if (!rect) return false;
    for (const type of ["mousePressed", "mouseReleased"]) await s("Input.dispatchMouseEvent", { type, x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    return { hit: rect.hit, at: rect.at, done: Date.now() };
  };
  tab.close = () => send("Target.closeTarget", { targetId });
  return tab;
}
async function setOffline(tab, offline) {
  plan.down = offline;
  await tab.s("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
}
const box = (title) => `[role=checkbox][aria-label=${J(`Mark "${title}" done`)}]`;
/** What this device keeps for the account, read on a page of the site that doesn't run the app. */
const KEPT = `(() => {
  const prefix = ${J(`mylifehub:pending:${ACC.uid}:`)};
  const units = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) units.push(...JSON.parse(localStorage.getItem(k)).units);
  }
  return units.map((u) => ({ kind: u.kind, field: u.field, key: u.key, completed: u.value?.completed ?? null }));
})()`;
/**
 * Installed in the app before the tick (it doesn't rely on the click event, which the checkbox
 * stops): reports when the task leaves the to-do state on the page (the tick registered) and when
 * the app writes the change to this device's pending changes. Sent through the console, so it
 * arrives even if the tab closes right after.
 */
const PROBE = (title, id) => `(() => {
  const report = (what) => console.warn("[ds-probe] " + JSON.stringify({ id: ${J(id)}, [what]: true, t: Math.round(performance.now()) }));
  const observer = new MutationObserver(() => {
    if (document.querySelector(${J(box(title))})) return;
    observer.disconnect();
    report("ticked");
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-label", "aria-checked"] });
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this, key, value);
    if (String(key).startsWith(${J(`mylifehub:pending:${ACC.uid}:`)}) && JSON.parse(value).units.some((u) => u.kind === "record" && u.field === "tasks" && u.key === ${J(id)} && u.value?.completed === true)) {
      Storage.prototype.setItem = setItem;
      report("journal");
    }
  };
  return true;
})()`;
const keptCount = `(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith(${J(`mylifehub:pending:${ACC.uid}:`)})) n++; return n; })()`;

let app;
const rows = [];
try {
  console.log("\n[B0] Sign in");
  app = await openTab();
  await app.go("/login");
  await app.waitFor(`!!document.querySelector('#auth-email')`, 30000);
  await app.ev(`(() => { const set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('#auth-email', ${J(ACC.email)}); set('#auth-password', ${J(ACC.password)}); document.querySelector('button[type=submit]').click(); return true; })()`);
  ok("SAM signs in", await app.waitFor(`location.pathname === '/' && !!document.querySelector('main#main')`, 45000));
  ok("nothing is kept waiting after signing in (the cloud has everything)", await app.waitFor(`${keptCount} === 0`, 15000));

  const attempts = [];
  for (let r = 0; r < ROUNDS; r++) for (const wait of [0, 300, 1000, 2500]) attempts.push({ mode: "offline", wait });
  for (let r = 0; r < ROUNDS; r++) attempts.push({ mode: "online", wait: 0 });

  console.log(`\n[B1] Tick a task, close the tab after the given time, reopen online (${attempts.length} attempts)`);
  for (const [i, { mode, wait }] of attempts.entries()) {
    const id = `s${i + 1}`;
    const title = `SAM task ${i + 1}`;
    const what = `#${i + 1} ${mode}, closed after ${wait / 1000} s`;
    appendFileSync(logFile, `--- ${what} ---\n`);
    await app.go("/tasks");
    const listed = await app.waitFor(`!!document.querySelector(${J(box(title))})`, 20000);
    if (mode === "offline") {
      await setOffline(app, true);
      await app.waitFor(`document.body.innerText.includes("You're offline")`, 8000);
    }
    await app.shot(`before-click-${i + 1}`);
    await app.ev(PROBE(title, id));
    const click = listed ? await app.click(box(title)) : false;
    const clicked = !!click;
    // With time to spare before closing: the page holds the Web Lock that tells other tabs it's still
    // open (named like its kept changes), which the browser releases when the tab closes.
    let lockHeld = null;
    if (wait >= 1000 && mode === "offline") {
      const t = Date.now();
      lockHeld = await app.ev(`navigator.locks.query().then((q) => q.held.some((l) => (l.name || "").startsWith(${J(`mylifehub:pending:${ACC.uid}:`)})))`);
      await sleep(Math.max(0, wait - (Date.now() - t)));
    } else if (wait) await sleep(wait);
    await app.close();
    const closedAfterMs = click ? Date.now() - click.done : null;
    await sleep(800);
    plan.down = false;
    // Before MyLifeHub opens again: what did this device keep? (version.json doesn't run the app.)
    app = await openTab();
    await app.open("/version.json");
    await app.waitFor(`document.readyState === 'complete'`, 10000);
    const kept = await app.ev(KEPT);
    const keptTick = Array.isArray(kept) && kept.some((u) => u.kind === "record" && u.field === "tasks" && u.key === id && u.completed === true);
    const inCloudBefore = await cloudDone(id);
    // Reopen MyLifeHub online.
    const t0 = Date.now();
    const opened = await app.go("/tasks");
    let inCloud = false;
    for (let k = 0; k < 60 && !inCloud; k++) { inCloud = await cloudDone(id); if (!inCloud) await sleep(500); }
    const cloudAfterS = Math.round((Date.now() - t0) / 1000);
    const cleared = inCloud && (await app.waitFor(`${keptCount} === 0`, 20000));
    // The list is shown (other tasks are still to do), and this one has left it (done).
    const listShown = await app.waitFor(`!!document.querySelector("[role=checkbox][aria-label^='Mark \\"SAM task']")`, 15000);
    const stillUnticked = !listShown || (await app.ev(`!!document.querySelector(${J(box(title))})`));
    const seen = probes.filter((p) => p.id === id);
    const probe = seen.length ? { ticked: seen.some((p) => p.ticked), journal: seen.some((p) => p.journal) } : null;
    const row = { what, clicked, keptTick, inCloudBefore, opened, inCloud, cloudAfterS, cleared, shownDone: opened && !stillUnticked, probe };
    rows.push(row);
    ok(`${what}: the tick registered in the app before the tab closed`, clicked && click.hit && probe?.ticked === true,
      J({ hit: click && click.hit, clickPointOn: click && click.at, probe, closedAfterMs }));
    ok(`${what}: …and was kept on the device at once (in the same click)`, probe?.journal === true || (mode === "online" && inCloudBefore));
    if (lockHeld !== null) ok(`${what}: …while unconfirmed, the page held its lock (so another tab leaves its change to it)`, lockHeld === true, J(lockHeld));
    ok(`${what}: kept on the device before reopening${mode === "online" ? " (or already in the cloud)" : ""}`, clicked && (keptTick || (mode === "online" && inCloudBefore)), J({ clicked, kept, inCloudBefore }));
    if (mode === "offline") ok(`${what}: …not in the cloud before reopening (it was offline)`, !inCloudBefore);
    ok(`${what}: reopened, the task shows as done`, row.shownDone);
    ok(`${what}: …it reaches the cloud`, inCloud, `${cloudAfterS} s after reopening`);
    ok(`${what}: …and is no longer kept on the device once the cloud confirmed it`, cleared);
  }
  await app.shot("after-attempts");

  console.log("\n[B2] Summary per timing");
  for (const label of ["offline, closed after 0 s", "offline, closed after 0.3 s", "offline, closed after 1 s", "offline, closed after 2.5 s", "online, closed after 0 s"]) {
    const sel = rows.filter((r) => r.what.endsWith(label));
    console.log(`  ${label.padEnd(30)} registered ${sel.filter((r) => r.probe?.ticked).length}/${sel.length}, kept and synced ${sel.filter((r) => r.inCloud && r.shownDone).length}/${sel.length}`);
  }
  const unexpected = exceptions.filter((x) => !/Failed to fetch|NetworkError|network|offline|ERR_INTERNET_DISCONNECTED|unavailable|Could not reach Cloud Firestore/i.test(x));
  ok("no unexpected exceptions (network errors while offline are expected)", unexpected.length === 0, unexpected.slice(0, 3).join(" | ") || `${exceptions.length} network-related`);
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
