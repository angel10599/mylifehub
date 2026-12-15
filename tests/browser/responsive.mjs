// Browser test of every screen size: phones (320 to 412 px wide, portrait and landscape), tablets
// (portrait and landscape), laptops and desktops, in Chrome's device emulation (screen size and
// touch), on a production build of the app. For each size it opens every page and tab, the menus,
// the main forms and the alarm windows of a realistic account (including very long names), and
// checks that: the page never scrolls sideways; no button, link or field sits off the screen
// (unless it's inside a box that scrolls sideways on purpose); every control can be reached without
// something covering it; forms and pop-ups fit the screen and their last button can be reached; rows
// of options stay on screen; taller tap areas (padding plus negative margin) move nothing; text is
// never cut off without "…"; on touch screens, controls are big enough to tap (24 px, WCAG 2.2) and
// text fields use at least 16 px (iPhones zoom in on smaller text) without shrinking larger text;
// on computers text fields keep the size of the text around them; on phones, Money's loading
// placeholder fits the screen.
// Run inside `firebase emulators:exec` (npm run test:browser). Screenshots: tests/.output/responsive/.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { continueToPage } from "../support/open-page.mjs";
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, PROJECT_DIR, registerAppHooks } from "../support/hooks.mjs";
assertEmulatorOnly();
await waitForEmulators();
const PROJECT = PROJECT_DIR;
const OUT = join(OUTPUT_DIR, "responsive");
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
const EMAIL = "responsive@example.com", PASSWORD = "responsive-pw-1";
const user = (await createUserWithEmailAndPassword(auth, EMAIL, PASSWORD)).user;
const today = date.todayISO();
const nowIso = () => new Date().toISOString();
const seed = mock.seedState();
// Long names, the way real people sometimes write them, to catch text that pushes a layout apart
const LONG = "Renew the passport and the national ID before the family trip to Hokkaido next spring";
const WORD = "Supercalifragilisticexpialidociousandthensome";
seed.tasks = [
  { id: "r-long", title: LONG, description: `${WORD} ${LONG}`, priority: "high", category: "personal", recurring: "none", completed: false, createdAt: nowIso(), dueDate: today, dueTime: "18:30" },
  { id: "r-word", title: WORD, priority: "medium", category: "work", recurring: "weekly", completed: false, createdAt: nowIso(), dueDate: date.addDays(today, 2) },
  ...seed.tasks,
];
seed.expenses = [{ id: "r-x-long", title: LONG, amount: 123456.78, category: "shopping", date: today }, ...seed.expenses];
seed.savings = [{ ...seed.savings[0], id: "r-jar-long", name: LONG, target: 9876543 }, ...seed.savings];
seed.goals = [{ ...seed.goals[0], id: "r-goal-long", title: LONG }, ...seed.goals.slice(1)];
// Alarms off: the seeded tasks are due today, and a real alarm going off mid-run would cover the
// page being checked. The alarm windows are checked on their own (Settings › Test active alarm).
seed.settings = { ...seed.settings, name: "Maria Clara de los Santos", arrivalToasts: false, alarms: { ...seed.settings.alarms, enabled: false } };
await sync.syncUserProfile(user);
await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
await sync.writeFullWorkspace(user.uid, seed, false);
const goalId = seed.goals[0].id;
console.log("seeded", seed.tasks.length, "tasks,", seed.expenses.length, "expenses,", seed.savings.length, "jars,", seed.goals.length, "goals,", seed.notes.length, "notes");

