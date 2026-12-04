// Emulator tests for data safety: an edit must survive MyLifeHub being closed right after it was
// made (offline or online), and edits kept on the device must never overwrite a newer change from
// another device or bring back something deleted.
//
// Each "page" is the app's real store in its own process (tests/support/store-page.mjs), with a
// localStorage folder per "device". Closing a page kills its process at once, which is harsher
// than a browser: Firestore's own queue of unsent writes dies with it, so only what the app kept
// on the device can save the edit. "Another device" writes straight to the emulator.
// Every check looks at both what is kept on the device and what the cloud ends up with.
// Run: npm run test:emulator (inside `firebase emulators:exec`).
import { fork } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { harnessStorageReport } from "../support/device-storage.mjs";
import { assertEmulatorOnly, TEST_PROJECT_ID, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, OUTPUT_DIR, registerAppHooks } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const { SYNC_URL, FIREBASE_URL } = registerAppHooks("./emu-firebase.mjs");
const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate } = await import("firebase/firestore");
const emu = await import(FIREBASE_URL);
const sync = await import(SYNC_URL);
const mock = await appModule("data/mock.ts");
const onboarding = await appModule("data/onboarding.ts");
/** Complete records of each kind (the security rules check every field), from the app's sample data. */
const SAMPLE = mock.seedState();

const OUT = join(OUTPUT_DIR, "data-safety");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const PAGE_SCRIPT = fileURLToPath(new URL("../support/store-page.mjs", import.meta.url));
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`;
const OWNER = { Authorization: "Bearer owner" };

let pass = 0, fail = 0;
const failures = [];
async function check(label, fn) {
  try {
    const r = await fn();
    if (r === false) throw new Error("check returned false");
    pass++;
    console.log(`  PASS  ${label}${typeof r === "string" ? ` (${r})` : ""}`);
  } catch (e) {
    fail++;
    failures.push(label);
    console.log(`  FAIL  ${label} → ${(e?.message ?? String(e)).split("\n")[0].slice(0, 300)}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;
/**
 * The test harness's stand-in for device storage (not the app) must have made every write: one it
 * couldn't make would look exactly like the app losing a change, so it fails the run as such.
 */
function reportHarnessStorage(deviceDirs) {
  const { retried, failed } = harnessStorageReport(deviceDirs);
  if (retried) console.log(`\n(test harness: ${retried} device-storage operation(s) waited for a Windows file lock and were retried)`);
  if (failed.length) {
    fail++;
    failures.push("test harness: device storage writes failed");
    console.log(`  FAIL  the test harness couldn't write device storage ${failed.length} time(s); this run's results can't be trusted:\n    ${failed.join("\n    ")}`);
  }
}
const must = (cond, msg) => {
  if (!cond) throw new Error(msg);
  return true;
};

// ---------------------------------------------------------------- the cloud, read and written directly
const dec = (v) =>
  v == null ? undefined
  : "stringValue" in v ? v.stringValue
  : "booleanValue" in v ? v.booleanValue
  : "integerValue" in v ? Number(v.integerValue)
  : "doubleValue" in v ? v.doubleValue
  : "nullValue" in v ? null
  : "timestampValue" in v ? v.timestampValue
  : "mapValue" in v ? Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x)]))
  : "arrayValue" in v ? (v.arrayValue.values ?? []).map(dec)
  : undefined;
const enc = (x) =>
  typeof x === "string" ? { stringValue: x } : typeof x === "boolean" ? { booleanValue: x } : Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
