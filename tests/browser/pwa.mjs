// Browser test of MyLifeHub as an installable app (PWA), against the Firebase emulators (no live
// project involved): manifest and icons, the service worker (what it keeps, that it never keeps
// account data), Chrome's installability check, the app in standalone mode, opening and working
// offline, updates after a new deployment, account switching, the install options and steps per
// device, and alarm notifications shown through the service worker.
//
// Builds the app three times with the real vite.config.ts (deployments P1, P2, P3: P2 and P3
// change the Tasks and Journal pages), serves them like Vercel does (files first, everything else
// gets index.html), and can make the server unreachable. Drives headless Chrome over the DevTools
// protocol with real mouse input. Run: npm run test:browser (inside `firebase emulators:exec`).
// Screenshots and the console log go to tests/.output/pwa/.
//
// Not covered here (needs real devices or OS changes): installing into the operating system and
// launching from an icon (headless Chrome has no install command), Android/iOS browsers themselves.
// Standalone mode and the phone browsers are emulated (display mode, user agent, touch, screen).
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
const PROJECT = PROJECT_DIR;
const OUT = join(OUTPUT_DIR, "pwa");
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
const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// ---------------------------------------------------------------- seed the accounts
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

const seedApp = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, "seed-pwa");
const seedAuth = getAuth(seedApp);
connectAuthEmulator(seedAuth, "http://127.0.0.1:9099", { disableWarnings: true });
const seedDb = getFirestore(seedApp);
connectFirestoreEmulator(seedDb, "127.0.0.1", 8085);
await warmUp(seedDb);
emu.setDb(seedDb);
const ACC = {
  A: { email: "pwa-pia@example.com", password: "pwa-pia-pw-1", name: "Pia", mark: "PIA" },
  B: { email: "pwa-bo@example.com", password: "pwa-bo-pw-1", name: "Bo", mark: "BOX" },
  N: { email: "pwa-nia@example.com", password: "pwa-nia-pw-1", name: "Nia", mark: "NIA" },
};
for (const [key, acc] of Object.entries(ACC)) {
  const user = (await createUserWithEmailAndPassword(seedAuth, acc.email, acc.password)).user;
  acc.uid = user.uid;
  acc.user = user;
  const state = mock.seedState();
  acc.state = state;
  const notify = key === "N";
  state.settings = { ...state.settings, name: acc.name, alarms: { ...state.settings.alarms, enabled: notify, soundEnabled: false, browserNotifications: notify } };
  state.events = []; state.reminders = []; state.bills = []; state.wishlist = [];
  const mk = (over) => ({ priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: nowIso(), dueDate: today, ...over });
  state.tasks = notify
    ? [mk({ id: "n-alarm", title: `${acc.mark} alarm task` })] // its time is set in the last step
    : [1, 2, 3].map((i) => mk({ id: `${key}-t${i}`, title: `${acc.mark} task ${i}` }));
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
  await sync.writeFullWorkspace(user.uid, state, false);
}
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`;
const cloudTaskDone = async (uid, id) =>
  (await (await fetch(`${FS}/users/${uid}/tasks/${id}`, { headers: { Authorization: "Bearer owner" } })).json()).fields?.completed?.booleanValue === true;
console.log("seeded accounts A, B, N");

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
const variantPlugin = (variant) => ({
  name: "test-deployment-variant",
  enforce: "pre",
  transform(code, id) {
    const file = id.replace(/\\/g, "/");
    if (variant !== "P1" && (file.endsWith("/src/pages/Tasks.tsx") || file.endsWith("/src/pages/Journal.tsx"))) {
      return `${code}\n(globalThis as Record<string, unknown>).__mlhTestBuild = ${J(variant)};\n`;
    }
  },
});
const TEST_ENV_DIR = join(OUTPUT_DIR, "vite-env");
mkdirSync(TEST_ENV_DIR, { recursive: true });
async function buildDeployment(name) {
  const outDir = join(OUT, "builds", name);
  await vite.build({
    configFile: join(PROJECT, "vite.config.ts"),
    root: PROJECT,
    envDir: TEST_ENV_DIR, // never the project's .env (real Firebase keys)
    logLevel: "error",
    plugins: [emuPlugin, variantPlugin(name)],
    build: { outDir, emptyOutDir: true },
  });
  const html = readFileSync(join(outDir, "index.html"), "utf8");
  const meta = /<meta name="mylifehub-build" content="([^"]+)"/.exec(html)?.[1] ?? null;
  const sw = readFileSync(join(outDir, "sw.js"), "utf8");
  const build = JSON.parse(/const BUILD = (\{.*\});/.exec(sw)?.[1] ?? "null");
  const chunk = (page) => build.shell.find((f) => new RegExp(`^/assets/${page}-[\\w-]+\\.js$`).test(f))?.slice(1);
  return { name, dir: outDir, meta, html, sw, build, chunk };
}

// ---------------------------------------------------------------- a server that behaves like Vercel
let plan = { root: null, down: false };
const requests = [];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const vercel = JSON.parse(readFileSync(join(PROJECT, "vercel.json"), "utf8"));
const headerFor = (path) => Object.fromEntries((vercel.headers.find((h) => h.source === path)?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));
const PORT = 5198;
const site = createServer((req, res) => {
  if (plan.down) return req.socket.destroy(); // unreachable, like a phone without a connection
  const url = new URL(req.url, "http://localhost");
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  requests.push({ at: Date.now(), path: url.pathname, root: plan.root, worker: req.headers["service-worker"] === "script" });
  let file = rel ? join(plan.root, rel) : null;
  if (!file || !existsSync(file) || statSync(file).isDirectory()) file = join(plan.root, "index.html"); // the SPA rewrite
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": "public, max-age=0, must-revalidate",
    ...headerFor(`/${rel}`), // vercel.json's own headers (version.json, sw.js, manifest)
  });
  createReadStream(file).pipe(res);
});
await new Promise((r) => site.listen(PORT, "127.0.0.1", r));
const APP = `http://localhost:${PORT}`;
const deploy = (b) => { plan = { ...plan, root: b.dir }; };

