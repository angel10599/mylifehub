// Emulator tests for live updates between browsers: what one browser saves shows in another browser
// signed in to the same account, without reloading, in both directions, and never at the cost of
// data: no change still waiting in a browser is overwritten, nothing is doubled, nothing deleted
// by mistake, no browser's older copy of the account-wide settings and lists overwrites newer ones,
// and nothing crosses to another account.
//
// "Edge" and "Chrome" are two pages on two devices: each is the app's real store in its own process
// (tests/support/store-page.mjs) with its own localStorage folder and its own Firestore client.
// Run: npm run test:emulator (inside `firebase emulators:exec`).
import { fork } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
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
const SAMPLE = mock.seedState();

const OUT = join(OUTPUT_DIR, "live-sync");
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
const must = (cond, msg) => {
  if (!cond) throw new Error(msg);
  return true;
};

// ---------------------------------------------------------------- the cloud, read directly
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
async function cloudDoc(path) {
  const r = await fetch(`${FS}/${path}`, { headers: OWNER });
  if (r.status === 404) return null;
  return dec({ mapValue: { fields: (await r.json()).fields ?? {} } });
}
const cloudTask = (acc, id) => cloudDoc(`users/${acc.uid}/tasks/${id}`);
const cloudWorkspace = (acc) => cloudDoc(`users/${acc.uid}/appData/workspace`);
/** Ids of an account's documents in one record collection, as the cloud holds them. */
async function cloudIds(acc, col) {
  const list = await (await fetch(`${FS}/users/${acc.uid}/${col}?pageSize=300`, { headers: OWNER })).json();
  return (list.documents ?? []).map((d) => d.name.split("/").at(-1));
}

// ---------------------------------------------------------------- devices and pages
function device(name) {
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  return { name, dir };
}
const pages = [];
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
  const page = {
    name: dev.name,
    signIn: (acc) => send("signIn", { email: acc.email, password: acc.password }),
    offline: () => send("offline"),
    online: () => send("online"),
    call: (fn, ...args) => send("call", { fn, args }),
    addCapture: (id, text) => send("addCapture", { id, text }),
    state: () => send("state"),
    flush: () => send("flush"),
    signOut: () => send("signOut"),
    files: () => send("files"),
    async kill() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const gone = new Promise((r) => child.once("exit", r));
      child.kill();
      await gone;
    },
  };
  pages.push(page);
  return page;
}
const taskIn = (state, id) => state.tasks.find((t) => t.id === id);
const ids = (list) => list.map((x) => x.id);
const newTask = (id, title) => ({ id, title, priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: new Date().toISOString() });

/** Waits (without reloading anything) until `page`'s workspace satisfies `pred`; returns how long it took. */
async function until(page, pred, what, timeoutMs = 8000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    last = await page.state();
    if (pred(last)) return `${page.name}: ${Date.now() - start} ms`;
    await sleep(100);
  }
  throw new Error(`${page.name} didn't show ${what} within ${timeoutMs / 1000} s`);
}

