// Emulator tests: a change the cloud refuses (longer or larger than the security rules or Firestore
// allow) never holds back the account's other changes. The other changes are saved; the refused
// one is named in the sync error, stays on this device (as a pending change and in the cached
// copy), is recovered at the next sign-in, and is saved once it's fixed (or forgotten once it's
// deleted). What logging out reports ("saved" or not) comes from the cloud's real answers.
// Uses the app's real store and sync code against the emulators (project demo-mylifehub only).
// Run: npm run test:emulator (inside `firebase emulators:exec`).
import { assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, installBrowserGlobals, registerAppHooks } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");
const src = appModule;

const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);

let pass = 0, fail = 0;
const failures = [];
async function expectOk(label, fn) {
  try {
    const r = await fn();
    if (r === false) throw new Error("check returned false");
    pass++; console.log(`  PASS  ${label}${typeof r === "string" ? ` (${r})` : ""}`);
  } catch (e) {
    fail++; failures.push(label); console.log(`  FAIL  ${label} → ${(e.code || "") + " " + (e.message || "").split("\n")[0].slice(0, 300)}`);
  }
}
const must = (cond, what) => { if (!cond) throw new Error(what); return true; };

function client(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  return { app, auth, db };
}
const nowIso = () => new Date().toISOString();
const task = (over = {}) => ({ id: "t-" + Math.random().toString(36).slice(2, 9), title: "Task", priority: "low", category: "other", recurring: "none", completed: false, createdAt: nowIso(), ...over });
const expense = (over = {}) => ({ id: "x-" + Math.random().toString(36).slice(2, 9), title: "Lunch", amount: 180, category: "food", date: nowIso().slice(0, 10), ...over });

const S = client("S");
await warmUp(S.db);
const user = (await createUserWithEmailAndPassword(S.auth, "refusals@example.com", "password-s")).user;
emu.setDb(S.db);
const storage = installBrowserGlobals();
const store = await src("data/store.ts");
const mock = await src("data/mock.ts");
const onboarding = await src("data/onboarding.ts");

const cloud = async () => (await sync.fetchUserWorkspace(user.uid)).rawState;
const cloudTask = async (id) => (await cloud()).tasks.find((t) => t.id === id);
const pendingText = () => {
  const out = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k.startsWith(`mylifehub:pending:${user.uid}:`)) out.push(storage.getItem(k));
  }
  return out.join("\n");
};

// An existing account with a few records, signed in with the app's real store
await sync.syncUserProfile(user);
await sync.saveUserOnboarding(user, { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, completedAt: nowIso() });
const start = mock.emptyState();
start.settings = { ...start.settings, name: "Refusal Tester", currency: "PHP" };
start.tasks = [task({ id: "t-old", title: "Already in the cloud" })];
await sync.writeFullWorkspace(user.uid, start, false);
await store.bindAuthenticatedUser(user);

// ------------------------------------------------------------------
console.log("\n[1] The upload function: refused changes are returned, everything else is saved");
await expectOk("without isolateRefusals a refusal still fails the whole upload (as the rules tests rely on)", async () => {
  const prev = await cloud();
  const next = { ...prev, tasks: [...prev.tasks, task({ id: "t-direct-ok-0" }), task({ id: "t-direct-bad-0", title: "x".repeat(2001) })] };
  try {
    await sync.syncWorkspaceDiff(user.uid, prev, next);
  } catch (e) {
    return must(e.code === "permission-denied", `unexpected error ${e.code}`) && must(!(await cloudTask("t-direct-ok-0")), "the valid record was saved anyway");
  }
  throw new Error("the upload was not refused");
});
await expectOk("with isolateRefusals: the valid records and setting are saved, the refused record is returned", async () => {
  const prev = await cloud();
  const next = {
    ...prev,
    settings: { ...prev.settings, currency: "USD" },
    tasks: [...prev.tasks, task({ id: "t-direct-ok" }), task({ id: "t-direct-bad", title: "x".repeat(2001) }), task({ id: "t-direct-ok2" })],
  };
  let seen = null;
  const res = await sync.syncWorkspaceDiff(user.uid, prev, next, { isolateRefusals: true, onBatchConfirmed: (_lists, held) => (seen = held) });
  const after = await cloud();
  must(res.refused.length === 1 && res.refused[0].key === "t-direct-bad" && res.refused[0].code === "permission-denied", `refused: ${JSON.stringify(res.refused)}`);
  must(!res.error && res.unsaved.length === 0, `unexpected other failure: ${res.error?.code}`);
  must(seen?.refused?.length === 1, "onBatchConfirmed wasn't told what was refused");
  must(after.tasks.some((t) => t.id === "t-direct-ok") && after.tasks.some((t) => t.id === "t-direct-ok2"), "a valid record is missing in the cloud");
  must(!after.tasks.some((t) => t.id === "t-direct-bad"), "the refused record is in the cloud");
  return must(after.settings.currency === "USD", "the setting wasn't saved");
});
// Put the cloud back as it was (the direct writes above bypassed the store), and wait until the
// store's live updates show that, so the next steps start from a known state.
{
  const c0 = await cloud();
  await sync.syncWorkspaceDiff(user.uid, c0, { ...c0, settings: { ...c0.settings, currency: "PHP" }, tasks: c0.tasks.filter((t) => t.id === "t-old") });
  const t0 = Date.now();
  const settled = () => store.getState().settings.currency === "PHP" && !store.getState().tasks.some((t) => t.id.startsWith("t-direct"));
  while (!settled() && Date.now() - t0 < 15_000) await new Promise((r) => setTimeout(r, 100));
  await expectOk("the store shows the cloud as it was again (live updates)", () => must(settled(), JSON.stringify(store.getState().tasks.map((t) => t.id))));
}

