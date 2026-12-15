// Browser test of how things look, against the Firebase emulators (no live project involved):
//  - filled (primary), delete and tinted buttons, the navbar's New button and a picked time read at
//    4.5:1 or more on all six themes, light and dark, at rest, hovered, pressed and focused; disabled
//    buttons fade and keep their colours;
//  - the Journal's "Last two weeks" calendar keeps square day cells with small day letters on a
//    computer, a tablet and a phone.
// Seeds a test account with the app's own sync code, serves the app with Vite (Firebase pointed at
// the emulators) and drives headless Chrome. Run: npm run test:browser (inside
// `firebase emulators:exec`). Screenshots and the console log go to tests/.output/appearance/.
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
const OUT = join(OUTPUT_DIR, "appearance");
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
const { PRESETS } = await src("theme/presets.ts");

const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, "seed");
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = getFirestore(app);
connectFirestoreEmulator(db, "127.0.0.1", 8085);
await warmUp(db);
emu.setDb(db);
const EMAIL = "look-tester@example.com", PASSWORD = "look-password-1";
const user = (await createUserWithEmailAndPassword(auth, EMAIL, PASSWORD)).user;

const today = date.todayISO();
const nowIso = () => new Date().toISOString();
const seed = mock.seedState();
// The sample journal has entries with a mood; one without a mood shows as a dot in the calendar
seed.notes = [...seed.notes, { id: "n-look-plain", kind: "journal", title: "Plain day", body: "Nothing much.", tags: [], pinned: false, color: "mint", date: date.addDays(today, -3), createdAt: nowIso(), updatedAt: nowIso() }];
seed.settings = { ...seed.settings, name: "Tester" };
// No sample events: one at 10:00 today would open a "Missed reminder" dialog over the page
seed.events = [];
await sync.syncUserProfile(user);
const done = { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() };
await sync.saveUserOnboarding(user, done);
await sync.writeFullWorkspace(user.uid, seed, false);
const moodDays = seed.notes.filter((n) => n.kind === "journal" && n.mood && n.date > date.addDays(today, -14) && n.date <= today).map((n) => n.date);
console.log("seeded", seed.notes.filter((n) => n.kind === "journal").length, "journal entries,", moodDays.length, "with a mood in the last two weeks");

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
const PORT = 5194;
const TEST_ENV_DIR = join(OUTPUT_DIR, "vite-env");
mkdirSync(TEST_ENV_DIR, { recursive: true });
const server = await vite.createServer({
  configFile: false,
  // An empty folder: the project's .env (real Firebase keys) is never loaded into the test page.
  envDir: TEST_ENV_DIR,
  root: PROJECT,
  // The same shared test cache as the other browser suites, so Vite never rebuilds it mid-test.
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
const DBG = 9344;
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
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Network.loadingFailed" && !m.params.canceled) appendFileSync(logFile, `[request failed] ${m.params.errorText}\n`);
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
const J = JSON.stringify;
const shot = async (name, clip) => {
  const r = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  if (r.result?.data) writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, "base64"));
};
// Opens a page inside the app (no reload), the way the app's own links do
const go = async (path) => {
  await ev(`(history.pushState(null, "", ${J(path)}), dispatchEvent(new PopStateEvent("popstate")), true)`);
  const arrived = await waitFor(`location.pathname === ${J(path.split("?")[0])} && !document.querySelector('.page-skeleton') && !!document.querySelector('main#main')`, 20000);
  await sleep(900);
  return arrived;
};
const setVal = (sel, v) => ev(`(() => { const el = document.querySelector(${J(sel)}); if (!el) return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${J(v)});
  el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
/** Browser stalls before the first test step (while the dev server compiles the app) */
let startupTimeouts = 0;
const DEVICES = {
  computer: { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2, mobile: true },
  phone: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
};
const useDevice = async (name) => { await send("Emulation.setDeviceMetricsOverride", DEVICES[name]); await sleep(900); };

// In-page helpers: what an element's text colour measures against everything painted behind it
// (its own and its ancestors' backgrounds and gradient stops, over either page colour), worst case.
function inkHelpers() {
  const P = (c) => {
    if (!c) return null;
    let m = /rgba?\(([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    m = /color\(srgb ([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1]; }
    return null;
  };
  const over = (a, b) => { const al = a[3]; return [a[0] * al + b[0] * (1 - al), a[1] * al + b[1] * (1 - al), a[2] * al + b[2] * (1 - al), 1]; };
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const probe = (v) => { const s = document.createElement("span"); s.style.color = v; document.body.appendChild(s); const c = getComputedStyle(s).color; s.remove(); return c; };
  const grads = (img) => (img && img !== "none" ? img.match(/rgba?\([^)]*\)|color\(srgb[^)]*\)/g) || [] : []).map(P).filter(Boolean);
  const contrast = (el) => {
    const chain = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) chain.push(e);
    let worst = Infinity;
    for (const page of [P(probe("var(--c-bg1)")), P(probe("var(--c-bg2)"))]) {
      let bases = [page];
      for (const e of chain.slice().reverse()) {
        const cs = getComputedStyle(e);
        const c = P(cs.backgroundColor);
        const g = grads(cs.backgroundImage);
        if (c && c[3] > 0) bases = bases.map((b) => over(c, b));
        if (g.length) bases = bases.flatMap((b) => g.map((x) => over(x, b)));
      }
      const t = P(getComputedStyle(el).color);
      for (const b of bases) worst = Math.min(worst, ratio(over(t, b), b));
    }
    return Math.round(worst * 100) / 100;
  };
  const state = (el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, bg: cs.backgroundColor, img: cs.backgroundImage, opacity: cs.opacity, transform: cs.transform, outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`, contrast: contrast(el) };
  };
  window.__ink = { probe, contrast, state };
  return true;
}