// ---------------------------------------------------------------- serve the app against the emulators
// A production build of the app, connected to the emulators (built in its own process, so its memory
// is given back first), served the way Vercel serves it: the page rewrite and vercel.json's headers.
// A built app needs far less memory than a development server, which matters on small computers.
const BUILD_DIR = join(OUT, "build");
const built = spawnSync(process.execPath, [join(PROJECT, "tests", "support", "build-for-tests.mjs"), BUILD_DIR], { stdio: "inherit" });
if (built.status !== 0) throw new Error("the test build failed");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const vercel = JSON.parse(readFileSync(join(PROJECT, "vercel.json"), "utf8"));
const headersFor = (path) => Object.fromEntries(vercel.headers.filter((h) => h.source === "/(.*)" || h.source === path).flatMap((h) => h.headers).map((h) => [h.key.toLowerCase(), h.value]));
// While `holdMoney` is on, the Money page's code waits on the server, so the app shows Money's
// loading placeholder (its real one) for as long as the test needs to check it
let holdMoney = false;
const held = [];
const MONEY_CODE = /^assets\/MoneyPage-[\w-]+\.js$/;
const send404 = (res) => { res.writeHead(404); res.end(); };
const site = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
  let file = rel ? join(BUILD_DIR, rel) : null;
  if (!file || !existsSync(file) || statSync(file).isDirectory()) file = join(BUILD_DIR, "index.html"); // the page rewrite
  const answer = () => {
    if (!existsSync(file)) return send404(res);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache", ...headersFor("/" + rel) });
    createReadStream(file).pipe(res);
  };
  if (holdMoney && MONEY_CODE.test(rel)) held.push(answer);
  else answer();
});
const PORT = 5196;
await new Promise((r) => site.listen(PORT, "127.0.0.1", r));
const APP = `http://localhost:${PORT}`;
const releaseMoney = () => { holdMoney = false; held.splice(0).forEach((f) => f()); };

// ---------------------------------------------------------------- headless Chrome
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = join(OUT, "chrome-profile");
mkdirSync(profile, { recursive: true });
const logFile = join(OUT, "console.log");
writeFileSync(logFile, "");
const DBG = 9346;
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
  // A screenshot is only a record for people to look at, not a check: if the browser was too busy
  // to take one, say so and carry on with the checks
  if (!r.result?.data) return console.log(`  (no screenshot ${name}: ${r.error?.message ?? "empty answer"})`);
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
// The built app installs its service worker (as on the live site); requests still go to the test
// server, so the checks below always see the current build and the server can hold Money's code
await send("Network.setBypassServiceWorker", { bypass: true });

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