// ------------------------------------------------------------------
console.log("\n[2] The app's store: one refused record never blocks the others");
const bad = task({ id: "t-bad", title: "B".repeat(2001) });
const good1 = task({ id: "t-good1", title: "Buy milk" });
const good2 = task({ id: "t-good2", title: "Call the bank" });
store.upsert("tasks", good1);
store.upsert("tasks", bad);
store.upsert("tasks", good2);
let flushed = await store.flushCloudSync();
await expectOk("the upload reports that not everything was saved", () => must(flushed === false, "flushCloudSync returned true"));
await expectOk("both valid tasks made in the same moment are in the cloud", async () => must(!!(await cloudTask("t-good1")) && !!(await cloudTask("t-good2")), "a valid task is missing"));
await expectOk("the refused task is not in the cloud", async () => must(!(await cloudTask("t-bad")), "it was saved"));
await expectOk("the sync error names the refused task and why", () => {
  const msg = store.getStorageError() ?? "";
  return must(/Couldn't save the task “B+…” to your account/.test(msg) && msg.includes("too long (2,001 characters)") && msg.includes("kept in this browser"), msg) && msg.slice(0, 120);
});
await expectOk("the refused task is still on the page and kept on this device as a pending change", () =>
  must(store.getState().tasks.some((t) => t.id === "t-bad"), "gone from the page") && must(pendingText().includes("t-bad"), "not in the pending changes"));

const later = expense({ id: "x-later", title: "Groceries" });
store.upsert("expenses", later);
store.updateSettings({ currency: "USD" });
flushed = await store.flushCloudSync();
await expectOk("changes made afterwards are saved too (an expense and a setting)", async () => {
  const c = await cloud();
  return must(c.expenses.some((x) => x.id === "x-later"), "the expense is missing") && must(c.settings.currency === "USD", "the setting is missing");
});
await expectOk("…while the refused task is still named, and still not saved", async () =>
  must((store.getStorageError() ?? "").includes("the task “B"), "no longer named") && must(!(await cloudTask("t-bad")), "it was saved") && must(flushed === false, "reported as all saved"));

await expectOk("Log out's check reports it: not saved, naming the task", async () => {
  const r = await store.uploadBeforeSignOut();
  return must(r.live && !r.saved && /the task “B/.test(r.problem ?? ""), JSON.stringify(r)) && "saved: false";
});

// ------------------------------------------------------------------
console.log("\n[3] Fixing or deleting a refused record");
store.patch("tasks", "t-bad", { title: "Fixed title" });
flushed = await store.flushCloudSync();
await expectOk("after shortening its title it is saved", async () => must((await cloudTask("t-bad"))?.title === "Fixed title", "not saved"));
await expectOk("…and the error is gone; the upload reports everything saved", () => must(flushed === true && !store.getStorageError(), `${flushed} ${store.getStorageError()}`));
await expectOk("Log out's check now reports: saved", async () => {
  const r = await store.uploadBeforeSignOut();
  return must(r.live && r.saved && r.problem === null, JSON.stringify(r));
});

store.upsert("tasks", task({ id: "t-long-desc", title: "Long details", description: "D".repeat(100_001) }));
flushed = await store.flushCloudSync();
await expectOk("a task whose details are too long is refused and named", () =>
  must(flushed === false && /Long details/.test(store.getStorageError() ?? "") && /The details are too long \(100,001 characters\)/.test(store.getStorageError() ?? ""), store.getStorageError() ?? "no error"));
store.remove("tasks", "t-long-desc");
flushed = await store.flushCloudSync();
await expectOk("deleting it clears the error, and nothing of it reaches the cloud", async () =>
  must(flushed === true && !store.getStorageError(), store.getStorageError() ?? "") && must(!(await cloudTask("t-long-desc")), "it is in the cloud"));

// A setting the cloud refuses doesn't block another setting changed at the same moment
store.updateSettings({ name: "N".repeat(2001), weekStart: 1 });
flushed = await store.flushCloudSync();
await expectOk("a refused setting (name too long) doesn't block another setting changed with it", async () => {
  const c = await cloud();
  return must(c.settings.weekStart === 1, "weekStart wasn't saved") && must(c.settings.name === "Refusal Tester", "the long name was saved") && must(flushed === false && /a setting/.test(store.getStorageError() ?? ""), store.getStorageError() ?? "no error");
});
store.updateSettings({ name: "Refusal Tester 2" });
flushed = await store.flushCloudSync();
await expectOk("…and once it's fixed it is saved and the error is gone", async () =>
  must((await cloud()).settings.name === "Refusal Tester 2" && flushed === true && !store.getStorageError(), store.getStorageError() ?? "not saved"));

// Firestore's own size limit (1 MiB per document), not only the rules: refused as "invalid-argument"
const huge = { id: "n-huge", kind: "note", title: "Huge note", body: "中".repeat(400_000), tags: [], pinned: false, color: "lilac", date: nowIso().slice(0, 10), createdAt: nowIso(), updatedAt: nowIso() };
store.upsert("notes", huge);
store.upsert("tasks", task({ id: "t-with-huge" }));
flushed = await store.flushCloudSync();
await expectOk("a note over Firestore's 1 MiB limit is refused without blocking a task saved with it", async () => {
  const c = await cloud();
  return must(c.tasks.some((t) => t.id === "t-with-huge"), "the task is missing") && must(!c.notes.some((n) => n.id === "n-huge"), "the huge note is in the cloud")
    && must(flushed === false && /Huge note/.test(store.getStorageError() ?? ""), store.getStorageError() ?? "no error") && (store.getStorageError() ?? "").slice(0, 140);
});
store.remove("notes", "n-huge");
flushed = await store.flushCloudSync();
await expectOk("…deleting it clears the error", () => must(flushed === true && !store.getStorageError(), store.getStorageError() ?? ""));

// ------------------------------------------------------------------
console.log("\n[4] Signing out with a refused change, and signing in again");
store.upsert("tasks", task({ id: "t-bad2", title: "Q".repeat(2500) }));
store.upsert("tasks", task({ id: "t-good3", title: "Water the plants" }));
const report = await store.clearAuthenticatedSession();
await expectOk("signing out reports what the cloud confirmed: not saved, with the reason", () =>
  must(report.live === true && report.saved === false && /the task “Q/.test(report.problem ?? ""), JSON.stringify(report)) && "saved: false");
await expectOk("the valid task made just before signing out was saved", async () => must(!!(await cloudTask("t-good3")), "missing"));
await expectOk("the refused task is kept on this device (pending change)", () => must(pendingText().includes("t-bad2"), "not kept"));
await store.bindAuthenticatedUser(user);
await expectOk("signing in again on this device brings the refused task back onto the page", () => must(store.getState().tasks.some((t) => t.id === "t-bad2"), "not recovered"));
store.upsert("tasks", task({ id: "t-good4", title: "After signing in again" }));
flushed = await store.flushCloudSync();
await expectOk("new changes after signing in again are saved; the refused task is named again", async () =>
  must(!!(await cloudTask("t-good4")), "new task missing") && must(flushed === false && /the task “Q/.test(store.getStorageError() ?? ""), store.getStorageError() ?? "no error"));
store.remove("tasks", "t-bad2");
const finalReport = await store.clearAuthenticatedSession();
await expectOk("after removing it, signing out reports everything saved", () => must(finalReport.live && finalReport.saved && finalReport.problem === null, JSON.stringify(finalReport)));
await expectOk("nothing of the account is left pending on this device", () => must(!pendingText(), pendingText().slice(0, 120)));

await terminate(S.db);
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
process.exit(fail ? 1 : 0);