await send("Runtime.enable");
await send("Page.enable");
await send("Network.enable");
await send("DOM.enable");
await send("CSS.enable");
await useDevice("computer");

// Warm-up: load the app and wait until the page stays put (a first run may make Vite optimise its
// dependencies and reload the page once).
for (let round = 1; round <= 6; round++) {
  await send("Page.navigate", { url: APP + "/login" });
  await waitFor(`!!document.querySelector('#auth-email')`, 120000);
  await ev(`(window.__warmRound = ${round}, true)`);
  await sleep(4000);
  if ((await ev("window.__warmRound")) === round && (await ev(`!!document.querySelector('#auth-email')`)) === true) break;
  console.log(`  (dev server reloaded the page during warm-up, round ${round})`);
}

// Forces :hover, :active or :focus-visible on an element, as DevTools does
const force = async (selector, classes) => {
  await send("DOM.getDocument", { depth: 0 });
  const r = await send("Runtime.evaluate", { expression: `document.querySelector(${J(selector)})` });
  const node = await send("DOM.requestNode", { objectId: r.result?.result?.objectId });
  if (!node.result?.nodeId) return false;
  await send("CSS.forcePseudoState", { nodeId: node.result.nodeId, forcedPseudoClasses: classes });
  // Recalculate styles now, so transitions start here rather than whenever the next frame is drawn
  await ev(`void getComputedStyle(document.querySelector(${J(selector)})).transform`);
  await sleep(450);
  return true;
};
const stateOf = (selector) => ev(`__ink.state(document.querySelector(${J(selector)}))`);

const THEMES = ["dreamy-blossom", "mint-garden", "cloudy-sky", "peach-sorbet", "lavender-haze", "cozy-latte"];
// Switches theme and mode, and waits until the theme's colours have finished cross-fading
const useTheme = async (id, mode) => {
  await ev(`import('/src/data/store.ts').then((m) => { m.setState((s) => ({ ...s, settings: { ...s.settings, mode: ${J(mode)} } })); m.setActiveTheme(${J(id)}); return true; })`);
  const expected = await ev(`Promise.all([import('/src/theme/applyTheme.ts'), import('/src/theme/presets.ts')]).then(([a, p]) => a.themeVars(p.PRESETS.find((t) => t.id === ${J(id)}), ${J(mode)}))`);
  const keys = ["--c-button-face", "--c-button-ink", "--btn-hover-b", "--c-primary", "--c-bg1"];
  const settled = await waitFor(`(${J(keys)}).every((k) => __ink.probe('var(' + k + ')') === __ink.probe(${J(expected)}[k])) && document.documentElement.dataset.mode === ${J(mode)}`, 8000);
  await sleep(250);
  return { settled, expected };
};