async function cloudDoc(path) {
  const r = await fetch(`${FS}/${path}`, { headers: OWNER });
  if (r.status === 404) return null;
  return dec({ mapValue: { fields: (await r.json()).fields ?? {} } });
}
const cloudTask = (acc, id) => cloudDoc(`users/${acc.uid}/tasks/${id}`);
const cloudWorkspace = (acc) => cloudDoc(`users/${acc.uid}/appData/workspace`);
/** Another device saves these fields ("settings.name" style paths allowed). */
async function otherDeviceSets(path, fields) {
  const body = {};
  for (const [dotted, value] of Object.entries(fields)) {
    const parts = dotted.split(".");
    let at = body;
    parts.slice(0, -1).forEach((p) => {
      at[p] ??= { mapValue: { fields: {} } };
      at = at[p].mapValue.fields;
    });
    at[parts.at(-1)] = enc(value);
  }
  const mask = Object.keys(fields).map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join("&");
  const r = await fetch(`${FS}/${path}?${mask}`, { method: "PATCH", headers: { ...OWNER, "content-type": "application/json" }, body: J({ fields: body }) });
  if (!r.ok) throw new Error(`other device couldn't save ${path}: ${r.status}`);
}
/** Deletes an account's workspace and every record in the cloud (its profile stays). */
async function wipeCloudData(acc) {
  for (const col of sync.DOMAIN_COLLECTIONS) {
    const list = await (await fetch(`${FS}/users/${acc.uid}/${col}?pageSize=300`, { headers: OWNER })).json();
    for (const d of list.documents ?? []) await otherDeviceDeletes(d.name.split("/documents/")[1]);
  }
  await otherDeviceDeletes(`users/${acc.uid}/appData/workspace`);
}
async function otherDeviceDeletes(path) {
  const r = await fetch(`${FS}/${path}`, { method: "DELETE", headers: OWNER });
  if (!r.ok) throw new Error(`other device couldn't delete ${path}: ${r.status}`);
}

// ---------------------------------------------------------------- devices and pages
function device(name) {
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  return { name, dir };
}
/** The pending changes kept on a device for an account, from every page. */
function keptOn(dev, acc) {
  const prefix = `mylifehub:pending:${acc.uid}:`;
  return readdirSync(dev.dir)
    .filter((f) => !f.startsWith("~tmp-"))
    .map((f) => [decodeURIComponent(f), f])
    .filter(([k]) => k.startsWith(prefix))
    .map(([, f]) => JSON.parse(readFileSync(join(dev.dir, f), "utf8")));
}
const keptUnits = (dev, acc) => keptOn(dev, acc).flatMap((j) => j.units);
const keptRecord = (dev, acc, col, id) => keptUnits(dev, acc).find((u) => u.kind === "record" && u.field === col && u.key === id);

async function openPage(dev) {
  const child = fork(PAGE_SCRIPT, [], { env: { ...process.env, MLH_STORAGE_DIR: dev.dir }, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  await new Promise((resolve, reject) => {
    child.once("message", (m) => (m?.ready ? resolve() : reject(new Error("unexpected first message"))));
    child.once("exit", (code) => reject(new Error(`page exited (${code}) before it was ready`)));
  });
  let n = 0;
  const waiting = new Map();
  child.on("message", (m) => {
    const w = m?.id && waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.ok) w.resolve(m.result);
    else w.reject(new Error(m.error));
  });
  const send = (cmd, args, timeoutMs = 45_000) =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`page didn't answer ${cmd} within ${timeoutMs / 1000} s`));
      }, timeoutMs);
      waiting.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
      child.send({ id, cmd, args });
    });
  return {
    signIn: (acc) => send("signIn", { email: acc.email, password: acc.password }),
    offline: () => send("offline"),
    online: () => send("online"),
    call: (fn, ...args) => send("call", { fn, args }),
    addCapture: (id, text) => send("addCapture", { id, text }),
    state: () => send("state"),
    flush: () => send("flush"),
    signOut: () => send("signOut"),
    locks: () => send("locks"),
    conflictsToAnnounce: () => send("conflictsToAnnounce"),
    /** Closes the page the hard way, like the browser ending it: nothing more runs. */
    async kill() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const gone = new Promise((r) => child.once("exit", r));
      child.kill();
      await gone;
    },
  };
}
const taskIn = (state, id) => state.tasks.find((t) => t.id === id);