// ---------------------------------------------------------------- accounts
let accN = 0;
async function account(name, mark, taskCount) {
  const app = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, `seed-${name}-${++accN}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  await warmUp(db);
  const acc = { name, email: `ls-${name}@example.com`, password: `ls-${name}-pw-1`, db };
  const user = (await createUserWithEmailAndPassword(auth, acc.email, acc.password)).user;
  acc.uid = user.uid;
  emu.setDb(db);
  await sync.syncUserProfile(user);
  await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: new Date().toISOString() });
  const s = mock.emptyState();
  s.settings = { ...s.settings, name, currency: "PHP", dueSoonDays: 3 };
  s.tasks = Array.from({ length: taskCount }, (_, i) => newTask(`${mark}${i + 1}`, `${name} task ${i + 1}`));
  s.captures = [{ id: `${mark}-cap0`, text: "seeded note", createdAt: new Date().toISOString() }];
  await sync.writeFullWorkspace(acc.uid, s, false);
  return acc;
}
const L = await account("lee", "l", 6);
const K = await account("kim", "k", 3);
console.log("seeded accounts lee, kim");

/** A JPEG data URL of exactly `bytes` bytes (the rules check the file signature). */
function img(bytes, seed = "A") {
  const buf = Buffer.alloc(bytes, seed.charCodeAt(0));
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(buf, 0);
  return "data:image/jpeg;base64," + buf.toString("base64");
}

try {
  const edge = await openPage(device("edge"));
  const chrome = await openPage(device("chrome"));
  await edge.signIn(L);
  await chrome.signIn(L);

  // ======================================================================
  console.log("\n[LS1] A task created in one browser appears in the other without reloading");
  await edge.call("upsert", "tasks", newTask("ls-e1", "made in Edge"));
  await check("created in Edge → shows in Chrome", () => until(chrome, (s) => taskIn(s, "ls-e1")?.title === "made in Edge", "Edge's new task"));
  await chrome.call("upsert", "tasks", newTask("ls-c1", "made in Chrome"));
  await check("created in Chrome → shows in Edge", () => until(edge, (s) => taskIn(s, "ls-c1")?.title === "made in Chrome", "Chrome's new task"));

  // ======================================================================
  console.log("\n[LS2] Edits arrive automatically, both ways");
  await edge.call("upsert", "tasks", { ...taskIn(await edge.state(), "ls-c1"), title: "renamed in Edge" });
  await check("renamed in Edge → Chrome shows the new name", () => until(chrome, (s) => taskIn(s, "ls-c1")?.title === "renamed in Edge", "the new name"));
  await chrome.call("toggleTask", "ls-e1");
  await check("ticked in Chrome → Edge shows it done", () => until(edge, (s) => taskIn(s, "ls-e1")?.completed === true, "the tick"));
  await edge.call("updateSettings", { name: "Lee (Edge)" });
  await check("a setting changed in Edge → Chrome shows it", () => until(chrome, (s) => s.settings.name === "Lee (Edge)", "the new name setting"));
  await chrome.addCapture("ls-cap-c1", "from Chrome");
  await check("a brain-dump note added in Chrome → Edge shows it", () => until(edge, (s) => s.captures.some((c) => c.id === "ls-cap-c1"), "the note"));

  // ======================================================================
  console.log("\n[LS3] Deletions arrive, both ways");
  await edge.call("remove", "tasks", "ls-c1");
  await check("deleted in Edge → gone in Chrome", () => until(chrome, (s) => !taskIn(s, "ls-c1"), "the deletion"));
  await chrome.call("remove", "tasks", "ls-e1");
  await check("deleted in Chrome → gone in Edge", () => until(edge, (s) => !taskIn(s, "ls-e1"), "the deletion"));

  // ======================================================================
  console.log("\n[LS4] Nothing is uploaded back (no echo), nothing doubled");
  {
    await edge.call("upsert", "tasks", newTask("ls-e2", "echo check"));
    must(await edge.flush(), "Edge's upload not confirmed");
    const before = (await cloudTask(L, "ls-e2"))?.syncedAt;
    await edge.addCapture("ls-cap-e1", "echo check note");
    must(await edge.flush(), "Edge's upload not confirmed");
    const wsBefore = (await cloudWorkspace(L)).updatedAt;
    await until(chrome, (s) => taskIn(s, "ls-e2") && s.captures.some((c) => c.id === "ls-cap-e1"), "Edge's task and note");
    await sleep(1500);
    await check("Chrome received the task and the note but wrote neither back", async () => {
      const after = (await cloudTask(L, "ls-e2"))?.syncedAt;
      const wsAfter = (await cloudWorkspace(L)).updatedAt;
      return must(before && after === before && wsAfter === wsBefore, J({ before, after, wsBefore, wsAfter }));
    });
    await check("both browsers have nothing waiting to upload", async () => must((await edge.flush()) && (await chrome.flush()), "something left"));
  }

  // ======================================================================
  console.log("\n[LS5] A change still waiting in one browser is never overwritten by a live update");
  {
    await edge.offline();
    await edge.call("upsert", "tasks", { ...taskIn(await edge.state(), "ls-e2"), title: "Edge, offline" });
    await edge.addCapture("ls-cap-e2", "written in Edge while offline");
    await chrome.call("upsert", "tasks", { ...taskIn(await chrome.state(), "ls-e2"), title: "Chrome, online" });
    await chrome.call("upsert", "tasks", newTask("ls-c3", "Chrome, meanwhile"));
    await chrome.addCapture("ls-cap-c2", "written in Chrome meanwhile");
    must(await chrome.flush(), "Chrome's upload not confirmed");
    await sleep(1000);
    await check("while offline, Edge keeps its own version and shows nothing from its offline cache", async () => {
      const s = await edge.state();
      return must(taskIn(s, "ls-e2").title === "Edge, offline" && !taskIn(s, "ls-c3") && s.captures.some((c) => c.id === "ls-cap-e2"), J({ t: taskIn(s, "ls-e2").title, c3: !!taskIn(s, "ls-c3") }));
    });
    await edge.online();
    await check("back online, Edge receives Chrome's other changes…", () => until(edge, (s) => taskIn(s, "ls-c3") && s.captures.some((c) => c.id === "ls-cap-c2"), "Chrome's new task and note"));
    await check("…while its own waiting rename and note are kept (not replaced by Chrome's)", async () => {
      const s = await edge.state();
      return must(taskIn(s, "ls-e2").title === "Edge, offline" && s.captures.some((c) => c.id === "ls-cap-e2"), J({ t: taskIn(s, "ls-e2").title }));
    });
    await check("Edge's change then reaches the cloud (the later change wins), and Chrome shows it", async () => {
      must(await edge.flush(), "Edge's upload not confirmed");
      must((await cloudTask(L, "ls-e2")).title === "Edge, offline", "cloud doesn't have Edge's rename");
      return until(chrome, (s) => taskIn(s, "ls-e2")?.title === "Edge, offline" && s.captures.some((c) => c.id === "ls-cap-e2"), "Edge's rename and note");
    });
    await check("both brain-dump notes made meanwhile are in the cloud", async () => {
      const caps = ids((await cloudWorkspace(L)).captures);
      return must(caps.includes("ls-cap-e2") && caps.includes("ls-cap-c2"), J(caps));
    });
  }

  // ======================================================================
  console.log("\n[LS6] Background changes in a browser with an older copy overwrite nothing newer");
  {
    await edge.offline(); // Edge's copy of the account goes out of date
    await chrome.call("updateSettings", { dueSoonDays: 9 });
    await chrome.call("saveCustomTheme", { id: "ls-theme", name: "Chrome theme", palette: {}, style: {} });
    await chrome.addCapture("ls-cap-c3", "Chrome, while Edge was away");
    must(await chrome.flush(), "Chrome's upload not confirmed");
    // Edge, still holding the old settings, themes and notes, has an alarm go off and a notification shown.
    const occ = "task:l1:2026-12-03:09:00";
    await edge.call("recordAlarmEvent", {
      occKey: occ, kind: "task", refId: "l1", title: "lee task 1", scheduledAt: new Date().toISOString(),
      status: "active", message: "It's time", link: "/tasks", markActed: false,
    });
    await edge.call("markToasted", ["ls-notif"]);
    await edge.online();
    await check("Edge's background changes reach the cloud", async () => {
      must(await edge.flush(), "Edge's upload not confirmed");
      const ws = await cloudWorkspace(L);
      return must(ws.alarmStates?.[occ] && ws.alarmHistory?.some((h) => h.occKey === occ) && ws.notifToasted?.["ls-notif"] === true, J({ st: !!ws.alarmStates?.[occ], toasted: ws.notifToasted }));
    });
    await check("…without overwriting Chrome's newer setting, theme and note", async () => {
      const ws = await cloudWorkspace(L);
      return must(ws.settings.dueSoonDays === 9 && ws.settings.name === "Lee (Edge)" && ws.themes.custom.some((t) => t.id === "ls-theme") && ids(ws.captures).includes("ls-cap-c3"), J({ due: ws.settings.dueSoonDays, themes: ids(ws.themes.custom), caps: ids(ws.captures) }));
    });
    await check("Edge catches up with Chrome's changes", () => until(edge, (s) => s.settings.dueSoonDays === 9 && s.themes.custom.some((t) => t.id === "ls-theme") && s.captures.some((c) => c.id === "ls-cap-c3"), "Chrome's setting, theme and note"));
    await check("Chrome shows Edge's alarm state and notification flag", () => until(chrome, (s) => s.alarmStates[occ] && s.notifToasted["ls-notif"] && s.alarmHistory.some((h) => h.occKey === occ), "Edge's alarm state"));
  }

  // ======================================================================
  console.log("\n[LS7] Changes in the cloud are never taken from the offline cache");
  {
    await edge.offline();
    await chrome.call("remove", "tasks", "l2");
    must(await chrome.flush(), "Chrome's upload not confirmed");
    await sleep(1500);
    await check("offline, Edge still shows a task deleted in Chrome (nothing removed on the cache's word)", async () => must(!!taskIn(await edge.state(), "l2"), "removed while offline"));
    await edge.online();
    await check("back online, the deletion arrives", () => until(edge, (s) => !taskIn(s, "l2"), "the deletion"));
  }

  // ======================================================================
  console.log("\n[LS8] Images saved in one browser show in the other");
  {
    const wish = { ...SAMPLE.wishlist[0], id: "ls-wish" };
    delete wish.image;
    const ref = await chrome.call("saveItemImage", { parentKind: "wishlist", parentId: wish.id, nextImage: img(2000, "W"), label: "Lamp" });
    await chrome.call("upsert", "wishlist", { ...wish, image: ref });
    must(await chrome.flush(), "Chrome's upload not confirmed");
    const fileId = String(ref).replace(/^file:/, "");
    await check("the item arrives in Edge…", () => until(edge, (s) => s.wishlist.some((w) => w.id === wish.id && w.image === ref), "the wishlist item"));
    await check("…with its image loaded", async () => {
      const start = Date.now();
      while (Date.now() - start < 8000) {
        if ((await edge.files()).includes(fileId)) return `${Date.now() - start} ms`;
        await sleep(100);
      }
      throw new Error(`image ${fileId} not loaded`);
    });
  }

  // ======================================================================
  console.log("\n[LS9] Nothing doubled: both browsers and the cloud hold the same records, once each");
  {
    must((await edge.flush()) && (await chrome.flush()), "uploads not confirmed");
    await sleep(800);
    const [e, c] = [await edge.state(), await chrome.state()];
    const cloudTasks = (await cloudIds(L, "tasks")).sort();
    const cloudCaps = ids((await cloudWorkspace(L)).captures);
    const unique = (list) => new Set(list).size === list.length;
    await check("tasks: the same set everywhere, no id twice", () =>
      must(unique(ids(e.tasks)) && unique(ids(c.tasks)) && J(ids(e.tasks).sort()) === J(cloudTasks) && J(ids(c.tasks).sort()) === J(cloudTasks), J({ e: ids(e.tasks).sort(), c: ids(c.tasks).sort(), cloudTasks })));
    await check("brain-dump notes: the same set everywhere, no id twice", () =>
      must(unique(cloudCaps) && unique(ids(e.captures)) && unique(ids(c.captures)) && J(ids(e.captures).sort()) === J([...cloudCaps].sort()) && J(ids(c.captures).sort()) === J([...cloudCaps].sort()), J({ e: ids(e.captures), c: ids(c.captures), cloudCaps })));
  }

  // ======================================================================
  console.log("\n[LS10] Switching accounts and signing out stop the previous account's live updates");
  {
    await chrome.signIn(K); // the same page, now Kim
    await check("after switching, Chrome shows only the new account's data", async () => {
      const s = await chrome.state();
      return must(ids(s.tasks).every((id) => id.startsWith("k")) && !s.captures.some((x) => x.id.startsWith("ls-")), J(ids(s.tasks)));
    });
    await edge.call("upsert", "tasks", newTask("ls-after-switch", "Lee, after Chrome switched"));
    must(await edge.flush(), "Edge's upload not confirmed");
    await sleep(2000);
    await check("the first account's new task doesn't reach the page now showing the other account", async () => must(!taskIn(await chrome.state(), "ls-after-switch"), "leaked into Kim's page"));
    await check("…nor the other account's cloud data", async () => must((await cloudTask(K, "ls-after-switch")) === null && (await cloudIds(K, "tasks")).length === 3, J(await cloudIds(K, "tasks"))));
    await chrome.signOut();
    await edge.call("upsert", "tasks", newTask("ls-after-signout", "Lee, after Chrome signed out"));
    must(await edge.flush(), "Edge's upload not confirmed");
    await sleep(1500);
    await check("signed out, Chrome receives nothing", async () => must((await chrome.state()).tasks.length === 0, J(ids((await chrome.state()).tasks))));
    await chrome.signIn(L);
    await check("signed in again, Chrome has everything, including what was saved meanwhile", async () => {
      const s = await chrome.state();
      return must(taskIn(s, "ls-after-switch") && taskIn(s, "ls-after-signout"), J(ids(s.tasks)));
    });
    await edge.call("upsert", "tasks", newTask("ls-back", "Lee, live again"));
    await check("…and live updates work again", () => until(chrome, (s) => taskIn(s, "ls-back"), "the new task"));
  }
} catch (e) {
  fail++;
  failures.push("test crashed");
  console.log("CRASH", e);
} finally {
  // The test harness's stand-in for device storage (not the app) must have made every write: one it
  // couldn't make would look like the app losing a change (see tests/support/device-storage.mjs).
  const { retried, failed } = harnessStorageReport(["edge", "chrome"].map((name) => join(OUT, name)));
  if (retried) console.log(`\n(test harness: ${retried} device-storage operation(s) waited for a Windows file lock and were retried)`);
  if (failed.length) {
    fail++;
    failures.push("test harness: device storage writes failed");
    console.log(`  FAIL  the test harness couldn't write device storage ${failed.length} time(s); this run's results can't be trusted:\n    ${failed.join("\n    ")}`);
  }
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
  for (const p of pages) await p.kill().catch(() => {});
  for (const acc of [L, K]) await terminate(acc.db).catch(() => {});
  process.exit(fail ? 1 : 0);
}