// ---------------------------------------------------------------- the checks, run inside the page
// `scope`: a CSS selector for the part to check (a dialog or menu), or null for the whole page.
const AUDIT = (scope, touch) => `(() => {
  const W = document.documentElement.clientWidth, H = innerHeight;
  const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : "document.body"};
  if (!root) return { missing: true };
  const out = [];
  const name = (el) => {
    if (!el) return "nothing";
    // a drawing (svg or one of its shapes): name the element it belongs to
    if (el instanceof SVGElement) { const host = el.ownerSVGElement ? el.ownerSVGElement.parentElement : el.parentElement; return "svg in " + name(host); }
    const label = el.getAttribute?.("aria-label") || el.getAttribute?.("placeholder") || (el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 40) || el.id || "";
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "") + (label ? " '" + label + "'" : "");
  };
  const visible = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity < 0.05) return false; } return true; };
  // Inside a box that scrolls sideways on purpose (tab strips, wide tables), or clipped by a box that hides overflow
  const sidewaysBox = (el) => { for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) return p; } return null; };
  const hiddenBy = (el) => { const r = el.getBoundingClientRect(); for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.overflowX !== "visible" || cs.overflowY !== "visible") { const q = p.getBoundingClientRect(); if (r.right <= q.left + 1 || r.left >= q.right - 1 || r.bottom <= q.top + 1 || r.top >= q.bottom - 1) return p; } } return null; };
  // A bar that stays on screen while the page scrolls: "top" or "bottom" (by where it sits), or null
  const pinned = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === "fixed" || pos === "sticky") { const q = p.getBoundingClientRect(); return (q.top + q.bottom) / 2 < H / 2 ? "top" : "bottom"; } } return null; };
  const sideways = document.documentElement.scrollWidth - W;
  if (sideways > 1) {
    // The innermost elements that stick out (fixed decorations don't widen a page, so they're skipped)
    const fixed = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === "fixed") return true; return false; };
    const sticksOut = (e) => { const r = e.getBoundingClientRect(); return r.right > W + 1 && r.width > 0 && !sidewaysBox(e) && !fixed(e); };
    const wide = [...root.querySelectorAll("*")].filter((e) => sticksOut(e) && ![...e.children].some(sticksOut)).slice(0, 4).map((e) => name(e) + " (right " + Math.round(e.getBoundingClientRect().right) + ")");
    out.push({ kind: "page-scrolls-sideways", px: sideways, widest: wide });
  }
  const startX = scrollX, startY = scrollY; // put back at the end (the covered check scrolls)
  const fieldsOk = [];
  // Height of the .range slider handle in the style rules that apply on this screen (the last one wins)
  const sliderHandle = (() => {
    let px = 0;
    const walk = (rules, applies) => {
      for (const r of rules) {
        if (r instanceof CSSMediaRule) walk(r.cssRules, applies && matchMedia(r.media.mediaText).matches);
        else if (r instanceof CSSStyleRule && /\\.range::-webkit-slider-thumb/.test(r.selectorText) && !/:active/.test(r.selectorText)) { if (applies && parseFloat(r.style.height)) px = parseFloat(r.style.height); if (r.cssRules?.length) walk(r.cssRules, applies); }
        else if (r.cssRules) walk(r.cssRules, applies);
      }
    };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules, true); } catch {} }
    return px;
  })();
  const controls = [...root.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=switch], [role=checkbox], [role=menuitem], [role=option]')]
    .filter((el) => visible(el) && !el.closest('[aria-hidden="true"], .sr-only, [inert]') && !hiddenBy(el));
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if ((r.right > W + 1 || r.left < -1) && !sidewaysBox(el)) out.push({ kind: "off-screen", el: name(el), left: Math.round(r.left), right: Math.round(r.right), width: W });
    if (r.top >= 0 && r.bottom <= H && r.left >= 0 && r.right <= W) {
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const ok = hit && (hit === el || el.contains(hit) || hit.contains(el) || (hit.tagName === "LABEL" && hit.control === el) || (el.labels && [...el.labels].includes(hit)));
      // Covered here: scroll it to the middle of its scrolling boxes and look again. Only a control
      // that is still covered can't be reached (one under a sticky header or footer just needs a scroll).
      if (!ok) {
        el.scrollIntoView({ block: "center", inline: "nearest" });
        const q = el.getBoundingClientRect(), again = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        const reachable = again && (again === el || el.contains(again) || again.contains(el) || (again.tagName === "LABEL" && again.control === el) || (el.labels && [...el.labels].includes(again)));
        if (!reachable) out.push({ kind: "covered", el: name(el), by: name(again ?? hit), y: Math.round(y), pin: pinned(again ?? hit) });
      }
    }
    if (${touch ? "true" : "false"}) {
      const inlineLink = el.tagName === "A" && getComputedStyle(el).display === "inline";
      // a slider is touched by its handle, not its thin track. Chrome doesn't report the handle's
      // size, so it is read from the page's style rules that apply on this screen (see sliderHandle)
      const slider = el.tagName === "INPUT" && el.type === "range";
      const thumb = slider ? sliderHandle : 0;
      const tiny = (slider ? thumb < 24 : (Math.round(r.width) < 24 || Math.round(r.height) < 24)) && !inlineLink && !(el.tagName === "INPUT" && /checkbox|radio/.test(el.type));
      if (tiny) out.push({ kind: "small-tap-target", el: name(el), w: Math.round(r.width), h: Math.round(r.height) });
    }
    // Text fields: on touch screens at least 16 px (iPhones zoom in on smaller text) and never smaller
    // than the text around them; on computers the same size as the text around them, as before
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/checkbox|radio|range|color|file/.test(el.type)) {
      const own = parseFloat(getComputedStyle(el).fontSize), around = parseFloat(getComputedStyle(el.parentElement).fontSize);
      if (${touch ? "true" : "false"}) {
        if (own < 16) out.push({ kind: "zooms-on-iphone", el: name(el), fontSize: own + "px" });
        if (own + 0.01 < around) out.push({ kind: "field-text-shrunk", el: name(el), fontSize: own + "px", detail: "text around it " + around + "px" });
        if (own >= 16) fieldsOk.push(own);
      } else if (Math.abs(own - around) > 0.01) out.push({ kind: "field-text-changed", el: name(el), fontSize: own + "px", detail: "text around it " + around + "px" });
    }
  }
  // Text cut off with no "..." to show it (a word or label wider than its box)
  for (const el of root.querySelectorAll("h1, h2, h3, h4, p, button, label, th, td, a, .tag, .money-cell-value, [class*=title]")) {
    if (!visible(el) || el.children.length > 3 || el.closest(".sr-only, [inert]") || !(el.textContent || "").trim()) continue;
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && cs.overflowX !== "visible" && cs.textOverflow !== "ellipsis" && !/(auto|scroll)/.test(cs.overflowX)) out.push({ kind: "text-cut-off", el: name(el), needs: el.scrollWidth, has: el.clientWidth });
  }
  // Rows of options (segmented controls) stay on screen; a row too long for its box scrolls inside it
  let rowsScrolling = 0;
  for (const row of root.querySelectorAll(".seg")) {
    if (!visible(row) || hiddenBy(row)) continue;
    const r = row.getBoundingClientRect();
    if (r.right > W + 1 || r.left < -1) out.push({ kind: "option-row-off-screen", el: name(row), detail: "left " + Math.round(r.left) + ", right " + Math.round(r.right) + " of " + W });
    else if (row.scrollWidth > row.clientWidth + 1) rowsScrolling++;
  }
  // Taller tap areas made of padding plus an equal negative margin: taking them away must not move
  // the text or change the height of what holds it (so they changed nothing else on the page)
  let paddingChecked = 0;
  for (const el of [...root.querySelectorAll('.plan-title-link, [class*="-my-0.5"], [class*="-my-1"]')].filter(visible).slice(0, 60)) {
    const box = el.parentElement;
    const textTop = () => { const g = document.createRange(); g.selectNodeContents(el); return g.getBoundingClientRect().top; };
    const before = { h: box.getBoundingClientRect().height, t: textTop() };
    el.style.setProperty("padding-block", "0px", "important");
    el.style.setProperty("margin-block", "0px", "important");
    const after = { h: box.getBoundingClientRect().height, t: textTop() };
    el.style.removeProperty("padding-block");
    el.style.removeProperty("margin-block");
    if (Math.abs(before.h - after.h) > 0.5 || Math.abs(before.t - after.t) > 0.5) out.push({ kind: "padding-moves-layout", el: name(el), detail: JSON.stringify({ before, after }) });
    else paddingChecked++;
  }
  window.scrollTo(startX, startY);
  return { issues: out, controls: controls.length, H, fieldsOk: fieldsOk.length, rowsScrolling, paddingChecked };
})()`;

