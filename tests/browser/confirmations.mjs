// Browser test of the confirmation dialogs and of account deletion, against the Firebase emulators
// (Auth, Firestore and Functions; no live project involved). Seeds two accounts with the app's own
// sync code, serves the app with Vite and drives headless Chrome with real mouse and keyboard input.
// Run: npm run test:browser (inside `firebase emulators:exec`). Screenshots and the console log go
// to tests/.output/confirmations/.
import { spawn } from "node:child_process";
import { continueToPage } from "../support/open-page.mjs";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertEmulatorOnly, TEST_PROJECT_ID, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, PROJECT_DIR, registerAppHooks } from "../support/hooks.mjs";
assertEmulatorOnly();
await waitForEmulators();
const PROJECT = PROJECT_DIR;
const OUT = join(OUTPUT_DIR, "confirmations");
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

// ---------------------------------------------------------------- seed two accounts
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

async function seedAccount(name, email, password, edit) {
  const app = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, `seed-${name}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  await warmUp(db);
  emu.setDb(db);
  const user = (await createUserWithEmailAndPassword(auth, email, password)).user;
  const state = mock.seedState();
  // No timed items and no alarms: an alarm pop-up would cover the page these steps click on.
  state.settings = { ...state.settings, name, alarms: { ...state.settings.alarms, enabled: false } };
  state.events = [];
  state.reminders = [];
  state.tasks = state.tasks.filter((t) => !t.dueTime);
  edit(state);
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
  await sync.writeFullWorkspace(user.uid, state, false);
  return { app, db, user, uid: user.uid, email, password };
}
const mkTask = (over) => ({ priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: nowIso(), dueDate: today, ...over });
const U = await seedAccount("Uma", "ui-confirm@example.com", "ui-confirm-pw-1", (s) => {
  s.tasks = [mkTask({ id: "c-del", title: "Confirm me" }), mkTask({ id: "c-keep", title: "Keep me" })];
  const due = date.addDays(today, 5);
  s.bills = [{ id: "c-bill", name: "Paid bill", amount: 1234, dueDate: due, category: "internet", frequency: "monthly", offsets: [1], paidAt: today, history: [{ id: "bp_c", paidOn: today, amount: 1234, forDue: due }] }];
});
const D = await seedAccount("Dana", "ui-delete@example.com", "ui-delete-pw-1", () => {});
const jpeg = (() => { const b = Buffer.alloc(12_000, 0x41); Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b); return "data:image/jpeg;base64," + b.toString("base64"); })();
emu.setDb(D.db);
await sync.uploadUserFileTx(D.uid, { fileId: "dana_img", name: "photo", data: jpeg, parentKind: "savings", parentId: "s_dana" });
const E = await seedAccount("Elio", "ui-resume@example.com", "ui-resume-pw-1", () => {});
console.log("seeded accounts", U.uid.slice(0, 6), D.uid.slice(0, 6), E.uid.slice(0, 6));

// Emulator admin reads (bypass rules) for the cloud-side checks.
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`;
const owner = { Authorization: "Bearer owner", "Content-Type": "application/json" };
async function snapshot(uid) {
  const out = {};
  const self = await (await fetch(`${FS}/users/${uid}`, { headers: owner })).json();
  if (self.fields) out[`users/${uid}`] = JSON.stringify(self.fields);
  const walk = async (parent) => {
    const r = await (await fetch(`${FS}/${parent}:listCollectionIds`, { method: "POST", headers: owner, body: "{}" })).json();
    for (const col of r.collectionIds ?? []) {
      const d = await (await fetch(`${FS}/${parent}/${col}?pageSize=500&showMissing=true`, { headers: owner })).json();
      for (const document of d.documents ?? []) {
        const p = document.name.split("/documents/")[1];
        if (document.fields) out[p] = JSON.stringify(document.fields);
        await walk(p);
      }
    }
  };
  await walk(`users/${uid}`);
  return out;
}
const cloudDoc = async (path) => (await (await fetch(`${FS}/${path}`, { headers: owner })).json()).fields ?? null;
// Elio's deletion was started but interrupted: the record exists and most data is still there.
{
  const now = new Date().toISOString();
  const res = await fetch(`${FS}/accountDeletions/${E.uid}`, { method: "PATCH", headers: owner, body: JSON.stringify({ fields: {
    uid: { stringValue: E.uid }, status: { stringValue: "deleting-data" }, startedAt: { timestampValue: now }, updatedAt: { timestampValue: now } } }) });
  if (!res.ok) throw new Error(`seed deletion record: ${res.status}`);
}
async function authUserExists(uid) {
  const r = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/projects/${TEST_PROJECT_ID}/accounts:lookup`, { method: "POST", headers: owner, body: JSON.stringify({ localId: [uid] }) })).json();
  return (r.users ?? []).some((u) => u.localId === uid);
}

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
const TEST_ENV_DIR = join(OUTPUT_DIR, "vite-env");
mkdirSync(TEST_ENV_DIR, { recursive: true });
const server = await vite.createServer({
  configFile: false,
  envDir: TEST_ENV_DIR,
  root: PROJECT,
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
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
    consoleErrors++;
    appendFileSync(logFile, `[console.error] ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}\n`);
  } else if (m.method === "Runtime.exceptionThrown") {
    consoleErrors++;
    appendFileSync(logFile, `[exception] ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}\n`);
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const n = ++msgId;
  const timer = setTimeout(() => { pending.delete(n); resolve({ error: { message: `timeout: ${method}` } }); }, 30_000);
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
const go = async (path) => {
  await send("Page.navigate", { url: APP + path });
  await sleep(300);
  for (let i = 0; i < 300; i++) {
    const ready = await ev(`!document.querySelector('[role=status].fixed img[alt=MyLifeHub]') && !!document.querySelector('main#main, #auth-email')`);
    if (ready === true) break;
    await sleep(100);
  }
  // A fresh load shows Home (the app always opens there); other pages are opened inside the app
  await continueToPage(path, ev);
  await sleep(400);
};
const J = JSON.stringify;
/** Clicks an element with a real mouse press (so pointer events fire), by CSS selector or button text. */
async function realClick(target, scope = "document") {
  const rect = await ev(`(() => {
    const t = ${J(target)};
    const el = t.startsWith("css:") ? ${scope}.querySelector(t.slice(4))
      : [...${scope}.querySelectorAll('button, [role=menuitem], a')].find(b => b.textContent.replace(/\\s+/g,' ').trim() === t && !b.disabled);
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!rect) return false;
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x: rect.x, y: rect.y, button: "left", clickCount: 1 });
  }
  return true;
}
const typeText = (text) => send("Input.insertText", { text });
const key = async (k, code = k) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: k === "Escape" ? 27 : k === "Enter" ? 13 : 0 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: k === "Escape" ? 27 : k === "Enter" ? 13 : 0 });
};
const alertDialog = `document.querySelector('[role=alertdialog]')`;
const alertOpen = `!!${alertDialog} && !${alertDialog}.classList.contains('closing')`;
const alertGone = `!${alertDialog}`;
const appState = () => ev(`import('/src/data/store.ts').then(m => JSON.parse(JSON.stringify(m.getState())))`);
const bodyHas = (text) => `document.body.innerText.includes(${J(text)})`;
const toasts = (text) => ev(`[...document.querySelectorAll('.toast')].filter(t => t.innerText.includes(${J(text)})).length`);