// ---------------------------------------------------------------- accounts
let accN = 0;
async function account(name, mark, taskCount) {
  const app = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, `seed-${name}-${++accN}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  await warmUp(db);
  const acc = { name, email: `ds-${name}@example.com`, password: `ds-${name}-pw-1`, db };
  const user = (await createUserWithEmailAndPassword(auth, acc.email, acc.password)).user;
  acc.uid = user.uid;
  emu.setDb(db);
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: new Date().toISOString() });
  const s = mock.emptyState();
  s.settings = { ...s.settings, name, currency: "PHP", dueSoonDays: 3 };
  const now = new Date().toISOString();
  s.tasks = Array.from({ length: taskCount }, (_, i) => ({ id: `${mark}${i + 1}`, title: `${name} task ${i + 1}`, priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: now }));
  s.notes = [{ ...SAMPLE.notes[0], id: `${mark}-note`, title: "Groceries", body: "milk" }];
  await sync.writeFullWorkspace(acc.uid, s, false);
  return acc;
}
const A = await account("ana", "a", 40);
const B = await account("ben", "b", 5);
const C = await account("cyd", "c", 5);
console.log("seeded accounts ana, ben, cyd");
const phone = device("phone");

/** Opens a page on `dev`, signs `acc` in and returns it with what was recovered. */
async function reopen(dev, acc) {
  const page = await openPage(dev);
  const res = await page.signIn(acc);
  return { page, recovery: res.recovery };
}

try {
  // ======================================================================
  console.log("\n[DS1] Ticked offline, then the app closed after 0, 0.3, 1 or 2.5 seconds (each twice)");
  const timings = [0, 300, 1000, 2500, 0, 300, 1000, 2500];
  let { page } = await reopen(phone, A);
  for (const [i, wait] of timings.entries()) {
    const id = `a${i + 1}`;
    await page.offline();
    await page.call("toggleTask", id);
    if (wait) await sleep(wait);
    await page.kill();
    const label = `closed ${wait / 1000} s after ticking "${id}"`;
    await check(`${label}: the tick is kept on the device`, () => must(keptRecord(phone, A, "tasks", id)?.value?.completed === true, J(keptUnits(phone, A).map((u) => u.key))));
    await check(`${label}: …and the cloud doesn't have it yet (it was offline)`, async () => must((await cloudTask(A, id)).completed === false, "cloud already has it"));
    const next = await reopen(phone, A);
    page = next.page;
    await check(`${label}: reopened online, the tick is back on screen (recovered, no conflict)`, async () => {
      const s = await page.state();
      return must(taskIn(s, id)?.completed === true && next.recovery?.applied >= 1 && next.recovery.conflicts.length === 0, J(next.recovery));
    });
    await check(`${label}: …it reaches the cloud, and nothing is left waiting on the device afterwards`, async () => {
      must(await page.flush(), "upload not confirmed");
      return must((await cloudTask(A, id)).completed === true, "cloud doesn't have it") && must(keptOn(phone, A).length === 0, `still kept: ${J(keptUnits(phone, A))}`);
    });
  }

  // ======================================================================
  console.log("\n[DS2] Ticked online, then the app closed at once (twice)");
  for (const id of ["a9", "a10"]) {
    await page.call("toggleTask", id);
    await page.kill();
    await check(`"${id}": kept on the device until the cloud confirms`, () => must(keptRecord(phone, A, "tasks", id)?.value?.completed === true, "not kept"));
    ({ page } = await reopen(phone, A));
    await check(`"${id}": after reopening it is done, on screen and in the cloud; nothing left waiting`, async () => {
      must(await page.flush(), "upload not confirmed");
      return must(taskIn(await page.state(), id)?.completed === true && (await cloudTask(A, id)).completed === true && keptOn(phone, A).length === 0, "lost");
    });
  }

  // ======================================================================
  console.log("\n[DS3] Several edits to the same task offline, then closed at once");
  {
    await page.offline();
    const t = taskIn(await page.state(), "a11");
    await page.call("upsert", "tasks", { ...t, title: "first rename" });
    await page.call("toggleTask", "a11");
    await page.call("upsert", "tasks", { ...taskIn(await page.state(), "a11"), title: "final name" });
    await page.kill();
    await check("one change is kept for the task, with the final name and the tick", () => {
      const kept = keptUnits(phone, A).filter((u) => u.key === "a11");
      return must(kept.length === 1 && kept[0].value.title === "final name" && kept[0].value.completed === true, J(kept));
    });
    ({ page } = await reopen(phone, A));
    await check("reopened: the cloud has the final name and the tick", async () => {
      must(await page.flush(), "upload not confirmed");
      const c = await cloudTask(A, "a11");
      return must(c.title === "final name" && c.completed === true, J(c));
    });
  }

  // ======================================================================
  console.log("\n[DS4] The same task changed on another device meanwhile");
  {
    await page.offline();
    await page.call("upsert", "tasks", { ...taskIn(await page.state(), "a12"), title: "renamed on the phone" });
    await page.call("toggleTask", "a13");
    await page.kill();
    await otherDeviceSets(`users/${A.uid}/tasks/a12`, { title: "renamed on the laptop" });
    let rec;
    ({ page, recovery: rec } = await reopen(phone, A));
    await check("the laptop's newer name is kept (not overwritten); the phone's change is reported as not applied", async () => {
      const s = await page.state();
      return must(taskIn(s, "a12").title === "renamed on the laptop" && rec.conflicts.some((c) => c.key === "a12"), J(rec));
    });
    await check("the phone's other change (a different task) is applied", async () => must(taskIn(await page.state(), "a13").completed === true, "not applied"));
    await check("cloud: laptop's name stays, the other tick arrives; nothing left waiting", async () => {
      must(await page.flush(), "upload not confirmed");
      const [x, y] = [await cloudTask(A, "a12"), await cloudTask(A, "a13")];
      return must(x.title === "renamed on the laptop" && y.completed === true && keptOn(phone, A).length === 0, J({ x, y }));
    });
  }

  // ======================================================================
  console.log("\n[DS4b] The same, with the reopened page uploading before its live updates start");
  {
    await page.offline();
    await page.call("upsert", "tasks", { ...taskIn(await page.state(), "a23"), title: "renamed on the phone" });
    await page.call("toggleTask", "a24");
    await page.kill();
    await check("both changes are kept on the device", () => {
      const keys = keptUnits(phone, A).map((u) => u.key);
      return must(keys.includes("a23") && keys.includes("a24"), J(keys));
    });
    await otherDeviceSets(`users/${A.uid}/tasks/a23`, { title: "renamed on the laptop" });
    let rec;
    ({ page, recovery: rec } = await reopen(phone, A));
    // Uploaded at once, while the page's live updates are still starting: the tick must never be
    // taken back by them (it is this device's change, not an older copy of the cloud's).
    const uploaded = page.flush();
    const shown = [];
    for (let i = 0; i < 25; i++) {
      shown.push(taskIn(await page.state(), "a24")?.completed === true);
      await sleep(60);
    }
    const confirmed = await uploaded;
    await check("only the rename both devices made is reported as not applied; the other change is applied", () =>
      must(rec.applied === 1 && rec.conflicts.length === 1 && rec.conflicts[0].key === "a23", J(rec)));
    await check("the tick stays shown the whole time the upload and the first live updates arrive", () => must(shown.every(Boolean), shown.map(Number).join("")));
    await check("cloud: the laptop's name and the tick; nothing left waiting", async () => {
      must(confirmed, "upload not confirmed");
      const [x, y] = [await cloudTask(A, "a23"), await cloudTask(A, "a24")];
      return must(x.title === "renamed on the laptop" && y.completed === true && keptOn(phone, A).length === 0, J({ x: x.title, y: y.completed, kept: keptUnits(phone, A).map((u) => u.key) }));
    });
  }

  // ======================================================================
  console.log("\n[DS5] Deleted records stay deleted");
  {
    await page.offline();
    await page.call("remove", "tasks", "a14");
    await page.call("upsert", "tasks", { ...taskIn(await page.state(), "a15"), title: "edited on the phone" });
    await page.call("remove", "tasks", "a16");
    await page.kill();
    await check("the deletions and the edit are kept on the device", () => {
      const k = (id) => keptRecord(phone, A, "tasks", id);
      return must(k("a14")?.deleted && k("a15")?.value?.title === "edited on the phone" && k("a16")?.deleted, J(keptUnits(phone, A)));
    });
    await otherDeviceDeletes(`users/${A.uid}/tasks/a15`);
    await otherDeviceSets(`users/${A.uid}/tasks/a16`, { title: "renamed on the laptop after the phone deleted it" });
    let rec;
    ({ page, recovery: rec } = await reopen(phone, A));
    const s = await page.state();
    await check("deleted on the phone (unchanged elsewhere): deleted, on screen and in the cloud", async () => {
      must(await page.flush(), "upload not confirmed");
      return must(!taskIn(s, "a14") && (await cloudTask(A, "a14")) === null, "came back");
    });
    await check("deleted on the laptop, edited on the phone: stays deleted (not brought back)", async () =>
      must(!taskIn(s, "a15") && (await cloudTask(A, "a15")) === null && rec.conflicts.some((c) => c.key === "a15"), J(rec)));
    await check("deleted on the phone, then changed on the laptop: the laptop's newer version is kept", async () =>
      must(taskIn(s, "a16")?.title.includes("laptop") && (await cloudTask(A, "a16"))?.title.includes("laptop"), "lost the laptop's change"));
    await check("nothing left waiting on the device", () => must(keptOn(phone, A).length === 0, J(keptUnits(phone, A))));
  }

  // ======================================================================
  console.log("\n[DS6] Settings: each setting on its own");
  {
    await page.offline();
    await page.call("updateSettings", { currency: "USD" });
    await page.call("updateSettings", { dueSoonDays: 5 });
    await page.kill();
    await check("both settings are kept on the device, each as its own change", () => {
      const keys = keptUnits(phone, A).filter((u) => u.field === "settings").map((u) => u.key).sort();
      return must(J(keys) === J(["currency", "dueSoonDays"]), J(keys));
    });
    await otherDeviceSets(`users/${A.uid}/appData/workspace`, { "settings.name": "Ana from the laptop", "settings.dueSoonDays": 7 });
    let rec;
    ({ page, recovery: rec } = await reopen(phone, A));
    await check("phone's currency applied; laptop's name kept; the setting both changed keeps the laptop's", async () => {
      const st = (await page.state()).settings;
      return must(st.currency === "USD" && st.name === "Ana from the laptop" && st.dueSoonDays === 7 && rec.conflicts.some((c) => c.key === "dueSoonDays"), J({ st: { c: st.currency, n: st.name, d: st.dueSoonDays }, rec }));
    });
    await check("cloud: currency USD, the laptop's name and due-soon days", async () => {
      must(await page.flush(), "upload not confirmed");
      const st = (await cloudWorkspace(A)).settings;
      return must(st.currency === "USD" && st.name === "Ana from the laptop" && st.dueSoonDays === 7 && keptOn(phone, A).length === 0, J({ c: st.currency, n: st.name, d: st.dueSoonDays }));
    });
  }

  // ======================================================================
  console.log("\n[DS7] Other kinds of data, offline, closed at once");
  {
    await page.offline();
    const now = new Date().toISOString();
    await page.call("upsert", "bills", { ...SAMPLE.bills[0], id: "ds-bill", name: "Internet" });
    await page.call("upsert", "expenses", { ...SAMPLE.expenses[0], id: "ds-exp", title: "Lunch" });
    const note = (await page.state()).notes.find((x) => x.id === "a-note");
    await page.call("upsert", "notes", { ...note, body: "milk, eggs", updatedAt: now });
    await page.addCapture("ds-cap", "call the dentist");
    await page.call("markNotifRead", ["ds-notif"]);
    await page.kill();
    await check("all five are kept on the device", () => {
      const u = keptUnits(phone, A);
      const has = (f, k) => u.some((x) => x.field === f && x.key === k);
      return must(has("bills", "ds-bill") && has("expenses", "ds-exp") && has("notes", "a-note") && has("captures", "ds-cap") && has("notifRead", "ds-notif"), J(u.map((x) => [x.field, x.key])));
    });
    ({ page } = await reopen(phone, A));
    await check("cloud: the bill, the expense, the note edit, the brain-dump note (first) and the read marker", async () => {
      must(await page.flush(), "upload not confirmed");
      const ws = await cloudWorkspace(A);
      const bill = await cloudDoc(`users/${A.uid}/bills/ds-bill`);
      const exp = await cloudDoc(`users/${A.uid}/expenses/ds-exp`);
      const nt = await cloudDoc(`users/${A.uid}/notes/a-note`);
      return must(bill?.name === "Internet" && exp?.title === "Lunch" && nt?.body === "milk, eggs" && ws.captures?.[0]?.id === "ds-cap" && ws.notifRead?.["ds-notif"] === true && keptOn(phone, A).length === 0, J({ bill: !!bill, exp: !!exp, note: nt?.body, cap: ws.captures?.[0]?.id, read: ws.notifRead }));
    });
  }

  // ======================================================================
  console.log("\n[DS8] Reconnecting while the app stays open");
  {
    await page.offline();
    await page.call("toggleTask", "a17");
    await sleep(1500);
    await check("while offline the tick stays kept on the device (not confirmed yet)", async () => must(keptRecord(phone, A, "tasks", "a17") && (await cloudTask(A, "a17")).completed === false, "not kept"));
    await page.online();
    await check("back online: the cloud has it, and only then is it no longer kept", async () => {
      must(await page.flush(), "upload not confirmed");
      return must((await cloudTask(A, "a17")).completed === true && keptOn(phone, A).length === 0, J(keptUnits(phone, A)));
    });
  }

  // ======================================================================
  console.log("\n[DS9] Account switching and sign-out");
  {
    await page.offline();
    await page.call("toggleTask", "a18");
    await page.kill();
    page = await openPage(phone);
    const bRes = await page.signIn(B);
    await check("another account signs in on the same device: none of the first account's data or changes", async () => {
      const s = await page.state();
      return must(!s.tasks.some((t) => t.id.startsWith("a")) && bRes.recovery === null && keptRecord(phone, A, "tasks", "a18"), J({ tasks: s.tasks.map((t) => t.id), rec: bRes.recovery }));
    });
    await check("…its cloud data is untouched by the first account's kept change", async () => must((await cloudTask(B, "a18")) === null, "leaked"));
    await page.call("toggleTask", "b1");
    await check("it signs out after its own change is confirmed: nothing of it is left kept", async () => {
      await page.signOut();
      return must((await cloudTask(B, "b1")).completed === true && keptOn(phone, B).length === 0, J(keptUnits(phone, B)));
    });
    await page.signIn(A);
    await check("the first account signs in again on that page: its kept change is applied and reaches the cloud", async () => {
      must(taskIn(await page.state(), "a18")?.completed === true, "not recovered");
      must(await page.flush(), "upload not confirmed");
      return must((await cloudTask(A, "a18")).completed === true && keptOn(phone, A).length === 0, "not in cloud");
    });
    await page.offline();
    await page.call("toggleTask", "a19");
    void page.signOut().catch(() => {}); // offline: signing out waits for the upload…
    await sleep(800);
    await page.kill(); // …and the app is closed before it could finish
    await check("signing out offline, closed before it finished: the change is still kept", () => must(keptRecord(phone, A, "tasks", "a19")?.value?.completed === true, "lost"));
    ({ page } = await reopen(phone, A));
    await check("…and applied at the next sign-in, then in the cloud", async () => {
      must(await page.flush(), "upload not confirmed");
      return must((await cloudTask(A, "a19")).completed === true && keptOn(phone, A).length === 0, "lost");
    });
  }

  // ======================================================================
  console.log("\n[DS10] Uploads sent but never confirmed");
  {
    await page.offline();
    await page.call("upsert", "tasks", { ...taskIn(await page.state(), "a20"), title: "v1" });
    await sleep(700); // the upload of v1 has started (offline, so never confirmed)
    await page.call("upsert", "tasks", { ...taskIn(await page.state(), "a20"), title: "v2" });
    await sleep(700);
    await page.kill();
    // The v1 upload did reach the server before the page ended (only the confirmation was lost).
    await otherDeviceSets(`users/${A.uid}/tasks/a20`, { title: "v1" });
    let rec;
    ({ page, recovery: rec } = await reopen(phone, A));
    await check("the cloud holding this device's own unconfirmed v1 is not mistaken for another device: v2 is applied", async () => {
      must(taskIn(await page.state(), "a20").title === "v2" && rec.conflicts.length === 0, J(rec));
      must(await page.flush(), "upload not confirmed");
      return must((await cloudTask(A, "a20")).title === "v2", "cloud not v2");
    });
  }

  // ======================================================================
  console.log("\n[DS11] Two tabs of the same account, both closed");
  {
    await page.kill();
    const tab1 = (await reopen(phone, A)).page;
    const tab2 = (await reopen(phone, A)).page;
    await tab1.offline();
    await tab2.offline();
    await tab1.call("toggleTask", "a21");
    await tab2.call("toggleTask", "a22");
    await tab1.kill();
    await tab2.kill();
    await check("each tab's change is kept separately (neither overwrote the other)", () => must(keptRecord(phone, A, "tasks", "a21") && keptRecord(phone, A, "tasks", "a22") && keptOn(phone, A).length === 2, J(keptOn(phone, A).map((j) => j.page))));
    ({ page } = await reopen(phone, A));
    await check("reopened: both are applied and reach the cloud; the closed tabs' copies are removed", async () => {
      must(await page.flush(), "upload not confirmed");
      return must((await cloudTask(A, "a21")).completed && (await cloudTask(A, "a22")).completed && keptOn(phone, A).length === 0, J(keptOn(phone, A)));
    });
  }

  // ======================================================================
  console.log("\n[DS12] Account deletion: nothing kept for it is left or brought back");
  {
    await page.kill();
    // Two tabs open at once (a page that signs in recovers what closed pages kept).
    const tabs = [(await reopen(phone, C)).page, (await reopen(phone, C)).page];
    for (const [i, p] of tabs.entries()) {
      await p.offline();
      await p.call("toggleTask", `c${i + 1}`);
    }
    for (const p of tabs) await p.kill();
    const pb = (await reopen(phone, B)).page;
    await pb.offline();
    await pb.call("toggleTask", "b2");
    await pb.kill();
    await check("before: two pages' changes kept for the account, one for another account", () => must(keptOn(phone, C).length === 2 && keptOn(phone, B).length === 1, `${keptOn(phone, C).length} / ${keptOn(phone, B).length}`));
    const p = await openPage(phone);
    await p.call("forgetAccountLocally", C.uid);
    await check("removing the deleted account from this device removes all its kept changes, and only its", () => must(keptOn(phone, C).length === 0 && keptOn(phone, B).length === 1, `${keptOn(phone, C).length} / ${keptOn(phone, B).length}`));
    await p.kill();
    // An account whose data is gone from the cloud (deleted elsewhere) while this device kept a change.
    const p2 = (await reopen(phone, C)).page;
    await p2.offline();
    await p2.call("toggleTask", "c3");
    await p2.kill();
    // The account's data is wiped in the cloud. The app's own account deletion also removes this
    // device's cached copy of the workspace (forgetAccountLocally); here only the kept changes remain.
    await wipeCloudData(C);
    rmSync(join(phone.dir, encodeURIComponent(`mylifehub:cache:${C.uid}`)), { force: true });
    const p3 = await openPage(phone);
    await p3.signIn(C);
    await check("account data deleted in the cloud: the kept change is dropped, nothing is recreated", async () => {
      await sleep(1500);
      return must(keptOn(phone, C).length === 0 && (await cloudTask(C, "c3")) === null && (await cloudWorkspace(C)) === null, "kept or recreated");
    });
    await p3.kill();
    // Ben's kept change from above is still recovered normally.
    const p4 = (await reopen(phone, B)).page;
    await check("the other account's kept change is still applied", async () => {
      must(await p4.flush(), "upload not confirmed");
      return must((await cloudTask(B, "b2")).completed === true && keptOn(phone, B).length === 0, "lost");
    });
    await p4.kill();
  }

  /** The lock a page holds while it keeps unconfirmed changes for an account (named like its storage key). */
  const lockOf = (acc, journal) => `mylifehub:pending:${acc.uid}:${journal.page}`;
  const keptPageOf = (acc, col, id) => keptOn(phone, acc).find((j) => j.units.some((u) => u.kind === "record" && u.field === col && u.key === id));

  // ======================================================================
  console.log("\n[DS13] A tab signing in while another tab is open leaves that tab's changes to it");
  {
    const t1 = (await reopen(phone, A)).page;
    await t1.offline();
    await t1.call("toggleTask", "a30");
    const t1Kept = keptPageOf(A, "tasks", "a30");
    await check("the open tab with an unconfirmed change holds its lock", async () => must(!!t1Kept && (await t1.locks()).includes(lockOf(A, t1Kept)), J(await t1.locks())));
    const { page: t2, recovery: rec2 } = await reopen(phone, A);
    await check("a second tab signing in meanwhile doesn't take over the open tab's change", async () => {
      const done = taskIn(await t2.state(), "a30").completed;
      must(!done && rec2 === null, J({ shownDone: done, rec2 }));
      return must(keptRecord(phone, A, "tasks", "a30")?.value?.completed === true && keptOn(phone, A).length === 1, J(keptOn(phone, A).map((j) => j.page)));
    });
    await check("…and doesn't upload it: a second copy sent later could overwrite a newer edit in the first tab", async () => {
      await t2.flush();
      await sleep(500);
      return must(!(await cloudTask(A, "a30")).completed, "uploaded by the second tab");
    });
    await t1.online();
    await check("the open tab uploads its own change once back online; nothing is left kept and its lock is released", async () => {
      must(await t1.flush(), "upload not confirmed");
      await sleep(300);
      return must((await cloudTask(A, "a30")).completed && keptOn(phone, A).length === 0 && !(await t2.locks()).includes(lockOf(A, t1Kept)), J({ kept: keptOn(phone, A).length, locks: await t2.locks() }));
    });
    await t1.offline();
    await t1.call("toggleTask", "a31");
    const t1Kept2 = keptPageOf(A, "tasks", "a31");
    await check("(the tab holds its lock again while that change is unconfirmed)", async () => must(!!t1Kept2 && (await t2.locks()).includes(lockOf(A, t1Kept2)), J(await t2.locks())));
    await t1.kill();
    await check("a tab closed before its change was confirmed: the change stays kept, and its lock is gone", async () => must(keptRecord(phone, A, "tasks", "a31")?.value?.completed === true && !(await t2.locks()).includes(lockOf(A, t1Kept2)), "lost or still locked"));
    const { page: t3, recovery: rec3 } = await reopen(phone, A); // t2 is still open
    await check("…the next tab signing in recovers it (with another tab still open) and uploads it", async () => {
      must(rec3?.applied >= 1, J(rec3));
      must(await t3.flush(), "upload not confirmed");
      return must((await cloudTask(A, "a31")).completed && keptOn(phone, A).length === 0, J(keptOn(phone, A)));
    });
    await t2.kill();
    await t3.kill();
  }

  // ======================================================================
  console.log("\n[DS14] Switching accounts in an open page that has unconfirmed changes");
  {
    const p = (await reopen(phone, A)).page;
    await p.offline();
    await p.call("toggleTask", "a32");
    const pKept = keptPageOf(A, "tasks", "a32");
    await p.signIn(B); // the same page, now Ben (e.g. after signing in as Ben in another tab)
    await check("the new account sees none of the first account's data, and nothing of it is kept for the new account", async () => {
      const s = await p.state();
      must(!s.tasks.some((t) => t.id.startsWith("a")), "first account's data shown");
      return must(keptOn(phone, B).length === 0 && keptRecord(phone, A, "tasks", "a32")?.value?.completed === true, J({ ben: keptOn(phone, B).length, anaKept: !!keptRecord(phone, A, "tasks", "a32") }));
    });
    await check("…the page no longer holds the first account's lock (its change is free to be recovered)", async () => must(!!pKept && !(await p.locks()).includes(lockOf(A, pKept)), J(await p.locks())));
    await check("…and the first account's change didn't reach the new account's cloud data", async () => must((await cloudTask(B, "a32")) === null, "leaked"));
    const { page: q, recovery: recQ } = await reopen(phone, A); // another page, while p is still open as Ben
    await check("another page signing in to the first account recovers that change, into that account only", async () => {
      must(recQ?.applied >= 1, J(recQ));
      must(await q.flush(), "upload not confirmed");
      return must((await cloudTask(A, "a32")).completed && keptOn(phone, A).length === 0 && (await cloudTask(B, "a32")) === null, J(keptOn(phone, A)));
    });
    await q.kill();
    // A kept change that another device changed first: reported to that account's app only.
    const keptThenChangedElsewhere = async (id) => {
      const r = (await reopen(phone, A)).page;
      await r.offline();
      await r.call("toggleTask", id);
      await r.kill();
      await otherDeviceSets(`users/${A.uid}/tasks/${id}`, { title: `${id} changed elsewhere` });
    };
    await keptThenChangedElsewhere("a33");
    const s1 = (await reopen(phone, A)).page;
    await check("a kept change another device changed first is reported to that account's app", async () => must((await s1.conflictsToAnnounce()) === 1, "not reported"));
    await s1.kill();
    await keptThenChangedElsewhere("a34");
    await p.signIn(A); // the conflict is found while the app's message isn't showing yet…
    await p.signIn(B); // …and the page switches to Ben right away
    await check("…but never to the next account signed in on that page", async () => must((await p.conflictsToAnnounce()) === 0, "carried over"));
    await p.kill();
  }
} catch (e) {
  fail++;
  failures.push("test crashed");
  console.log("CRASH", e);
} finally {
  reportHarnessStorage([phone.dir]);
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
  for (const acc of [A, B, C]) await terminate(acc.db).catch(() => {});
  process.exit(fail ? 1 : 0);
}