// ---------------------------------------------------------------- headless Chrome (one connection, many tabs)
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = join(OUT, "chrome-profile");
mkdirSync(profile, { recursive: true });
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const DBG = 9349;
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
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
    appendFileSync(logFile, `[${m.sessionId?.slice(0, 6)} console.error] ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}\n`);
  } else if (m.method === "Runtime.exceptionThrown") {
    const text = m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text;
    exceptions.push(text);
    appendFileSync(logFile, `[${m.sessionId?.slice(0, 6)} exception] ${text.slice(0, 400)}\n`);
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve) => {
  const n = ++msgId;
  const timer = setTimeout(() => { pending.delete(n); console.log(`  (browser did not answer ${method} within 30 s)`); resolve({ error: { message: `timeout: ${method}` } }); }, 30_000);
  pending.set(n, (m) => { clearTimeout(timer); resolve(m); });
  ws.send(JSON.stringify({ id: n, method, params, sessionId }));
});

/** A tab: its own session; `context` gives it separate storage (another device). */
async function openTab({ context, emulate } = {}) {
  const t = await send("Target.createTarget", { url: "about:blank", ...(context ? { browserContextId: context } : {}) });
  const targetId = t.result.targetId;
  const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
  const s = (method, params = {}) => send(method, params, sid);
  await s("Runtime.enable"); await s("Page.enable"); await s("Network.enable");
  if (emulate) await emulate(s);
  const ev = async (expression) => {
    const r = await s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  const tab = { targetId, sid, s, ev };
  tab.waitFor = async (expr, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if ((await ev(expr)) === true) return true; await sleep(200); }
    return false;
  };
  // A fresh load shows Home (the app always opens there); other pages are opened inside the app
  tab.go = async (path) => { await s("Page.navigate", { url: APP + path }); await sleep(400); const ready = await tab.waitFor(READY, 45000); return ready && (await continueToPage(path, ev)); };
  tab.shot = async (name) => { const r = await s("Page.captureScreenshot", { format: "png" }); if (r.result?.data) writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, "base64")); };
  /** Real mouse click at the element's centre (whatever is on top there gets it). */
  tab.click = async (target, scope = "document") => {
    const rect = await ev(`(() => {
      const t = ${J(target)};
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const el = t.startsWith("css:") ? [...(${scope}?.querySelectorAll(t.slice(4)) ?? [])].find(vis)
        : [...(${scope}?.querySelectorAll('button, a, [role=menuitem]') ?? [])].find(b => vis(b) && b.textContent.replace(/\\s+/g,' ').trim() === t && !b.disabled);
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!rect) return false;
    for (const type of ["mousePressed", "mouseReleased"]) await s("Input.dispatchMouseEvent", { type, x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    return true;
  };
  /**
   * Waits until the list row holding `elExpr` has finished its entrance animation (it slides up
   * 14 px as the list appears), using the Web Animations API: resolves when every animation on the
   * row has finished, or after `ms`. Pressing a row that is still moving can put the press and the
   * release on different spots, so the browser sends the click to the row instead of the checkbox.
   */
  tab.rowSettled = (elExpr, ms = 5000) => ev(`(async () => {
    const t0 = performance.now();
    const el = ${elExpr};
    const row = el?.closest('li') ?? el;
    if (!row) return { settled: false, why: 'no row' };
    const running = () => row.getAnimations({ subtree: true }).filter((a) => a.playState !== 'finished' && a.effect?.getComputedTiming().iterations !== Infinity);
    const anims = running();
    const done = await Promise.race([
      Promise.all(anims.map((a) => a.finished.catch(() => null))).then(() => true),
      new Promise((r) => setTimeout(() => r(false), ${ms})),
    ]);
    return { settled: done && running().length === 0, animations: anims.length, waitedMs: Math.round(performance.now() - t0) };
  })()`);
  tab.close = () => send("Target.closeTarget", { targetId });
  return tab;
}
/** Holds back Chrome's real install prompt (counting it), like a browser that has none. Simulated prompts pass. */
const PROMPT_GUARD = `window.__realPrompts = 0; addEventListener('beforeinstallprompt', (e) => { if (e.isTrusted) { window.__realPrompts++; e.stopImmediatePropagation(); } }, true);`;
/** Standalone display mode as the app sees it (headless Chrome can't run an installed app window). */
const STANDALONE_MODE = `(() => { const real = window.matchMedia.bind(window);
  const fake = (q, m) => ({ matches: m, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; } });
  window.matchMedia = (q) => (/display-mode/.test(q) ? fake(q, /standalone/.test(q)) : real(q)); })();`;
const READY = `!document.querySelector('[role=status].fixed img[alt=MyLifeHub]') && !!document.querySelector('main#main, #auth-email, [data-error-kind], [role=alert] h1')`;
const bodyHas = (text) => `document.body.innerText.includes(${J(text)})`;
const ALERT = `document.querySelector('[role=alertdialog]')`;
const MENU = `document.querySelector('[role=menu][aria-label=Account]')`;
const MODAL = `[...document.querySelectorAll('.modal')].at(-1)`;
const runningBuild = (tab) => tab.ev(`document.querySelector('meta[name="mylifehub-build"]')?.content ?? null`);
/** Offline: the device has no network (page) and the site can't be reached (service worker too). */
async function setOffline(tab, offline) {
  plan.down = offline;
  await tab.s("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
}
async function signIn(tab, acc) {
  await tab.go("/login");
  await tab.waitFor(`!!document.querySelector('#auth-email')`, 30000);
  await tab.ev(`(() => { const set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('#auth-email', ${J(acc.email)}); set('#auth-password', ${J(acc.password)}); document.querySelector('button[type=submit]').click(); return true; })()`);
  return tab.waitFor(`location.pathname === '/' && !!document.querySelector('main#main') && ${bodyHas("Today's tasks")}`, 45000);
}
async function logOut(tab) {
  await tab.ev("document.querySelector('.nav-avatar')?.click(), true");
  await sleep(500);
  await tab.click("Log out");
  await tab.waitFor(`!!${ALERT}`, 8000);
  await tab.click("Log Out", ALERT);
  return tab.waitFor("location.pathname === '/login' && !!document.querySelector('#auth-email')", 20000);
}
const openAccountMenu = async (tab) => { await tab.ev("document.querySelector('.nav-avatar')?.click(), true"); await sleep(500); };
const menuHasInstall = (tab) => tab.ev(`[...document.querySelectorAll('[role=menuitem]')].some(b => b.textContent.includes('Install MyLifeHub'))`);
const closeMenu = (tab) => tab.ev(`(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), document.body.click(), true)`);
/** Every response the service worker keeps, with the text of text files (for the privacy check). */
const CACHE_DUMP = `(async () => {
  const out = [];
  for (const name of await caches.keys()) {
    const c = await caches.open(name);
    for (const req of await c.keys()) {
      const res = await c.match(req);
      const type = res.headers.get('content-type') || '';
      const text = /javascript|css|html|json|manifest|text/.test(type) ? await res.clone().text() : '';
      out.push({ cache: name, url: req.url, type, text });
    }
  }
  return out;
})()`;
const appCaches = (tab) => tab.ev(`caches.keys().then(k => k.filter(n => n.startsWith('mylifehub-app-')).sort())`);
const swReady = (tab) => tab.waitFor(`!!navigator.serviceWorker.controller`, 30000);

let P1, P2, P3, tab, app;
try {
  // ======================================================== files
  console.log("\n[P0] Build output: manifest, icons, service worker");
  P1 = await buildDeployment("P1");
  P2 = await buildDeployment("P2");
  P3 = await buildDeployment("P3");
  ok("each build has its own ID, and its service worker carries it", new Set([P1.meta, P2.meta, P3.meta]).size === 3 && [P1, P2, P3].every((b) => b.build?.version === b.meta), `${P1.meta} ${P2.meta} ${P3.meta}`);
  ok("sw.js is valid JavaScript", (() => { try { new Function(P1.sw); return true; } catch { return false; } })());
  const shell = P1.build.shell;
  ok("kept with the app: the page, every code and style file, manifest and favicons", shell.includes("/index.html") && shell.includes("/manifest.webmanifest") && shell.filter((f) => /\.js$/.test(f)).length > 10 && shell.some((f) => f.endsWith(".css")) && shell.every((f) => existsSync(join(P1.dir, f))), `${shell.length} files`);
  ok("pictures are kept only when shown (not downloaded up front)", P1.build.media.length > 20 && P1.build.media.every((f) => /\.(png|jpe?g|svg|webp|gif)$/.test(f)) && !shell.some((f) => /\.(png)$/.test(f) && f.startsWith("/assets/")), `${P1.build.media.length} pictures`);
  ok("the worker only lists MyLifeHub's own public files (no other site, no version.json)", [...shell, ...P1.build.media].every((f) => f.startsWith("/") && !f.startsWith("//") && !/version\.json|sw\.js/.test(f)));
  const man = JSON.parse(readFileSync(join(P1.dir, "manifest.webmanifest"), "utf8"));
  ok("manifest: name and short name MyLifeHub, start and scope /, standalone", man.name === "MyLifeHub" && man.short_name === "MyLifeHub" && man.start_url === "/" && man.scope === "/" && man.id === "/" && man.display === "standalone");
  ok("manifest: colors match the app's light theme, portrait on phones (natural orientation)", man.theme_color === "#f4eff9" && man.background_color === "#f4eff9" && man.orientation === "natural");
  const pngSize = (f) => { const b = readFileSync(join(P1.dir, f)); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };
  const icons = man.icons.map((i) => ({ ...i, real: pngSize(i.src) }));
  ok("icons 192 and 512, normal and maskable, exist with the stated pixel sizes", ["any", "maskable"].every((p) => ["192x192", "512x512"].every((s) => icons.some((i) => i.purpose === p && i.sizes === s && i.real === s))), icons.map((i) => `${i.purpose}:${i.real}`).join(" "));
  ok("iPhone/iPad: home-screen icon (180x180), web-app tags and title", /apple-touch-icon" sizes="180x180"/.test(P1.html) && pngSize("icons/apple-touch-icon.png") === "180x180" && /apple-mobile-web-app-capable" content="yes"/.test(P1.html) && /apple-mobile-web-app-title" content="MyLifeHub"/.test(P1.html));
  ok("the page links the manifest and sets the theme color", /rel="manifest" href="\/manifest.webmanifest"/.test(P1.html) && /name="theme-color"/.test(P1.html));
  ok("vercel.json: sw.js and the manifest are always re-checked; version.json never cached", /no-cache/.test(headerFor("/sw.js")["cache-control"] ?? "") && /no-cache/.test(headerFor("/manifest.webmanifest")["cache-control"] ?? "") && /no-store/.test(headerFor("/version.json")["cache-control"] ?? ""));

  // ======================================================== first visit
  console.log("\n[P1] First visit: the worker installs and Chrome finds MyLifeHub installable");
  deploy(P1);
  tab = await openTab({ emulate: (s) => s("Page.addScriptToEvaluateOnNewDocument", { source: PROMPT_GUARD }) });
  await tab.go("/login");
  ok("the service worker takes control of the page", await swReady(tab));
  const keep1 = await tab.ev(`caches.open('mylifehub-app-${P1.meta}').then(c => c.keys()).then(k => k.map(r => new URL(r.url).pathname).sort())`);
  ok("it kept exactly this build's app files", Array.isArray(keep1) && shell.every((f) => keep1.includes(f)) && keep1.filter((p) => !shell.includes(p)).every((p) => p.startsWith("/__mylifehub/")), `${keep1?.length} entries`);
  const inst = await tab.s("Page.getInstallabilityErrors");
  ok("Chrome's own check: installable, no errors", Array.isArray(inst.result?.installabilityErrors) && inst.result.installabilityErrors.length === 0, J(inst.result?.installabilityErrors ?? inst.error));
  const am = await tab.s("Page.getAppManifest");
  ok("Chrome reads the manifest without errors", am.result && am.result.errors.length === 0 && /manifest\.webmanifest$/.test(am.result.url));
  await tab.shot("p1-login");

  // ======================================================== signed in, every module
  console.log("\n[P2] Signed in: every module and a dialog work under the service worker");
  ok("A signs in", await signIn(tab, ACC.A));
  const modules = ["/", "/tasks", "/money", "/plans", "/journal", "/settings"];
  const broken = [];
  for (const p of modules) {
    const loaded = await tab.go(p);
    if (!loaded || (await tab.ev(`!!document.querySelector('[data-error-kind]')`)) || !(await tab.ev(`!!document.querySelector('main#main')`))) broken.push(p);
  }
  ok("each page opens through the worker (a full load, then the page inside the app)", broken.length === 0, broken.join(" ") || modules.join(" "));
  await tab.go("/tasks");
  ok("A's own tasks are shown", await tab.waitFor(bodyHas("PIA task 1"), 10000));
  await tab.click("New task");
  const dialogOpen = await tab.waitFor(`!!document.querySelector('.modal')`, 5000);
  await tab.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
  ok("a dialog opens and closes (New task)", dialogOpen && (await tab.waitFor(`!document.querySelector('.modal')`, 5000)));

  // ======================================================== install options (desktop)
  console.log("\n[P3] Install options on a computer");
  ok("Chrome itself offers to install MyLifeHub (its real prompt event arrived)", await tab.waitFor(`window.__realPrompts >= 1`, 15000));
  await openAccountMenu(tab);
  ok("a browser without a prompt: the menu doesn't offer it", !(await menuHasInstall(tab)));
  await closeMenu(tab);
  await tab.go("/settings");
  ok("Settings › General has a \"MyLifeHub app\" card", await tab.waitFor(`!!document.querySelector('[data-install-section]') && ${bodyHas("MyLifeHub app")}`, 8000));
  await tab.click("How to install");
  ok("…whose steps point to the browser's install option", await tab.waitFor(`!!document.querySelector('[data-install-platform=desktop]') && ${bodyHas("Install MyLifeHub")}`, 5000));
  await tab.click("Got it");
  await tab.waitFor(`!document.querySelector('.modal')`, 4000);
  // Chrome's real prompt event can't be produced headless; this one behaves like it.
  const offerPrompt = (outcome) => tab.ev(`(() => { window.__prompted = 0; const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = async () => { window.__prompted++; }; e.userChoice = Promise.resolve({ outcome: ${J(outcome)}, platform: 'web' }); window.dispatchEvent(e); return e.defaultPrevented; })()`);
  ok("the browser's prompt (simulated) is kept for MyLifeHub's own button", (await offerPrompt("accepted")) === true);
  ok("Settings now shows \"Install MyLifeHub\"", await tab.waitFor(`[...document.querySelectorAll('[data-install-section] button')].some(b => b.textContent.includes('Install MyLifeHub'))`, 4000));
  await openAccountMenu(tab);
  ok("…and so does the account menu", await menuHasInstall(tab));
  await tab.click("Install MyLifeHub", MENU);
  ok("pressing it opens the browser's install prompt", await tab.waitFor(`window.__prompted === 1`, 4000));
  ok("after installing, the options disappear (Settings says it's installed)", await tab.waitFor(`${bodyHas("MyLifeHub is installed on this device")} && ![...document.querySelectorAll('[data-install-section] button')].some(b => b.textContent.includes('Install MyLifeHub'))`, 5000));
  await openAccountMenu(tab);
  ok("…and the menu doesn't offer it anymore", !(await menuHasInstall(tab)));
  await closeMenu(tab);
  await tab.ev(`(localStorage.removeItem('mylifehub:app-installed'), localStorage.removeItem('mylifehub:install-suggested'), true)`);
  await tab.go("/");
  await offerPrompt("dismissed");
  ok("the one-time suggestion appears after a little while", await tab.waitFor(`!!document.querySelector('#install-notice-title')`, 25000));
  await sleep(800);
  await tab.shot("p3-install-suggestion-desktop");
  await tab.click("Not now", `document.querySelector('#install-notice-title').closest('section')`);
  ok("\"Not now\" hides it", await tab.waitFor(`!document.querySelector('#install-notice-title')`, 3000));
  await tab.go("/");
  await offerPrompt("dismissed");
  await sleep(19_000);
  ok("…and it never asks again (after a reload, with the prompt available)", !(await tab.ev(`!!document.querySelector('#install-notice-title')`)));
  await tab.close();
  const real = await openTab();
  await real.go("/");
  await sleep(2000);
  await openAccountMenu(real);
  ok("with Chrome's real prompt reaching the app, the menu offers Install MyLifeHub", await real.waitFor(`[...document.querySelectorAll('[role=menuitem]')].some(b => b.textContent.includes('Install MyLifeHub'))`, 10000));
  await closeMenu(real);
  await real.close();

  // ======================================================== the installed app (standalone)
  console.log("\n[P4] As the installed app (standalone display mode, emulated)");
  const standalone = (s) => s("Page.addScriptToEvaluateOnNewDocument", { source: PROMPT_GUARD + STANDALONE_MODE });
  app = await openTab({ emulate: standalone });
  await app.go("/");
  ok("opens in standalone mode", (await app.ev(`matchMedia('(display-mode: standalone)').matches`)) === true);
  ok("the session carries over: A is signed in without signing in again", await app.waitFor(`location.pathname === '/' && !!document.querySelector('main#main') && ${bodyHas("Today's tasks")}`, 40000));
  await openAccountMenu(app);
  ok("no install option inside the installed app", !(await menuHasInstall(app)));
  await closeMenu(app);
  await app.go("/settings");
  ok("Settings says it's the installed app", await app.waitFor(bodyHas("You're using the installed MyLifeHub app."), 8000));
  const navBroken = [];
  for (const p of ["/tasks", "/money", "/plans", "/journal", "/"]) {
    await app.click(`css:aside.sidebar a.nav-item[href="${p}"]`);
    if (!(await app.waitFor(`location.pathname === ${J(p)} && !!document.querySelector('main#main') && !document.querySelector('[data-error-kind]')`, 15000))) navBroken.push(p);
  }
  ok("moving between modules with the app's own navigation (no browser bar needed)", navBroken.length === 0, navBroken.join(" "));
  await app.close();
  app = await openTab({ emulate: standalone });
  await app.go("/");
  ok("closing and opening the app again: still signed in", await app.waitFor(`!!document.querySelector('main#main') && ${bodyHas("Today's tasks")}`, 40000));
  // The installed app opened on a page's address (e.g. from history) still starts on Home
  await app.s("Page.navigate", { url: APP + "/money?tab=bills" });
  await sleep(400);
  ok("the installed app opened on another page's address starts on Home", await app.waitFor(`location.pathname === '/' && !!document.querySelector('main#main') && ${bodyHas("Today's tasks")}`, 40000));
  await app.shot("p4-standalone-home");

  // ======================================================== offline
  console.log("\n[P5] Offline");
  await app.go("/tasks");
  await app.waitFor(bodyHas("PIA task 1"), 10000);
  await setOffline(app, true);
  ok("going offline: the top bar says Offline", await app.waitFor(`[...document.querySelectorAll('.nav-sync')].some(e => e.textContent.includes('Offline'))`, 5000));
  ok("…and a message explains it", await app.waitFor(bodyHas("You're offline"), 5000));
  await sleep(800);
  await app.shot("p5-offline-open");
  ok("ticked \"PIA task 1\" while offline", await app.click(`css:[role=checkbox][aria-label=${J('Mark "PIA task 1" done')}]`));
  await sleep(1500);
  await app.click(`css:aside.sidebar a.nav-item[href="/journal"]`);
  ok("a page not opened yet in this window still opens offline (its code is kept)", await app.waitFor(`location.pathname === '/journal' && !!document.querySelector('main#main') && !document.querySelector('[data-error-kind]')`, 15000));
  await setOffline(app, false);
  ok("back online: says so", await app.waitFor(bodyHas("Back online"), 8000));
  let synced = false;
  for (let i = 0; i < 40 && !synced; i++) { synced = await cloudTaskDone(ACC.A.uid, "A-t1"); if (!synced) await sleep(500); }
  ok("the change made offline reached the cloud", synced);

  await app.go("/tasks");
  const task2Box = `document.querySelector(${J(`[role=checkbox][aria-label=${J('Mark "PIA task 2" done')}]`)})`;
  await app.waitFor(`!!${task2Box}`, 10000);
  await setOffline(app, true);
  await app.waitFor(bodyHas("You're offline"), 5000);
  // Press only once the row has stopped moving, as a person would (see rowSettled).
  const settled2 = await app.rowSettled(task2Box);
  console.log(`  (PIA task 2's row before the press: ${J(settled2)})`);
  // The tick must have registered (the task leaves the list) before the app is closed.
  const before2 = await app.ev(`(() => { const b = ${task2Box}; if (!b) return { box: false, path: location.pathname }; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { box: true, path: location.pathname, hit: !!at && (at === b || b.contains(at)), at: at ? at.tagName + "." + String(at.className).slice(0, 60) : null }; })()`);
  const ticked2 = (await app.click(`css:[role=checkbox][aria-label=${J('Mark "PIA task 2" done')}]`)) && (await app.waitFor(`!${task2Box}`, 3000));
  if (!ticked2) await app.shot("p5-tick2-not-registered");
  const after2 = ticked2 ? null : await app.ev(`import('/src/data/store.ts').then((m) => (m.getState().tasks.find((t) => t.id === 'A-t2') ?? {}).completed).catch(() => 'n/a')`);
  ok("ticked \"PIA task 2\" offline (the tick registered), then closed the app before reconnecting", ticked2, ticked2 ? "" : J({ before: before2, settled: settled2, completedInApp: after2 }));
  await sleep(2500);
  await app.close();
  await sleep(1000);
  plan.down = false;
  app = await openTab({ emulate: standalone });
  await app.go("/tasks");
  await app.waitFor(`!!document.querySelector('main#main')`, 40000);
  let kept = false;
  for (let i = 0; i < 40 && !kept; i++) { kept = await cloudTaskDone(ACC.A.uid, "A-t2"); if (!kept) await sleep(500); }
  ok("reopened online: the change made offline was kept and reached the cloud", kept);
  ok("…and shows as done", await app.waitFor(`!!document.querySelector(${J(`[role=checkbox][aria-label='Mark "PIA task 2" not done']`)}) || !${bodyHas("PIA task 2")}`, 10000));

  await setOffline(app, true);
  await app.s("Page.reload");
  await sleep(1500);
  ok("opening MyLifeHub offline: the app itself opens (not the browser's error page)", await app.waitFor(`location.origin === ${J(APP)} && !!document.querySelector('#root > *') && document.title === 'MyLifeHub'`, 20000));
  ok("…and says clearly that it's offline and needs a connection to open the account", await app.waitFor(`${bodyHas("You're offline")} && ${bodyHas("needs an internet connection to open your space")}`, 45000));
  await app.shot("p5-offline-launch");
  await setOffline(app, false);
  ok("back online: the account opens by itself (no button pressed)", await app.waitFor(`!!document.querySelector('main#main') && ${bodyHas("PIA task 3")}`, 45000));

  // ======================================================== updates with the service worker
  console.log("\n[P6] A new deployment while the app is open");
  ok("running P1", (await runningBuild(app)) === P1.meta);
  const oldJournal = P1.chunk("Journal");
  ok("P2 changes the Journal page's file (an open P1 window would miss it)", !!oldJournal && oldJournal !== P2.chunk("Journal"));
  await app.go("/");
  await app.waitFor(`!!document.querySelector('main#main')`, 30000);
  deploy(P2);
  const swapAt = Date.now();
  await app.ev(`(window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })), true)`);
  ok("the notice appears: \"MyLifeHub has been updated!\"", await app.waitFor(`!!document.querySelector('#update-notice-title')`, 10000));
  ok("the worker fetched P2's files in the background (P1's are kept too)", await app.waitFor(`caches.keys().then(k => k.includes('mylifehub-app-${P2.meta}') && k.includes('mylifehub-app-${P1.meta}'))`, 30000));
  await app.click(`css:aside.sidebar a.nav-item[href="/journal"]`);
  ok("the open P1 window still opens Journal (its old file comes from the kept copy)", await app.waitFor(`location.pathname === '/journal' && !!document.querySelector('main#main') && !document.querySelector('[data-error-kind]')`, 15000));
  ok("…without asking the server for the removed file", !requests.some((r) => r.at > swapAt && r.path === `/${oldJournal}`));
  await app.click("Reload MyLifeHub", `document.querySelector('#update-notice-title').closest('section')`);
  ok("Reload MyLifeHub brings P2 (and the notice is gone)", (await app.waitFor(`document.querySelector('meta[name="mylifehub-build"]')?.content === ${J(P2.meta)} && !!document.querySelector('main#main')`, 40000)) && !(await app.ev(`!!document.querySelector('#update-notice-title')`)));
  // The new worker downloads in the background but doesn't take over while MyLifeHub is open:
  // the open window keeps P1's worker, and the browser hands over once the window is closed.
  const regState = `navigator.serviceWorker.getRegistration().then(r => r && ({ installing: r.installing?.state ?? null, waiting: r.waiting?.state ?? null, active: r.active?.state ?? null, controlled: !!navigator.serviceWorker.controller }))`;
  const stamped = (b) => `caches.open('mylifehub-app-${b.meta}').then(c => c.match('/__mylifehub/installed-at')).then(r => !!r)`;
  const builtAs = (tab) => tab.ev(`({ build: document.querySelector('meta[name="mylifehub-build"]')?.content ?? null, title: document.title, href: location.href, text: document.body.innerText.slice(0, 100) })`);
  const p2Waiting = await app.waitFor(`Promise.all([${stamped(P2)}, ${regState}]).then(([s, r]) => s && !!r && !r.installing && r.waiting === 'installed' && r.active === 'activated' && r.controlled)`, 30000);
  ok("P2's worker downloaded P2 and waits; P1's stays in charge while MyLifeHub is open", p2Waiting, p2Waiting ? "" : J(await app.ev(`Promise.all([caches.keys(), ${stamped(P2)}, ${regState}])`)));
  await app.click(`css:aside.sidebar a.nav-item[href="/journal"]`);
  ok("the reloaded window works on P2 meanwhile (P2's own Journal page opens)", (await app.waitFor(`location.pathname === '/journal' && !!document.querySelector('main#main') && !document.querySelector('[data-error-kind]')`, 15000)) && (await app.ev(`performance.getEntriesByType('resource').some(e => new URL(e.name).pathname === ${J("/" + P2.chunk("Journal"))})`)) === true);
  await setOffline(app, true);
  await app.s("Page.reload");
  await sleep(1500);
  const offlineP1 = await app.waitFor(`document.querySelector('meta[name="mylifehub-build"]')?.content === ${J(P1.meta)} && document.title === 'MyLifeHub' && ${bodyHas("needs an internet connection to open your space")}`, 30000);
  ok("offline before MyLifeHub is closed: the complete previous version (P1) opens and explains it's offline", offlineP1, offlineP1 ? "" : J(await builtAs(app)));
  await setOffline(app, false);
  ok("back online: the account opens again", await app.waitFor(`!!document.querySelector('main#main')`, 45000));
  // Closing MyLifeHub (this is its only window): P2's worker takes over.
  await app.close();
  await sleep(1500);
  app = await openTab({ emulate: standalone });
  await app.go("/");
  const p2Active = await app.waitFor(`${regState}.then(r => !!r && !r.installing && !r.waiting && r.active === 'activated' && r.controlled)`, 30000);
  ok("after closing MyLifeHub, P2's worker has taken over (nothing waiting)", p2Active, p2Active ? "" : J(await app.ev(regState)));
  ok("…the reopened app runs P2, signed in", (await app.waitFor(`!!document.querySelector('main#main')`, 40000)) && (await runningBuild(app)) === P2.meta);
  await setOffline(app, true);
  await app.s("Page.reload");
  await sleep(1500);
  const offlineP2 = await app.waitFor(`document.querySelector('meta[name="mylifehub-build"]')?.content === ${J(P2.meta)}`, 20000);
  ok("offline after reopening, the kept app is P2 (never an older one)", offlineP2, offlineP2 ? "" : J(await builtAs(app)));
  await setOffline(app, false);
  await app.waitFor(`!!document.querySelector('main#main')`, 45000);
  deploy(P3);
  await app.s("Page.reload");
  ok("opening the app online always gets the deployed version (P3)", await app.waitFor(`document.querySelector('meta[name="mylifehub-build"]')?.content === ${J(P3.meta)} && !!document.querySelector('main#main')`, 40000));
  const p3Waiting = await app.waitFor(`Promise.all([${stamped(P3)}, ${regState}]).then(([s, r]) => s && !!r && r.waiting === 'installed' && r.active === 'activated')`, 30000);
  ok("P3's worker downloads in the background and waits while MyLifeHub is open", p3Waiting, p3Waiting ? "" : J(await app.ev(`Promise.all([caches.keys(), ${stamped(P3)}, ${regState}])`)));
  await app.close();
  await sleep(1500);
  app = await openTab({ emulate: standalone });
  await app.go("/");
  const p3Kept = await app.waitFor(`Promise.all([caches.keys(), ${regState}]).then(([k, r]) => { const a = k.filter(n => n.startsWith('mylifehub-app-')).sort(); return a.length === 2 && a.includes('mylifehub-app-${P3.meta}') && a.includes('mylifehub-app-${P2.meta}') && !!r && !r.waiting && r.active === 'activated'; })`, 30000);
  ok("after closing and reopening, P3 has taken over and only P3 and P2 are kept (older copies removed)", p3Kept, J(await appCaches(app)));
  ok("…the reopened app runs P3, signed in", (await app.waitFor(`!!document.querySelector('main#main')`, 40000)) && (await runningBuild(app)) === P3.meta);

  // ======================================================== account switching and what's kept
  console.log("\n[P7] Switching accounts in the app; what the worker keeps");
  ok("A logs out", await logOut(app));
  ok("B signs in", await signIn(app, ACC.B));
  await app.go("/tasks");
  ok("B sees B's tasks and nothing of A", (await app.waitFor(bodyHas("BOX task 1"), 10000)) && !(await app.ev(bodyHas("PIA"))));
  // The signed-in account's real tokens, as Firebase keeps them in this browser.
  const tokens = await app.ev(`new Promise((resolve) => { const r = indexedDB.open('firebaseLocalStorageDb'); r.onerror = () => resolve([]);
    r.onsuccess = () => { try { const q = r.result.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();
      q.onsuccess = () => resolve(q.result.flatMap(x => [x.value?.stsTokenManager?.accessToken, x.value?.stsTokenManager?.refreshToken]).filter(Boolean)); q.onerror = () => resolve([]); } catch { resolve([]); } }; })`);
  ok("(B's sign-in tokens found, to look for them)", Array.isArray(tokens) && tokens.length >= 2, `${tokens?.length ?? 0} tokens`);
  const dump = await app.ev(CACHE_DUMP);
  const urls = (dump ?? []).map((d) => new URL(d.url));
  ok("everything the worker keeps is MyLifeHub's own public files", urls.length > 0 && urls.every((u) => u.origin === APP && /^\/(index\.html|manifest\.webmanifest|assets\/[\w.-]+|icons\/[\w.-]+|__mylifehub\/installed-at)$/.test(u.pathname)), `${urls.length} entries`);
  ok("nothing from Firebase, sign-in or version.json is kept", !urls.some((u) => /firestore|identitytoolkit|securetoken|googleapis|version\.json|9099|8085/.test(u.href)));
  const secrets = [ACC.A.uid, ACC.B.uid, ACC.A.email, ACC.B.email, ACC.A.password, ACC.B.password, "PIA task", "BOX task", ...(tokens ?? [])];
  const leaks = (dump ?? []).filter((d) => secrets.some((s) => d.text.includes(s))).map((d) => d.url);
  ok("no kept file contains an account's ID, email, password, records or tokens", leaks.length === 0, leaks.join(" "));
  ok("the kept page is the same for everyone (byte-identical to the deployed index.html)", (dump ?? []).filter((d) => d.url.endsWith("/index.html")).every((d) => d.text === readFileSync(join(d.cache.includes(P3.meta) ? P3.dir : P2.dir, "index.html"), "utf8")));
  ok("B logs out", await logOut(app));
  await app.close();

  // ======================================================== phones and tablets (emulated), separate devices
  console.log("\n[P8] Install steps on phones and tablets (emulated devices, each with its own storage)");
  const device = (ua, width, height, touch, noPrompt = true) => async (s) => {
    if (noPrompt) await s("Page.addScriptToEvaluateOnNewDocument", { source: PROMPT_GUARD });
    await s("Emulation.setUserAgentOverride", { userAgent: ua });
    await s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 900 });
    if (touch) await s("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  };
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
  const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15";
  const ANDROID_FF = "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0";
  const ANDROID_TAB = "Mozilla/5.0 (Linux; Android 16; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
  const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0";
  const newDevice = async (emulate) => openTab({ context: (await send("Target.createBrowserContext", { disposeOnDetach: true })).result.browserContextId, emulate });

  const phone = await newDevice(device(IPHONE, 390, 844, true));
  ok("iPhone: B signs in", await signIn(phone, ACC.B));
  ok("iPhone: the one-time suggestion appears (Safari has no prompt)", await phone.waitFor(`!!document.querySelector('#install-notice-title')`, 25000));
  await phone.shot("p8-iphone-suggestion");
  await phone.click("Show me how");
  ok("iPhone: steps are Share › Add to Home Screen, with nothing from Android", await phone.waitFor(`!!document.querySelector('[data-install-platform=ios]') && ${MODAL}.innerText.includes('Add to Home Screen') && ${MODAL}.innerText.includes('Share') && !${MODAL}.innerText.includes('Install app') && !${MODAL}.innerText.includes('⋮')`, 5000));
  await sleep(800); // after the sheet has slid in
  await phone.shot("p8-iphone-steps");
  const fits = await phone.ev(`(() => { const m = ${MODAL}; const r = m.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; })()`);
  ok("iPhone: the steps fit the screen", fits === true);
  await phone.click("Got it");
  await phone.go("/");
  await sleep(19_000);
  ok("iPhone: not suggested a second time", !(await phone.ev(`!!document.querySelector('#install-notice-title')`)));
  await openAccountMenu(phone);
  ok("iPhone: the account menu still offers the steps", await menuHasInstall(phone));
  await closeMenu(phone);
  await phone.close();

  const ipad = await newDevice(device(IPAD, 1024, 1366, true));
  ok("iPad (presents itself as a Mac): B signs in", await signIn(ipad, ACC.B));
  await openAccountMenu(ipad);
  await ipad.click("Install MyLifeHub", MENU);
  ok("iPad: gets the iPhone/iPad steps, not the Mac's", await ipad.waitFor(`!!document.querySelector('[data-install-platform=ios]')`, 5000));
  await ipad.close();

  const tablet = await newDevice(device(ANDROID_TAB, 800, 1280, true, false));
  ok("Android tablet: B signs in, layout fits", (await signIn(tablet, ACC.B)) && (await tablet.ev(`document.documentElement.scrollWidth <= innerWidth`)));
  await tablet.shot("p8-android-tablet");
  await tablet.close();

  const androidFf = await newDevice(device(ANDROID_FF, 412, 915, true));
  ok("Android without a prompt (Firefox): B signs in", await signIn(androidFf, ACC.B));
  await openAccountMenu(androidFf);
  await androidFf.click("Install MyLifeHub", MENU);
  ok("Android: steps use the browser menu (Install app / Add to Home screen), nothing from iPhone", await androidFf.waitFor(`!!document.querySelector('[data-install-platform=android]') && ${MODAL}.innerText.includes('Install app') && !${MODAL}.innerText.includes('Share')`, 5000));
  await androidFf.close();

  const ff = await newDevice(device(FIREFOX, 1366, 900, false));
  ok("Firefox on a computer: B signs in", await signIn(ff, ACC.B));
  await openAccountMenu(ff);
  ok("Firefox: no install option in the menu (it can't install apps)", !(await menuHasInstall(ff)));
  await closeMenu(ff);
  await ff.go("/settings");
  await ff.waitFor(`!!document.querySelector('[data-install-section]')`, 10000);
  await ff.click("About installing");
  ok("Firefox: Settings explains it and suggests Chrome, Edge or Safari", await ff.waitFor(`!!document.querySelector('[data-install-platform=unsupported]') && ${MODAL}.innerText.includes("can't install apps")`, 5000));
  await ff.close();

  // ======================================================== alarm notifications through the worker
  console.log("\n[P9] Alarm notifications through the service worker");
  await send("Browser.grantPermissions", { permissions: ["notifications"], origin: APP });
  const alarmAt = new Date(Date.now() + 75_000);
  alarmAt.setSeconds(0, 0);
  if (alarmAt.getTime() - Date.now() < 45_000) alarmAt.setMinutes(alarmAt.getMinutes() + 1);
  ACC.N.state.tasks = ACC.N.state.tasks.map((t) => ({ ...t, dueTime: hhmm(alarmAt) }));
  await sync.writeFullWorkspace(ACC.N.uid, ACC.N.state, false);
  const n = await openTab({ emulate: standalone });
  ok(`N signs in (alarm at ${hhmm(alarmAt)}, browser notifications on)`, await signIn(n, ACC.N));
  const wait = alarmAt.getTime() - Date.now() + 20_000;
  if (wait > 0) await sleep(wait);
  const shown = await n.ev(`navigator.serviceWorker.ready.then(r => r.getNotifications()).then(list => list.map(x => x.title + ' | ' + (x.icon || '')))`);
  ok("N's alarm notification was shown by the service worker (the way Android needs)", Array.isArray(shown) && shown.some((t) => t.includes("NIA alarm task")), J(shown));
  ok("…with the MyLifeHub icon", Array.isArray(shown) && shown.some((t) => t.includes("/icons/icon-192.png")));
  await n.shot("p9-alarm");
  await n.close();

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