async function signIn(acc) {
  await go("/login");
  await waitFor(`!!document.querySelector('#auth-email')`, 30000);
  await ev(`(() => { const set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('#auth-email', ${J(acc.email)}); set('#auth-password', ${J(acc.password)}); document.querySelector('button[type=submit]').click(); return true; })()`);
  return waitFor(`location.pathname === '/' && !!document.querySelector('main#main') && !document.querySelector('[role=status].fixed img[alt=MyLifeHub]')`, 40000);
}

await send("Runtime.enable");
await send("Page.enable");
for (let round = 1; round <= 6; round++) {
  await send("Page.navigate", { url: APP + "/login" });
  await waitFor(`!!document.querySelector('#auth-email')`, 120000);
  await ev(`(window.__warmRound = ${round}, true)`);
  await sleep(4000);
  if ((await ev("window.__warmRound")) === round && (await ev(`!!document.querySelector('#auth-email')`)) === true) break;
}

try {
  console.log("\n[C1] Delete confirmation: wording, safe default, Escape, Cancel, exactly-once");
  ok("signed in", await signIn(U));
  await go("/tasks?tab=today");
  /** Opens the row's ⋯ menu (retrying while the page settles) and chooses Delete. */
  const openDeleteFor = async (title) => {
    const trigger = `button[aria-label="Actions for ${title}"]`;
    await waitFor(`!!document.querySelector(${J(trigger)})`, 10000);
    for (let attempt = 0; attempt < 4; attempt++) {
      await realClick(`css:${trigger}`);
      if (await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some(m => m.textContent.trim() === 'Delete')`, 2500)) break;
      await key("Escape");
      await sleep(400);
    }
    await realClick("Delete");
    return waitFor(alertOpen, 5000);
  };
  const openDelete = () => openDeleteFor("Confirm me");
  ok("Delete opens a confirmation dialog (role=alertdialog)", await openDelete());
  await sleep(250);
  const dlg = await ev(`(() => { const d = ${alertDialog}; const btns = [...d.querySelectorAll('button')].map(b => ({ t: b.textContent.trim(), danger: b.classList.contains('btn-danger') }));
    return { title: d.querySelector('h2')?.textContent, focused: document.activeElement?.textContent?.trim(), btns, labelledby: !!d.getAttribute('aria-labelledby'), modal: d.getAttribute('aria-modal') }; })()`);
  ok("asks 'Are you sure you want to delete this task?'", dlg?.title === "Are you sure you want to delete this task?", dlg?.title);
  ok("Cancel is focused first (the safe default)", dlg?.focused === "Cancel", dlg?.focused);
  ok("the action button is specific and styled as destructive ('Delete Task', red)", dlg?.btns?.some((b) => b.t === "Delete Task" && b.danger), JSON.stringify(dlg?.btns));
  ok("dialog is labelled and modal for assistive tech", dlg?.labelledby && dlg?.modal === "true");
  await shot("01-delete-confirm");
  await key("Escape");
  ok("Escape closes it without deleting", (await waitFor(alertGone, 5000)) && (await waitFor(bodyHas("Confirm me"), 2000)));
  await openDelete();
  await realClick("Cancel", alertDialog);
  await waitFor(alertGone, 5000);
  await sleep(1200);
  ok("Cancel closes it without deleting (screen and cloud)", (await ev(bodyHas("Confirm me"))) && !!(await cloudDoc(`users/${U.uid}/tasks/c-del`)));
  await openDelete();
  // Two clicks in the same instant on "Delete Task": the action must run once.
  await ev(`(() => { const b = [...${alertDialog}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Delete Task'); b.click(); b.click(); return true; })()`);
  await waitFor(`[...document.querySelectorAll('.toast')].some(t => t.innerText.includes('Item deleted'))`, 3000);
  await sleep(500);
  const deletedToasts = await toasts("Item deleted");
  await waitFor(alertGone, 5000);
  await sleep(2000);
  const st1 = await appState();
  ok("confirming deletes the task", !st1.tasks.some((t) => t.id === "c-del") && st1.tasks.some((t) => t.id === "c-keep"));
  ok("…exactly once (a double click shows one 'Item deleted' toast)", deletedToasts === 1, `${deletedToasts} toasts`);
  ok("…and it's deleted in the cloud", (await cloudDoc(`users/${U.uid}/tasks/c-del`)) === null);

  console.log("\n[C2] Unsaved changes in an editor");
  await realClick("New task");
  await waitFor(`!!document.querySelector('#t-title')`, 5000);
  await realClick("Cancel", `document.querySelector('[role=dialog]')`);
  ok("an untouched editor closes on Cancel without asking", (await waitFor(`!document.querySelector('#t-title')`, 4000)) && (await ev(alertGone)));
  await realClick("New task");
  await waitFor(`!!document.querySelector('#t-title')`, 5000);
  await realClick("css:#t-title");
  await typeText("Unsaved draft");
  await realClick("Cancel", `document.querySelector('[role=dialog]')`);
  ok("after typing, Cancel asks 'You have unsaved changes…'", (await waitFor(alertOpen, 4000)) && (await ev(`${alertDialog}.innerText.includes('You have unsaved changes. Are you sure you want to discard them?')`)));
  await sleep(250);
  ok("…its safe default is 'Keep Editing'", (await ev(`document.activeElement?.textContent?.trim()`)) === "Keep Editing");
  await shot("02-discard-changes");
  await realClick("Keep Editing", alertDialog);
  await waitFor(alertGone, 4000);
  ok("Keep Editing returns to the editor with the text intact", (await ev(`document.querySelector('#t-title')?.value`)) === "Unsaved draft");
  await key("Escape");
  ok("Escape with changes asks too", await waitFor(alertOpen, 4000));
  await realClick("Discard Changes", alertDialog);
  await waitFor(`!document.querySelector('#t-title')`, 4000);
  await sleep(800);
  ok("Discard Changes closes the editor and saves nothing", !(await appState()).tasks.some((t) => t.title === "Unsaved draft"));

  console.log("\n[C3] Marking a paid bill unpaid (bills are listed in Tasks; Money doesn't show them)");
  await go("/tasks?type=tasks&tab=all");
  await waitFor(`!!document.querySelector('#entry-c-bill [role=checkbox]')`, 8000);
  const reopen = async () => { await realClick("css:#entry-c-bill [role=checkbox]"); return waitFor(alertOpen, 5000); };
  ok("Reopen asks 'Are you sure you want to mark this bill as unpaid?'", (await reopen()) && (await ev(`${alertDialog}.innerText.includes('mark this bill as unpaid')`)));
  ok("…and names the payment that will be removed", await ev(`${alertDialog}.innerText.includes('1,234')`));
  await realClick("Cancel", alertDialog);
  await waitFor(alertGone, 4000);
  ok("Cancel keeps it paid", !!(await appState()).bills.find((b) => b.id === "c-bill")?.paidAt);
  await reopen();
  await realClick("Mark Unpaid", alertDialog);
  await waitFor(alertGone, 4000);
  await sleep(500);
  const bill = (await appState()).bills.find((b) => b.id === "c-bill");
  ok("Mark Unpaid removes the payment", !bill?.paidAt && bill?.history.length === 0);

  console.log("\n[C4] Resetting the Home layout");
  await go("/settings?section=layout");
  await realClick("Reset layout");
  ok("Reset layout asks first", (await waitFor(alertOpen, 4000)) && (await ev(`${alertDialog}.innerText.includes('reset your Home layout')`)));
  await realClick("Cancel", alertDialog);
  ok("Cancel changes nothing", await waitFor(alertGone, 4000));

  console.log("\n[C5] Phone-sized screen");
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 740, deviceScaleFactor: 2, mobile: true });
  await go("/tasks?tab=today");
  await openDeleteFor("Keep me");
  // Measure once the dialog's opening animation has finished.
  await waitFor(`document.getAnimations().every(a => a.playState !== 'running')`, 4000);
  await sleep(200);
  const fit = await ev(`(() => { const d = ${alertDialog}.getBoundingClientRect(); const b = [...${alertDialog}.querySelectorAll('button')].filter(x => ['Cancel','Delete Task'].includes(x.textContent.trim())).map(x => x.getBoundingClientRect());
    return { w: innerWidth, h: innerHeight, d: [d.left, d.right, d.top, d.bottom], ok: d.left >= -1 && d.right <= innerWidth + 1 && d.bottom <= innerHeight + 1 && b.length === 2 && b.every(r => r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.height >= 32) }; })()`);
  ok("the dialog and both buttons fit a 375×740 screen", fit?.ok === true, JSON.stringify(fit));
  await shot("03-mobile-confirm");
  await realClick("Cancel", alertDialog);
  await waitFor(alertGone, 4000);
  ok("…and Cancel still keeps the task", (await appState()).tasks.some((t) => t.id === "c-keep"));
  await send("Emulation.clearDeviceMetricsOverride");

  console.log("\n[C6] Log out asks first");
  await go("/");
  const openLogout = async () => { await realClick("css:.nav-avatar"); await sleep(300); await realClick("Log out"); return waitFor(alertOpen, 5000); };
  ok("Log out asks 'Are you sure you want to log out?'", (await openLogout()) && (await ev(`${alertDialog}.innerText.includes('Are you sure you want to log out?')`)));
  await realClick("Cancel", alertDialog);
  await waitFor(alertGone, 4000);
  await sleep(500);
  ok("Cancel keeps you signed in", (await ev(`location.pathname`)) === "/" && (await ev(`!!document.querySelector('main#main')`)));
  const cachedCopy = `localStorage.getItem('mylifehub:cache:${U.uid}')`;
  const hadCopy = await ev(`${cachedCopy} !== null`);
  await openLogout();
  await realClick("Log Out", alertDialog);
  ok("Log Out signs out", await waitFor(`location.pathname === '/login' && !!document.querySelector('#auth-email')`, 15000));
  ok("…and leaves no copy of the account's workspace in this browser (the cloud had everything)", hadCopy === true && (await waitFor(`${cachedCopy} === null`, 5000)));

  console.log("\n[C7] Deleting an account (Dana)");
  const uBefore = await snapshot(U.uid);
  const dBefore = await snapshot(D.uid);
  ok("Dana has data and an uploaded image", Object.keys(dBefore).length > 20 && Object.keys(dBefore).some((k) => k.includes("/files/")), `${Object.keys(dBefore).length} documents`);
  ok("signed in as Dana", await signIn(D));
  await go("/settings?section=general");
  ok("Settings → General shows a Danger zone with Delete account", await waitFor(`${bodyHas("Danger zone")} && ${bodyHas("Delete account")}`, 5000));
  await realClick("Delete account");
  ok("step 1 warns and lists what will be deleted", (await waitFor(`${alertOpen} && ${alertDialog}.innerText.includes('Every image you uploaded')`, 5000)) && (await ev(`${alertDialog}.innerText.includes("can't be undone")`)));
  await shot("04-delete-warning");
  await realClick("Cancel", alertDialog);
  ok("Cancel closes it; nothing changes", (await waitFor(alertGone, 4000)) && (await authUserExists(D.uid)));
  await realClick("Delete account");
  await waitFor(alertOpen, 5000);
  await realClick("Continue", alertDialog);
  ok("step 2 asks for the password", await waitFor(`!!${alertDialog}?.querySelector('input[type=password]')`, 4000));
  await realClick("css:[role=alertdialog] input[type=password]");
  await typeText("wrong-password");
  await realClick("Confirm", alertDialog);
  ok("a wrong password is refused with a message", await waitFor(`${alertDialog}?.querySelector('[role=alert]')?.innerText.length > 0`, 10000), await ev(`${alertDialog}?.querySelector('[role=alert]')?.innerText`));
  await ev(`(() => { const el = ${alertDialog}.querySelector('input[type=password]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await realClick("css:[role=alertdialog] input[type=password]");
  await typeText(D.password);
  await realClick("Confirm", alertDialog);
  ok("the right password leads to the final step", await waitFor(`${alertDialog}?.innerText.includes('to confirm')`, 10000));
  ok("'Delete Account' stays disabled until DELETE is typed", await ev(`[...${alertDialog}.querySelectorAll('button')].find(b => b.textContent.includes('Delete Account'))?.disabled === true`));
  await realClick(`css:[role=alertdialog] input:not([type=password])`);
  await typeText("DELETE");
  ok("…and is enabled after typing it", await waitFor(`[...${alertDialog}.querySelectorAll('button')].find(b => b.textContent.includes('Delete Account'))?.disabled === false`, 3000));
  await shot("05-delete-final");
  await realClick("Delete Account", alertDialog);
  ok("after deleting, the sign-in page opens with a success message", await waitFor(`location.pathname === '/login' && ${bodyHas("permanently deleted")}`, 60000));
  ok("…and the 'deleted' marker is removed from the address right away", await waitFor(`location.search === ''`, 3000));
  await shot("06-deleted");
  const dAfter = await snapshot(D.uid);
  const tomb = await cloudDoc(`accountDeletions/${D.uid}`);
  ok("all of Dana's documents are gone (profile, workspace, records, image, counter)", Object.keys(dAfter).length === 0, `${Object.keys(dAfter).length} left`);
  ok("Dana's sign-in account is gone", !(await authUserExists(D.uid)));
  ok("the deletion record says 'data-deleted' (the sign-in account is gone too)", tomb?.status?.stringValue === "data-deleted");
  ok("this browser no longer holds Dana's cached workspace or image queue", await ev(`localStorage.getItem('mylifehub:cache:${D.uid}') === null && localStorage.getItem('mylifehub:file-cleanup:${D.uid}') === null`));
  ok("Uma's data is untouched (every document identical)", JSON.stringify(await snapshot(U.uid)) === JSON.stringify(uBefore));
  ok("Uma's sign-in account still exists", await authUserExists(U.uid));
  ok("the success message isn't shown again after a reload", (await (async () => { await go("/login"); return !(await ev(bodyHas("permanently deleted"))); })()));
  ok("the address no longer carries the 'deleted' marker", (await ev(`location.search`)) === "");
  const uSignedIn = await signIn(U);
  await sleep(1500);
  const uState = await appState();
  ok("Uma can still sign in and her data loads", uSignedIn && uState?.tasks?.some((t) => t.id === "c-keep") && uState?.settings?.name === "Uma", `signed in ${uSignedIn}, ${uState?.tasks?.length} tasks`);

  console.log("\n[C8] Finishing an interrupted deletion (Elio)");
  // Uma logs out (confirming) before Elio signs in.
  await realClick("css:.nav-avatar");
  await sleep(300);
  await realClick("Log out");
  await waitFor(alertOpen, 5000);
  await realClick("Log Out", alertDialog);
  await waitFor(`location.pathname === '/login' && !!document.querySelector('#auth-email')`, 15000);
  const uBeforeC8 = await snapshot(U.uid);
  ok("the success message is gone and Elio has data left", !(await ev(bodyHas("permanently deleted"))) && Object.keys(await snapshot(E.uid)).length > 20);
  await waitFor(`!!document.querySelector('#auth-email')`, 30000);
  await ev(`(() => { const set = (sel, v) => { const el = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('#auth-email', ${J(E.email)}); set('#auth-password', ${J(E.password)}); document.querySelector('button[type=submit]').click(); return true; })()`);
  ok("signing in shows 'Finish deleting your account' instead of the app", await waitFor(`${bodyHas("Finish deleting your account")} && !document.querySelector('main#main')`, 40000));
  await shot("07-finish-deleting");
  await realClick("Finish Deleting");
  ok("Finish Deleting asks 'Are you sure you want to permanently delete your account?'", (await waitFor(alertOpen, 5000)) && (await ev(`${alertDialog}.innerText.includes('permanently delete your account')`)));
  await realClick("Delete Account", alertDialog);
  await sleep(1200);
  await shot("08-after-finish-confirm");
  ok("then asks to confirm it's you (needed to remove the sign-in account)", await waitFor(`!!document.querySelector('[role=alertdialog] input[type=password]')`, 8000));
  await realClick("css:[role=alertdialog] input[type=password]");
  await typeText(E.password);
  await realClick("Confirm", alertDialog);
  ok("…and finishes: the sign-in page says the account was deleted", await waitFor(`location.pathname === '/login' && ${bodyHas("permanently deleted")}`, 60000));
  ok("all of Elio's documents and his sign-in account are gone", Object.keys(await snapshot(E.uid)).length === 0 && !(await authUserExists(E.uid)) && (await cloudDoc(`accountDeletions/${E.uid}`))?.status?.stringValue === "data-deleted");
  ok("Uma is still untouched", JSON.stringify(await snapshot(U.uid)) === JSON.stringify(uBeforeC8));

  ok("no console errors or exceptions", consoleErrors === 0, `${consoleErrors} (see console.log)`);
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
  for (const acc of [U, D, E]) await terminate(acc.db).catch(() => {});
  process.exit(fail ? 1 : 0);
}