// Screen sizes: CSS pixels, as the browser reports them on each kind of device
const SIZES = [
  { name: "phone-320", width: 320, height: 568, dpr: 2, touch: true, kind: "phone" },
  { name: "phone-360", width: 360, height: 740, dpr: 3, touch: true, kind: "phone" },
  { name: "phone-375", width: 375, height: 667, dpr: 2, touch: true, kind: "phone" },
  { name: "phone-390", width: 390, height: 844, dpr: 3, touch: true, kind: "phone" },
  { name: "phone-412", width: 412, height: 915, dpr: 2.625, touch: true, kind: "phone" },
  { name: "phone-landscape-640", width: 640, height: 360, dpr: 3, touch: true, kind: "phone" },
  { name: "phone-landscape-844", width: 844, height: 390, dpr: 3, touch: true, kind: "phone" },
  { name: "tablet-768", width: 768, height: 1024, dpr: 2, touch: true, kind: "tablet" },
  { name: "tablet-820", width: 820, height: 1180, dpr: 2, touch: true, kind: "tablet" },
  { name: "tablet-landscape-1024", width: 1024, height: 768, dpr: 2, touch: true, kind: "tablet" },
  { name: "laptop-1280", width: 1280, height: 800, dpr: 1, touch: false, kind: "laptop" },
  { name: "laptop-1366", width: 1366, height: 768, dpr: 1, touch: false, kind: "laptop" },
  { name: "desktop-1920", width: 1920, height: 1080, dpr: 1, touch: false, kind: "desktop" },
];
const VIEWS = [
  ["home", "/"],
  ["tasks-today", "/tasks?type=tasks&tab=today"],
  ["tasks-all", "/tasks?type=tasks&tab=all"],
  ["events", "/tasks?type=events"],
  ["money-ledger", "/money?item=activity"],
  ["money-budget", "/money?item=budget"],
  ["money-jars", "/money?item=jars"],
  ["plans-goals", "/plans?tab=goals"],
  ["plans-wishlist", "/plans?tab=wishlist"],
  ["goal-detail", `/plans/goals/${goalId}`],
  ["journal", "/journal"],
  ["journal-notes", "/journal?tab=notes"],
  ["settings-general", "/settings?section=general"],
  ["settings-appearance", "/settings?section=appearance"],
  ["settings-layout", "/settings?section=layout"],
  ["settings-notifications", "/settings?section=notifications"],
  ["settings-data", "/settings?section=data"],
];
// Forms and pop-ups: [name, page, how to open it, what to check]
const clickText = (t) => `(() => { const b = [...document.querySelectorAll('main button, header button')].find((b) => b.textContent.replace(/\\s+/g, ' ').trim() === ${J(t)} && b.offsetParent); b?.click(); return !!b; })()`;
const OVERLAYS = [
  ["form-new-task", "/tasks?type=tasks&tab=today", clickText("New task"), "[role=dialog]"],
  ["form-new-event", "/tasks?type=events", clickText("New event"), "[role=dialog]"],
  ["form-log-expense", "/money?item=budget", clickText("Log expense"), "[role=dialog]"],
  ["form-new-jar", "/money?item=jars", clickText("New jar"), "[role=dialog]"],
  ["form-new-goal", "/plans?tab=goals", clickText("New goal"), "[role=dialog]"],
  ["form-add-wish", "/plans?tab=wishlist", clickText("Add wish"), "[role=dialog]"],
  ["form-journal-entry", "/journal", clickText("Write an entry"), "[role=dialog]"],
  ["alarm-active", "/settings?section=notifications", clickText("Test active alarm"), "[role=dialog][aria-labelledby=alarm-modal-title]"],
  ["alarm-missed", "/settings?section=notifications", clickText("Test missed alert"), "[role=dialog][aria-labelledby=missed-modal-title]"],
  ["menu-notifications", "/", `(document.querySelector("[aria-label^='Notifications']")?.click(), true)`, "[role=dialog][aria-label=Notifications], .popover"],
  ["menu-account", "/", `(document.querySelector('.nav-avatar')?.click(), true)`, "[role=menu]"],
  ["menu-search", "/", `([...document.querySelectorAll("button[aria-label=Search]")].find((b) => b.offsetParent)?.click(), true)`, "[role=dialog]"],
  ["confirm-log-out", "/", `(async () => { document.querySelector('.nav-avatar')?.click(); await new Promise((r) => setTimeout(r, 400)); const b = [...document.querySelectorAll('[role=menuitem], button')].find((x) => x.textContent.trim() === 'Log out'); b?.click(); return !!b; })()`, "[role=alertdialog]"],
];