const SAMPLES = `<div id="__look" class="glass panel-pad" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
  <button class="btn btn-primary" id="s-primary">Save goal</button>
  <button class="btn btn-danger" id="s-danger">Delete</button>
  <button class="btn btn-tint" id="s-tint">More</button>
  <button class="btn btn-primary" id="s-primary-d" disabled>Save goal</button>
  <button class="btn btn-danger" id="s-danger-d" disabled>Delete</button>
  <button class="btn btn-tint" id="s-tint-d" disabled>More</button>
  <div class="time-opt" role="option" aria-selected="true" id="s-time">9:30</div>
</div>`;

try {
  // ------------------------------------------------------------ sign in
  startupTimeouts = cdpTimeouts;
  console.log("\n[L1] Sign in");
  await setVal("#auth-email", EMAIL);
  await setVal("#auth-password", PASSWORD);
  await ev(`document.querySelector('button[type=submit]').click(), true`);
  ok("signed in to the emulator account and reached Home", await waitFor(`location.pathname === '/' && !!document.querySelector('main#main') && !document.querySelector('.app-splash')`, 45000));
  await continueToPage("/", ev);
  await ev(`(${inkHelpers.toString()})()`);
  // Close any reminder or alarm window that came due before the test started, with its own button
  // (Dismiss…, or Stop Alarm), so nothing covers the page. Alarms stay on: at some times of day a
  // seeded task's alarm or advance alarm is already showing (e.g. 9-10 PM, for a task due at 10 PM).
  // The app's own test alarm (as Settings › Test active alarm opens it) is opened first, so this
  // path runs on every run, not only at those times.
  await ev(`(window.dispatchEvent(new CustomEvent("daydream:test-alarm", { detail: { mode: "active" } })), true)`);
  const testAlarmShown = await waitFor(`!!document.querySelector('[role=dialog][aria-labelledby=alarm-modal-title]')`, 5000);
  let closedWindows = 0;
  for (let i = 0; i < 6; i++) {
    const closed = await ev(`(() => { const d = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].find((x) => /Missed reminder|Reminder|alarm/i.test(x.innerText)); const b = d && [...d.querySelectorAll('button')].find((x) => /^(Dismiss|Stop Alarm)/.test(x.textContent.trim())); b?.click(); return !!b; })()`);
    if (!closed) break;
    closedWindows++;
    await sleep(700);
  }
  ok("an alarm window open at sign-in closes with its own button (the app's test alarm, and any that came due)", testAlarmShown && closedWindows >= 1, `closed ${closedWindows}`);
  ok("nothing covers the page (no dialog open)", await waitFor(`!document.querySelector('[role=dialog], [role=alertdialog]')`, 5000));
  await ev(`import('/src/data/store.ts').then((m) => { m.setState((s) => ({ ...s, settings: { ...s.settings, motion: "lively" } })); return true; })`);

  // ------------------------------------------------------------ buttons
  console.log("\n[L2] Button text on every theme, light and dark, in every state");
  await go("/tasks");
  const rows = [];
  const applied = new Set();
  for (const theme of THEMES) {
    for (const mode of ["light", "dark"]) {
      const { settled, expected } = await useTheme(theme, mode);
      if (!settled) console.log(`  (${theme} ${mode}: colours had not settled after 8 s)`);
      applied.add(await ev(`__ink.probe('var(--c-button)')`));
      await ev(`(document.getElementById('__look')?.remove(), document.querySelector('main').insertAdjacentHTML('afterbegin', ${J(SAMPLES)}), document.getElementById('__look').scrollIntoView({ block: 'center' }), true)`);
      await sleep(350);
      const ink = await ev(`({ primary: __ink.probe('var(--c-button-ink)'), danger: __ink.probe('var(--c-danger-ink)'), tint: __ink.probe('color-mix(in srgb, var(--c-primary) 40%, var(--c-text))'), ring: __ink.probe('var(--c-primary)') })`);
      for (const kind of ["primary", "danger", "tint"]) {
        const sel = `#s-${kind}`;
        const rest = await stateOf(sel);
        await force(sel, ["hover"]); const hover = await stateOf(sel);
        await force(sel, ["hover", "active"]);
        // The shrink is a 160 ms transition: wait for it to finish (at most 2 s) before reading
        await waitFor(`/^matrix\\(0\\.96, 0, 0, 0\\.96/.test(getComputedStyle(document.querySelector(${J(sel)})).transform)`, 2000);
        const pressed = await stateOf(sel);
        await force(sel, ["focus", "focus-visible"]); const focus = await stateOf(sel);
        await force(sel, []);
        const dsel = `#s-${kind}-d`;
        const dis = await stateOf(dsel);
        await force(dsel, ["hover"]); const disHover = await stateOf(dsel); await force(dsel, []);
        rows.push({ theme, mode, kind, ink: ink[kind], ring: ink.ring, settled, rest, hover, pressed, focus, dis, disHover });
      }
      // The navbar's New button (solid face) and a picked time in the time picker
      const nav = await stateOf(".nav-new");
      await force(".nav-new", ["hover"]); const navHover = await stateOf(".nav-new"); await force(".nav-new", []);
      const time = await stateOf("#s-time");
      rows.push({ theme, mode, kind: "New button", ink: ink.primary, settled, rest: nav, hover: navHover });
      rows.push({ theme, mode, kind: "picked time", ink: ink.primary, settled, rest: time });
      // Screenshot clips are in page coordinates (the viewport's position plus the scroll offset)
      const box = await ev(`(() => { const r = document.getElementById('__look').getBoundingClientRect(); return { x: Math.max(0, r.x + scrollX - 8), y: Math.max(0, r.y + scrollY - 8), width: r.width + 16, height: r.height + 16 }; })()`);
      await shot(`buttons-${theme}-${mode}`, box);
      if (theme === "dreamy-blossom") await shot(`page-${mode}`);
      await ev(`(document.getElementById('__look')?.remove(), true)`);
      void expected;
    }
  }
  ok("all 6 themes were really applied, light and dark (each with its own button colour)", applied.size >= 12 && rows.every((r) => r.settled), `${applied.size} button colours`);
  const fmt = (r, s) => `${r.theme}/${r.mode}/${r.kind} ${s}`;
  console.log("  contrast · theme · mode: primary rest/hover/pressed/focus · delete · tinted · New button rest/hover · picked time");
  for (const theme of THEMES) for (const mode of ["light", "dark"]) {
    const g = (k) => rows.find((r) => r.theme === theme && r.mode === mode && r.kind === k);
    const p = g("primary"), d = g("danger"), t = g("tint"), n = g("New button"), tm = g("picked time");
    console.log(`    ${theme} · ${mode}: ${p.rest.contrast}/${p.hover.contrast}/${p.pressed.contrast}/${p.focus.contrast} · ${d.rest.contrast}/${d.hover.contrast} · ${t.rest.contrast}/${t.hover.contrast} · ${n.rest.contrast}/${n.hover.contrast} · ${tm.rest.contrast}`);
  }
  const btns = rows.filter((r) => ["primary", "danger", "tint"].includes(r.kind));
  for (const kind of ["primary", "danger", "tint"]) {
    const name = { primary: "filled (primary)", danger: "delete", tint: "tinted" }[kind];
    const these = btns.filter((r) => r.kind === kind);
    const low = these.flatMap((r) => ["rest", "hover", "pressed", "focus"].filter((s) => !(r[s].contrast >= 4.5)).map((s) => fmt(r, `${s} ${r[s].contrast}`)));
    ok(`${name} buttons: 4.5:1 or more at rest, hovered, pressed and focused (6 themes × light and dark)`, these.length === 12 && low.length === 0, low.slice(0, 6).join("; "));
  }
  const wrongInk = btns.filter((r) => ["rest", "hover", "pressed", "focus"].some((s) => r[s].color !== r.ink));
  ok("every state keeps the button's own text colour", wrongInk.length === 0, J(wrongInk.slice(0, 3).map((r) => fmt(r, r.rest.color + " vs " + r.ink))));
  const noHover = btns.filter((r) => r.hover.bg === r.rest.bg && r.hover.img === r.rest.img);
  ok("hovering changes each button's background", noHover.length === 0, noHover.slice(0, 4).map((r) => fmt(r, "")).join("; "));
  const notPressed = btns.filter((r) => !/^matrix\(0\.96, 0, 0, 0\.96/.test(r.pressed.transform));
  ok("pressing shrinks the button slightly", notPressed.length === 0, notPressed.slice(0, 3).map((r) => fmt(r, r.pressed.transform)).join("; "));
  const noRing = btns.filter((r) => !(r.focus.outline.startsWith("solid 2px") && r.focus.outline.endsWith(r.ring)));
  ok("keyboard focus shows the 2px focus ring in the theme colour", noRing.length === 0, noRing.slice(0, 3).map((r) => fmt(r, r.focus.outline)).join("; "));
  const badDis = btns.filter((r) => !(r.dis.opacity === "0.5" && r.dis.color === r.rest.color && r.dis.bg === r.rest.bg && r.dis.img === r.rest.img && r.disHover.bg === r.dis.bg && r.disHover.img === r.dis.img));
  ok("disabled buttons fade to half, keep their colours and don't react to hovering", badDis.length === 0, J(badDis.slice(0, 2).map((r) => fmt(r, `${r.dis.opacity} ${r.dis.color}`))));
  const disLow = btns.filter((r) => r.dis.contrast < 4.5);
  console.log(`  NOTE: disabled buttons are faded on purpose (WCAG exempts inactive controls); before fading their text measures ${Math.min(...btns.map((r) => r.dis.contrast))}:1 at the lowest${disLow.length ? "" : ", 4.5:1 or more everywhere"}.`);
  const navRows = rows.filter((r) => r.kind === "New button");
  const navLow = navRows.flatMap((r) => ["rest", "hover"].filter((s) => !(r[s].contrast >= 4.5) || r[s].color !== r.ink).map((s) => fmt(r, `${s} ${r[s].contrast} ${r[s].color}`)));
  ok("the navbar's New button: the button text colour, 4.5:1 or more at rest and hovered", navRows.length === 12 && navLow.length === 0, navLow.slice(0, 4).join("; "));
  const timeRows = rows.filter((r) => r.kind === "picked time");
  const timeLow = timeRows.filter((r) => !(r.rest.contrast >= 4.5) || r.rest.color !== r.ink);
  ok("a picked time in the time picker: 4.5:1 or more", timeRows.length === 12 && timeLow.length === 0, timeLow.slice(0, 4).map((r) => fmt(r, r.rest.contrast)).join("; "));
  // Each theme keeps its look: light mode keeps the text colour every theme had; dark mode keeps
  // white wherever that is readable with a small change (logic tests check the exact rule)
  const darkWhite = THEMES.filter((t) => rows.find((r) => r.theme === t && r.mode === "dark" && r.kind === "primary").ink === "rgb(255, 255, 255)");
  ok("dark mode: Dreamy Blossom, Lavender Haze and Cozy Latte keep white text on filled buttons", J(darkWhite) === J(["dreamy-blossom", "lavender-haze", "cozy-latte"]), J(darkWhite));

  // ------------------------------------------------------------ Journal calendar
  console.log("\n[L3] Journal calendar: square day cells with small day letters");
  await useTheme("dreamy-blossom", "light");
  const CAL = `[...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent.trim() === 'Last two weeks')`;
  for (const device of ["computer", "tablet", "phone"]) {
    await useDevice(device);
    await go("/journal");
    await waitFor(`!!${CAL} && ${CAL}.querySelectorAll('button').length === 14`, 10000);
    await ev(`(${CAL}.scrollIntoView({ block: 'center' }), true)`);
    await sleep(500);
    const cells = await ev(`(() => [...${CAL}.querySelectorAll('.grid > button')].map((b) => {
      const r = b.getBoundingClientRect();
      const [mark, label] = b.children;
      const m = mark.getBoundingClientRect(), l = label.getBoundingClientRect();
      const inside = (x) => x.left >= r.left - 0.5 && x.right <= r.right + 0.5 && x.top >= r.top - 0.5 && x.bottom <= r.bottom + 0.5;
      return { w: r.width, h: r.height, face: !!mark.querySelector('svg'), markW: m.width, markH: m.height, letters: label.textContent, fs: parseFloat(getComputedStyle(label).fontSize), fits: inside(m) && inside(l), label: b.getAttribute('aria-label') };
    }))()`);
    const list = Array.isArray(cells) ? cells : [];
    const r1 = (x) => Math.round(x * 10) / 10;
    const faces = list.filter((c) => c.face);
    console.log(`  ${device}: cells ${r1(list[0]?.w)}×${r1(list[0]?.h)} px, day letters ${r1(list[0]?.fs ?? 0)} px, mood faces ${faces.map((c) => r1(c.markW)).join("/") || "none"} px`);
    ok(`${device}: 14 day cells, every one square`, list.length === 14 && list.every((c) => Math.abs(c.w - c.h) <= 1), J(list.filter((c) => Math.abs(c.w - c.h) > 1).slice(0, 3).map((c) => `${r1(c.w)}×${r1(c.h)}`)));
    ok(`${device}: day letters at the small label size (10.9 px), not the page's 15.5 px`, list.length === 14 && list.every((c) => c.fs >= 10.5 && c.fs <= 11.5 && /^[A-Z][a-z]$/.test(c.letters)), J(list.slice(0, 2).map((c) => `${c.letters} ${c.fs}`)));
    ok(`${device}: mood face (or dot) and letters fit inside every cell`, list.length === 14 && list.every((c) => c.fits), J(list.filter((c) => !c.fits).slice(0, 3).map((c) => c.label)));
    ok(`${device}: mood faces show (${moodDays.length} days with a mood), between 12 and 24 px`, faces.length === moodDays.length && faces.every((c) => c.markW >= 12 && c.markW <= 24.5 && Math.abs(c.markW - c.markH) <= 0.5), J(faces.map((c) => r1(c.markW))));
    const box = await ev(`(() => { const r = ${CAL}.getBoundingClientRect(); return { x: Math.max(0, r.x + scrollX - 6), y: Math.max(0, r.y + scrollY - 6), width: Math.min(r.width + 12, innerWidth), height: r.height + 12 }; })()`);
    await shot(`journal-calendar-${device}`, box);
  }
  await useDevice("computer");
  // A day with an entry still opens it
  const opened = await ev(`(() => { const b = [...${CAL}.querySelectorAll('.grid > button')].find((x) => /Calm/.test(x.getAttribute('aria-label') || '')); b?.click(); return !!b; })()`);
  ok("tapping a day with an entry opens that entry", opened === true && (await waitFor(`[...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes('A slow, good Saturday') || [...d.querySelectorAll('input')].some((i) => i.value === 'A slow, good Saturday'))`, 8000)));
  await ev(`(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`);
  await sleep(600);

  // ------------------------------------------------------------ wrap-up
  const syncErr = await ev(`import('/src/data/store.ts').then(m => m.getStorageError())`);
  ok("no sync error reported by the app", !syncErr, String(syncErr));
  ok("no console errors or exceptions", consoleErrors === 0, `${consoleErrors} (see console.log)`);
  if (startupTimeouts) console.log(`  NOTE: the browser stalled ${startupTimeouts} time(s) while the app was first loading, before any test step (each stall is a 30 s DevTools timeout)`);
  ok("the browser answered every request during the test steps (no stalls)", cdpTimeouts - startupTimeouts === 0, `${cdpTimeouts - startupTimeouts} timeouts`);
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
  await terminate(db);
  process.exit(fail ? 1 : 0);
}