const results = []; // { size, view, issues }
const closeAll = async () => {
  // alarm windows close with their own button (Stop Alarm, Dismiss Alert, or the missed reminder's ×)
  await ev(`(() => { const b = [...document.querySelectorAll('[aria-labelledby=alarm-modal-title] button, [aria-labelledby=missed-modal-title] button')].find((x) => /^(Stop Alarm|Dismiss Alert)$/.test(x.textContent.trim()) || x.getAttribute('aria-label') === 'Dismiss missed reminder'); b?.click(); return !!b; })()`);
  for (let i = 0; i < 3; i++) {
    if (!(await ev(`!!document.querySelector('[role=dialog], [role=alertdialog], [role=menu]')`))) return;
    await ev(`(() => { const d = [...document.querySelectorAll('[role=alertdialog]')].pop(); const c = d && [...d.querySelectorAll('button')].find((b) => /^(Cancel|Keep|No)/.test(b.textContent.trim())); if (c) { c.click(); return true; } document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    await sleep(350);
  }
};
const settle = async () => {
  // wait for entrance animations to finish (Web Animations API), at most 1.5 s
  await ev(`Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))), new Promise((r) => setTimeout(r, 1500))]).then(() => true)`);
  await sleep(150);
};
const inApp = async (path) => {
  await ev(`(() => { history.pushState(null, "", ${J(path)}); dispatchEvent(new PopStateEvent("popstate")); window.scrollTo(0, 0); return true; })()`);
  return waitFor(`location.pathname === ${J(path.split("?")[0])} && !document.querySelector('.page-skeleton') && !!document.querySelector('main#main')`, 15000);
};

try {
  console.log("\n[R0] Sign in");
  await go("/login");
  await waitFor(`!!document.querySelector('#auth-email')`, 20000);
  await setVal("#auth-email", EMAIL);
  await setVal("#auth-password", PASSWORD);
  await ev(`document.querySelector('button[type=submit]').click(), true`);
  ok("signed in", await waitFor(`location.pathname === '/' && ${bodyHas("Today's tasks")}`, 30000));

  for (const size of SIZES) {
    console.log(`\n[${size.name}] ${size.width}×${size.height} (${size.kind}${size.touch ? ", touch" : ""})`);
    await send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 1 /* not size.dpr: drawing at 1 device pixel per CSS pixel keeps Chrome's memory low on small test computers; layout, which these checks measure, is in CSS pixels either way */, mobile: size.touch && size.kind !== "laptop", screenOrientation: size.width > size.height ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 } });
    await send("Emulation.setTouchEmulationEnabled", { enabled: size.touch, maxTouchPoints: size.touch ? 5 : 1 });
    await go("/");
    await sleep(600);
    const sizeIssues = [];
    const tally = { fieldsOk: 0, rowsScrolling: 0, paddingChecked: 0, controls: 0 };
    const count = (a) => { if (!a) return; for (const k of Object.keys(tally)) tally[k] += a[k] ?? 0; };
    // The touch checks only mean something if the page really sees a touch screen (as on a phone)
    const pointer = await ev(`matchMedia("(pointer: coarse)").matches`);
    ok(`${size.name}: the page sees ${size.touch ? "a touch screen" : "a mouse"}`, pointer === size.touch, `pointer: coarse is ${pointer}`);
    for (const [view, path] of VIEWS) {
      const arrived = view === "home" ? true : await inApp(path);
      if (!arrived) { sizeIssues.push({ view, kind: "did-not-open" }); continue; }
      await settle();
      const top = await ev(AUDIT(null, size.touch));
      // Scrolled to the bottom: the last controls aren't hidden under a bottom bar
      // (scrolling again until the page stops growing and the end of it is really on screen)
      let end = null;
      for (let i = 0; i < 12; i++) {
        await ev(`window.scrollTo(0, document.documentElement.scrollHeight), true`);
        await sleep(200);
        end = await ev(`({ y: Math.round(scrollY), view: innerHeight, page: document.documentElement.scrollHeight })`);
        if (end && end.y + end.view >= end.page - 1) break;
      }
      if (end && end.y + end.view < end.page - 1) sizeIssues.push({ view, kind: "bottom-not-reached", detail: J(end) });
      const bottom = await ev(AUDIT(null, size.touch));
      if (!top || !bottom) sizeIssues.push({ view, kind: "browser-did-not-answer" });
      count(top);
      await shot(`${size.name}-${view}`);
      await ev(`window.scrollTo(0, 0), true`);
      const seen = new Set();
      // At the top of the page, controls further down sit under the bottom navigation bar until the
      // page is scrolled, by design; anything covered by a top bar, or by something that doesn't stay
      // on screen, counts. Scrolled to the bottom, controls slide under the top bars by design; what
      // counts is a control that the bottom bar (or anything else) still covers.
      const atTop = (top?.issues ?? []).filter((x) => !(x.kind === "covered" && x.pin === "bottom"));
      const atBottom = (bottom?.issues ?? []).filter((x) => x.kind === "covered" && x.pin !== "top");
      for (const i of [...atTop, ...atBottom]) {
        const key = i.kind + i.el + (i.by ?? "");
        if (seen.has(key)) continue;
        seen.add(key);
        sizeIssues.push({ view, ...i });
      }
    }
    for (const [view, path, open, scope] of OVERLAYS) {
      await closeAll();
      if (!(await inApp(path))) { sizeIssues.push({ view, kind: "did-not-open" }); continue; }
      await settle();
      // the page may still be drawing its buttons: try for up to 5 s
      let opened = false;
      for (let i = 0; i < 25 && !opened; i++) { opened = await ev(open); if (!opened) await sleep(200); }
      const there = opened && (await waitFor(`!!document.querySelector(${J(scope)})`, 4000));
      if (!there) { sizeIssues.push({ view, kind: "did-not-open", detail: J(opened) }); continue; }
      await settle();
      const a = await ev(AUDIT(scope, size.touch));
      if (!a) sizeIssues.push({ view, kind: "browser-did-not-answer" });
      count(a);
      // The box fits the screen, and its last button can be reached (scrolled into view, not covered)
      const fit = await ev(`(() => { const d = [...document.querySelectorAll(${J(scope)})].pop(); const r = d.getBoundingClientRect(); const W = document.documentElement.clientWidth, H = innerHeight;
        const btns = [...d.querySelectorAll('button')].filter((b) => b.offsetParent); const last = btns.pop(); if (last) last.scrollIntoView({ block: 'nearest' });
        const q = last?.getBoundingClientRect(); const hit = q && document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), W, H,
          fitsWidth: r.left >= -1 && r.right <= W + 1, lastButton: last?.textContent.trim().slice(0, 30) ?? null,
          lastReachable: !last || (!!hit && (hit === last || last.contains(hit)) && q.top >= 0 && q.bottom <= H) }; })()`);
      await shot(`${size.name}-${view}`);
      for (const i of a?.issues ?? []) sizeIssues.push({ view, ...i });
      if (!fit) sizeIssues.push({ view, kind: "browser-did-not-answer" });
      else {
        if (!fit.fitsWidth) sizeIssues.push({ view, kind: "box-wider-than-screen", detail: J(fit) });
        if (!fit.lastReachable) sizeIssues.push({ view, kind: "button-unreachable", detail: J(fit) });
      }
      await closeAll();
    }
    // Phones: Money's loading placeholder, which the app shows while the Money page's code loads.
    // A fresh page (nothing cached) opens Money while the server holds that code back, so the app's
    // own placeholder stays on screen to be checked; then the code is let through.
    let placeholder = null;
    if (size.kind === "phone") {
      await closeAll();
      await send("Network.setCacheDisabled", { cacheDisabled: true });
      await go("/");
      holdMoney = true;
      await ev(`(() => { history.pushState(null, "", "/money?item=activity"); dispatchEvent(new PopStateEvent("popstate")); window.scrollTo(0, 0); return true; })()`);
      const shown = await waitFor(`!!document.querySelector('main#main .page-skeleton .skeleton')`, 15000);
      await sleep(300);
      placeholder = await ev(`(() => { const W = document.documentElement.clientWidth, over = document.documentElement.scrollWidth - W;
        const wide = [...document.querySelectorAll("main#main .page-skeleton *")].filter((e) => e.getBoundingClientRect().right > W + 1).slice(0, 4).map((e) => e.className + " (right " + Math.round(e.getBoundingClientRect().right) + ")");
        return { over, wide }; })()`);
      placeholder = { shown, held: held.length, ...(placeholder ?? { error: "browser did not answer" }) };
      await shot(`${size.name}-money-loading`);
      releaseMoney();
      await send("Network.setCacheDisabled", { cacheDisabled: false });
      ok(`${size.name}: Money's loading placeholder fits the screen`, shown && placeholder.over <= 0, J(placeholder));
      ok(`${size.name}: …and Money opens once its code arrives`, await waitFor(`!!document.querySelector('main#main') && !document.querySelector('.page-skeleton') && location.pathname === '/money'`, 20000));
    }
    results.push({ size: size.name, kind: size.kind, issues: sizeIssues, tally, pointer, placeholder });
    console.log(`  checked: ${tally.controls} controls, ${tally.fieldsOk} text fields at 16 px or more, ${tally.rowsScrolling} option rows scrolling inside their box, ${tally.paddingChecked} tap areas that move nothing`);
    const by = (k) => sizeIssues.filter((i) => i.kind === k);
    const show = (list) => list.slice(0, 8).map((i) => `${i.view}: ${i.el ?? ""}${i.by ? " ← covered by " + i.by : ""}${i.px ? " +" + i.px + "px " + (i.widest ?? []).join(", ") : ""}${i.detail ? " " + i.detail : ""}${i.w ? ` ${i.w}×${i.h}` : ""}${i.fontSize ? " " + i.fontSize : ""}${i.needs ? ` ${i.needs}>${i.has}` : ""}`).join(" | ");
    ok(`${size.name}: every page, tab, form and menu opens`, by("did-not-open").length === 0, show(by("did-not-open")));
    ok(`${size.name}: no page scrolls sideways`, by("page-scrolls-sideways").length === 0, show(by("page-scrolls-sideways")));
    ok(`${size.name}: no control off the screen`, by("off-screen").length === 0, show(by("off-screen")));
    ok(`${size.name}: the end of every page can be scrolled to`, by("bottom-not-reached").length === 0, show(by("bottom-not-reached")));
    ok(`${size.name}: no control covered by something else`, by("covered").length === 0, show(by("covered")));
    ok(`${size.name}: forms and pop-ups fit, their buttons reachable`, by("box-wider-than-screen").length + by("button-unreachable").length === 0, show([...by("box-wider-than-screen"), ...by("button-unreachable")]));
    ok(`${size.name}: no text cut off without "…"`, by("text-cut-off").length === 0, show(by("text-cut-off")));
    ok(`${size.name}: rows of options stay on screen (scrolling inside their box if needed)`, by("option-row-off-screen").length === 0, show(by("option-row-off-screen")));
    ok(`${size.name}: taller tap areas don't move anything`, by("padding-moves-layout").length === 0, show(by("padding-moves-layout")));
    ok(`${size.name}: text fields keep their size (${size.touch ? "at least 16 px, never smaller than the text around them" : "same as the text around them"})`, by("field-text-shrunk").length + by("field-text-changed").length === 0, show([...by("field-text-shrunk"), ...by("field-text-changed")]));
    // Kept apart from the layout checks: the browser being too slow to answer is not a fault of the app
    ok(`${size.name}: the browser answered every check (not a layout check)`, by("browser-did-not-answer").length === 0, show(by("browser-did-not-answer")));
    if (size.touch) {
      ok(`${size.name}: controls big enough to tap (24 px)`, by("small-tap-target").length === 0, `${by("small-tap-target").length}: ` + show(by("small-tap-target")));
      ok(`${size.name}: text fields don't make iPhones zoom (16 px text)`, by("zooms-on-iphone").length === 0, `${by("zooms-on-iphone").length}: ` + show(by("zooms-on-iphone")));
    }
  }
  writeFileSync(join(OUT, "issues.json"), JSON.stringify(results, null, 2));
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
  releaseMoney();
  site.close();
  await terminate(db);
  process.exit(fail ? 1 : 0);
}
