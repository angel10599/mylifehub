// Emulator tests for sign-in, new-account setup, account switching and data isolation, run
// against the app's real store (src/data/store.ts) and sync code. Each test user has its own
// Firebase client; `emu.setDb` points the app's Firestore at the signed-in user being simulated.
// Run: npm run test:emulator (inside `firebase emulators:exec`).
import { readFileSync } from "node:fs";
import { assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, installBrowserGlobals, registerAppHooks, SAMPLE_STATE_PATH } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");
const SAMPLE_PATH = SAMPLE_STATE_PATH;
const src = appModule;

const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, updateProfile } = await import("firebase/auth");
const fsdk = await import("firebase/firestore");
const { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, collection, terminate, disableNetwork, enableNetwork } = fsdk;
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const storage = installBrowserGlobals();
const store = await src("data/store.ts");
const onboarding = await src("data/onboarding.ts");
const date = await src("lib/date.ts");

const sample = JSON.parse(readFileSync(SAMPLE_PATH, "utf8"));
const COLS = sync.DOMAIN_COLLECTIONS;
const clone = (x) => JSON.parse(JSON.stringify(x));
const today = date.todayISO();
const cur = today.slice(0, 7);

let pass = 0, fail = 0;
const failures = [];
async function check(label, fn) {
  try {
    const r = await fn();
    if (r === false) throw new Error("check returned false");
    pass++; console.log(`  PASS  ${label}${typeof r === "string" ? ` (${r})` : ""}`);
  } catch (e) {
    fail++; failures.push(label); console.log(`  FAIL  ${label} → ${(e.code || "") + " " + (e.message || "").split("\n")[0].slice(0, 220)}`);
  }
}
let n = 0;
async function account(name, displayName) {
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, `${name}-${++n}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  await warmUp(db);
  const user = (await createUserWithEmailAndPassword(auth, `${name}@example.com`, `pw-${name}-123`)).user;
  if (displayName) await updateProfile(user, { displayName });
  return { name, app, auth, db, user, uid: user.uid };
}
const as = (acc) => emu.setDb(acc.db);
const recordCount = (s) => COLS.reduce((k, c) => k + s[c].length, 0);
async function cloudOf(acc) {
  const ws = await getDoc(doc(acc.db, "users", acc.uid, "appData", "workspace"));
  const records = {};
  for (const c of COLS) records[c] = (await getDocs(collection(acc.db, "users", acc.uid, c))).docs.map((d) => d.data());
  const profile = (await getDoc(doc(acc.db, "users", acc.uid))).data();
  return { ws: ws.exists() ? ws.data() : null, records, profile, total: Object.values(records).reduce((k, l) => k + l.length, 0) };
}
const answers = (over = {}) => ({
  ...onboarding.createInitialOnboardingProfile("USD"),
  primaryGoal: "savings", monthlyIncome: 3000, incomeStatus: "entered", monthlyBudget: 1200, budgetStatus: "entered",
  currency: "USD", trackedActivities: ["savings-goals", "bills"], reminderPrefs: ["bills-due", "budget-limit"],
  currentStep: 4, status: "completed", completed: true, completedAt: new Date().toISOString(), ...over,
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Seed two existing accounts the way earlier sessions left them
const A = await account("alice", "Alice");
const B = await account("bob", "Bob");
as(A);
await sync.syncUserProfile(A.user);
await sync.saveUserOnboarding(A.user, answers({ currency: "PHP" }));
const aState = clone(sample);
aState.settings = { ...aState.settings, name: "Alice", currency: "PHP" };
aState.tasks = [{ id: "a-task", title: "Alice's task", priority: "high", category: "work", recurring: "none", completed: false, createdAt: new Date().toISOString() }, ...aState.tasks];
await sync.writeFullWorkspace(A.uid, aState, false);
as(B);
await sync.syncUserProfile(B.user);
await sync.saveUserOnboarding(B.user, answers({ currency: "EUR" }));
const bState = clone(sample);
for (const c of COLS) bState[c] = [];
bState.settings = { ...bState.settings, name: "Bob", currency: "EUR" };
bState.tasks = [{ id: "b-task", title: "Bob's only task", priority: "low", category: "home", recurring: "none", completed: false, createdAt: new Date().toISOString() }];
await sync.writeFullWorkspace(B.uid, bState, false);
const aCloudBefore = await cloudOf(A);

// ------------------------------------------------------------------
console.log("\n[S1] New account: clean, nothing written before onboarding");
const N = await account("nina", "Nina");
as(N);
let res;
await check("sign-in of a brand-new account: workspace not ready yet (onboarding first)", async () => {
  res = await store.bindAuthenticatedUser(N.user);
  return res.workspaceReady === false && res.hadExistingWorkspace === false && res.onboarding.completed === false && store.isWorkspacePending();
});
await check("store holds a clean workspace: no records, no sample data", () => recordCount(store.getState()) === 0 && store.getState().captures.length === 0);
await check("no budget the user didn't choose (₱25,000 default not used)", () => store.getState().settings.monthlyBudget === 0);
await check("account name comes from registration", () => store.getState().settings.name === "Nina");
await check("cloud: profile exists, but no workspace and no records before onboarding", async () => {
  await sleep(300);
  const c = await cloudOf(N);
  return !!c.profile && c.ws === null && c.total === 0;
});
await check("edits before setup are never uploaded (no workspace appears)", async () => {
  store.updateSettings({ name: "Nina M" });
  await store.flushCloudSync();
  return (await cloudOf(N)).ws === null;
});
await check("finishing onboarding creates the workspace (initializeNewWorkspace)", async () => {
  await store.initializeNewWorkspace(N.user, answers());
  return !store.isWorkspacePending();
});
let nCloud;
await check("cloud: workspace created with the answers (USD, budget 1,200, savings-first dashboard)", async () => {
  nCloud = await cloudOf(N);
  const st = nCloud.ws.settings;
  return st.currency === "USD" && st.monthlyBudget === 1200 && st.monthlyBudgets?.[cur] === 1200 && st.dashboard.order[1] === "savings" && st.budgetAlerts === true;
});
await check("cloud: zero records in all 9 collections", () => nCloud.total === 0);
await check("cloud: onboarding saved as completed in the profile", () => nCloud.profile.onboarding?.completed === true && nCloud.profile.onboarding.currency === "USD");
await check("store: ready, still no records", () => recordCount(store.getState()) === 0 && store.getState().settings.currency === "USD");
await check("signing in again: onboarding skipped, workspace restored (not re-created)", async () => {
  await store.clearAuthenticatedSession();
  const r = await store.bindAuthenticatedUser(N.user);
  return r.workspaceReady && r.onboarding.completed && store.getState().settings.monthlyBudget === 1200 && recordCount(store.getState()) === 0;
});

console.log("\n[S2] New account that skips the budget question");
const K = await account("kim", "Kim");
as(K);
await store.bindAuthenticatedUser(K.user);
await check("skipped budget → no budget set (0), not the ₱25,000 default", async () => {
  await store.initializeNewWorkspace(K.user, answers({ monthlyBudget: null, budgetStatus: "skipped", currency: "PHP" }));
  const c = await cloudOf(K);
  return c.ws.settings.monthlyBudget === 0 && c.total === 0;
});
await check("'Skip setup' (status skipped) still gets a clean workspace", async () => {
  const S = await account("sam", "Sam");
  as(S);
  await store.bindAuthenticatedUser(S.user);
  await store.initializeNewWorkspace(S.user, { ...onboarding.createInitialOnboardingProfile("PHP"), status: "skipped", completed: true, completedAt: new Date().toISOString() });
  const c = await cloudOf(S);
  return !!c.ws && c.total === 0 && c.ws.settings.monthlyBudget === 0 && c.profile.onboarding.status === "skipped";
});

// ------------------------------------------------------------------
console.log("\n[S3] Existing accounts restore their own data");
as(A);
await check("Alice signs in: onboarding skipped, her workspace restored", async () => {
  const r = await store.bindAuthenticatedUser(A.user);
  const s = store.getState();
  return r.workspaceReady && r.onboarding.completed && s.tasks.some((t) => t.id === "a-task") && s.settings.name === "Alice";
});
await check("…with exactly her cloud records (same ids in all 9 collections; reminders now as tasks)", () => {
  const s = store.getState();
  const ids = (l) => l.map((r) => r.id).sort().join(",");
  // Reminders are tasks now: each of her reminders is the task "rem-<id>", none are left over
  const before = aCloudBefore.records;
  const expected = { ...before, tasks: [...before.tasks, ...before.reminders.map((r) => ({ id: `rem-${r.id}` }))], reminders: [] };
  return before.reminders.length > 0 && COLS.every((c) => ids(s[c]) === ids(expected[c]));
});
const E = await account("emma", "Emma");
as(E);
await sync.syncUserProfile(E.user);
await sync.saveUserOnboarding(E.user, answers({ currency: "JPY", monthlyBudget: 90000 }));
const eState = clone(sample);
for (const c of COLS) eState[c] = [];
eState.settings = { ...eState.settings, name: "Emma", currency: "JPY", monthlyBudget: 90000 };
await sync.writeFullWorkspace(E.uid, eState, false);
await check("existing account with no records: loaded as is, not treated as new", async () => {
  const r = await store.bindAuthenticatedUser(E.user);
  const s = store.getState();
  return r.workspaceReady && r.hadExistingWorkspace && !store.isWorkspacePending() && recordCount(s) === 0 && s.settings.currency === "JPY" && s.settings.monthlyBudget === 90000;
});

// ------------------------------------------------------------------
console.log("\n[S4] Switching accounts");
as(A);
await store.bindAuthenticatedUser(A.user);
store.upsert("notes", { id: "a-note", kind: "note", title: "Alice's private note", body: "secret", tags: [], pinned: false, color: "mint", date: today, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
await store.flushCloudSync();
await check("while Bob's account loads, none of Alice's data is in memory", async () => {
  as(B);
  const p = store.bindAuthenticatedUser(B.user);
  const s = store.getState(); // right after the switch started, before Bob's data arrived
  const clean = recordCount(s) === 0 && s.settings.name === "";
  await p;
  return clean;
});
await check("Bob sees only his own records", () => {
  const s = store.getState();
  return s.tasks.length === 1 && s.tasks[0].id === "b-task" && !s.notes.some((x) => x.id === "a-note") && s.settings.name === "Bob";
});
await check("Bob's cache holds none of Alice's records", () => {
  const raw = storage.getItem(`mylifehub:cache:${B.uid}`) ?? "";
  return raw.includes("b-task") && !raw.includes("a-task") && !raw.includes("a-note");
});
await check("Bob's cloud workspace holds none of Alice's records", async () => {
  const c = await cloudOf(B);
  return c.total === 1 && c.records.tasks[0].id === "b-task";
});
await check("Alice signs back in: her original data plus her note, intact", async () => {
  await store.clearAuthenticatedSession();
  as(A);
  await store.bindAuthenticatedUser(A.user);
  const s = store.getState();
  return s.notes.some((x) => x.id === "a-note") && s.tasks.some((t) => t.id === "a-task") && !s.tasks.some((t) => t.id === "b-task");
});
await check("refresh (store dropped and loaded again from cache + cloud) restores Alice's workspace", async () => {
  await store.clearAuthenticatedSession();
  await store.bindAuthenticatedUser(A.user);
  return store.getState().notes.some((x) => x.id === "a-note") && store.getState().settings.name === "Alice";
});

// ------------------------------------------------------------------
console.log("\n[S5] Slow responses and races");
await check("a slow load for Alice that finishes after Bob signed in is discarded", async () => {
  await store.clearAuthenticatedSession();
  as(A);
  const slowA = store.bindAuthenticatedUser(A.user); // Alice's requests are already on their way
  as(B);
  const fastB = store.bindAuthenticatedUser(B.user);
  const [ra, rb] = await Promise.allSettled([slowA, fastB]);
  const s = store.getState();
  return ra.status === "rejected" && ra.reason?.name === "StaleSessionError" && rb.status === "fulfilled"
    && s.tasks.length === 1 && s.tasks[0].id === "b-task" && !s.notes.some((x) => x.id === "a-note");
});
await check("…and Bob's cache and cloud still hold only Bob's data", async () => {
  await sleep(500);
  const raw = storage.getItem(`mylifehub:cache:${B.uid}`) ?? "";
  const c = await cloudOf(B);
  return !raw.includes("a-note") && !raw.includes("a-task") && c.total === 1;
});
await check("a pending local save from Alice can't land in Bob's cache after a switch", async () => {
  await store.clearAuthenticatedSession();
  as(A);
  await store.bindAuthenticatedUser(A.user);
  store.patch("tasks", "a-task", { title: "Alice edited this" }); // cache write is queued (150 ms)
  as(B);
  await store.bindAuthenticatedUser(B.user);
  await sleep(400);
  const raw = storage.getItem(`mylifehub:cache:${B.uid}`) ?? "";
  return !raw.includes("Alice edited this") && !raw.includes("a-task");
});
await check("sign-out during a load, then another sign-in: the new session isn't wiped", async () => {
  await store.clearAuthenticatedSession();
  as(A);
  const p1 = store.bindAuthenticatedUser(A.user);
  const out = store.clearAuthenticatedSession();
  as(B);
  const p2 = store.bindAuthenticatedUser(B.user);
  await Promise.allSettled([p1, out, p2]);
  return store.getState().tasks[0]?.id === "b-task";
});

// ------------------------------------------------------------------
console.log("\n[S6] Failed loads are errors, never empty workspaces");
const F = await account("fay", "Fay");
await check("load fails (offline): sign-in throws instead of treating the account as new", async () => {
  await store.clearAuthenticatedSession();
  as(F);
  await disableNetwork(F.db);
  try {
    await store.bindAuthenticatedUser(F.user);
    return false;
  } catch (e) {
    return !store.isWorkspacePending() && e.name !== "StaleSessionError";
  }
});
await check("…an error message is available for the error screen", () => !!store.getStorageError());
store.updateSettings({ name: "should not upload" }); // an edit while the load had failed
await store.flushCloudSync();
await check("Retry after the connection returns: still a new account, nothing was uploaded meanwhile", async () => {
  await enableNetwork(F.db);
  const r = await store.bindAuthenticatedUser(F.user);
  const c = await cloudOf(F);
  return r.workspaceReady === false && c.ws === null && c.total === 0;
});
await check("existing account offline: error, and its cloud data is untouched", async () => {
  await store.clearAuthenticatedSession();
  as(A);
  const before = await cloudOf(A);
  await disableNetwork(A.db);
  let threw = false;
  try { await store.bindAuthenticatedUser(A.user); } catch { threw = true; }
  store.updateSettings({ name: "OVERWRITE?" });
  await store.flushCloudSync();
  await enableNetwork(A.db);
  await sleep(300);
  const after = await cloudOf(A);
  return threw && after.ws.settings.name === before.ws.settings.name && after.total === before.total;
});
await check("denied load (another account's path): error, nothing created there", async () => {
  await store.clearAuthenticatedSession();
  const G = await account("gil", "Gil");
  as(A); // signed in as Alice, but asked to load Gil's space
  let threw = false;
  try { await store.bindAuthenticatedUser(G.user); } catch (e) { threw = e.code === "permission-denied" || /permission/i.test(e.message); }
  const c = await cloudOf(G);
  return threw && c.ws === null && c.total === 0;
});

// ------------------------------------------------------------------
console.log("\n[S7] New-account setup never overwrites an existing workspace");
const H = await account("hana", "Hana");
await check("workspace created elsewhere while onboarding: setup loads it instead of overwriting", async () => {
  await store.clearAuthenticatedSession();
  as(H);
  await store.bindAuthenticatedUser(H.user); // new → pending
  const other = clone(sample);
  for (const c of COLS) other[c] = [];
  other.settings = { ...other.settings, name: "Hana (other device)", currency: "SGD" };
  other.tasks = [{ id: "h-task", title: "Made on another device", priority: "low", category: "home", recurring: "none", completed: false, createdAt: new Date().toISOString() }];
  await sync.writeFullWorkspace(H.uid, other, false); // another device finished setup first
  await store.initializeNewWorkspace(H.user, answers({ currency: "SGD" }));
  const c = await cloudOf(H);
  return c.ws.settings.name === "Hana (other device)" && c.records.tasks.some((t) => t.id === "h-task") && store.getState().tasks.some((t) => t.id === "h-task");
});
await check("…and the transaction-based create refuses to overwrite directly", async () => {
  const created = await sync.createWorkspaceIfMissing(H.uid, { ...sample, settings: { ...sample.settings, name: "OVERWRITE" } }, false);
  const c = await cloudOf(H);
  return created === false && c.ws.settings.name !== "OVERWRITE";
});

// ------------------------------------------------------------------
console.log("\n[S8] Alice's data after all of the above");
await check("Alice's cloud workspace still has all her original records (plus her note)", async () => {
  as(A);
  const c = await cloudOf(A);
  return c.total === aCloudBefore.total + 1 && c.records.notes.some((x) => x.id === "a-note") && c.ws.settings.name === "Alice";
});

// ------------------------------------------------------------------
console.log("\n[S9] Signing out: no copy is left on the device once the cloud has everything");
const cacheOf = (acc) => storage.getItem(`mylifehub:cache:${acc.uid}`);
await check("signed in: this device keeps a copy of Alice's workspace", async () => {
  await store.clearAuthenticatedSession();
  as(A);
  await store.bindAuthenticatedUser(A.user);
  return (cacheOf(A) ?? "").includes("a-note");
});
await check("sign out right after an edit: the edit is uploaded first, then the copy is removed", async () => {
  store.patch("notes", "a-note", { title: "Uploaded at sign-out" });
  await store.clearAuthenticatedSession();
  const c = await cloudOf(A);
  return cacheOf(A) === null && c.records.notes.some((x) => x.id === "a-note" && x.title === "Uploaded at sign-out");
});
await check("signing back in loads everything from the cloud", async () => {
  await store.bindAuthenticatedUser(A.user);
  const s = store.getState();
  return s.notes.some((x) => x.title === "Uploaded at sign-out") && s.settings.name === "Alice" && (cacheOf(A) ?? "").includes("Uploaded at sign-out");
});
await check("sign out while offline: the copy (with the edit) stays until the cloud confirms the upload", async () => {
  await disableNetwork(A.db);
  store.patch("notes", "a-note", { title: "Edited offline" });
  const out = store.clearAuthenticatedSession();
  await sleep(800);
  const keptOffline = (cacheOf(A) ?? "").includes("Edited offline");
  await enableNetwork(A.db);
  const finished = await Promise.race([out.then(() => true), sleep(20_000).then(() => false)]);
  const c = await cloudOf(A);
  return keptOffline && finished && cacheOf(A) === null && c.records.notes.some((x) => x.title === "Edited offline");
});
await check("an upload the cloud refuses: the copy (with the edit) is kept", async () => {
  await store.bindAuthenticatedUser(A.user);
  as(B); // the cloud now answers as Bob, so Alice's upload is refused
  store.patch("notes", "a-note", { title: "Refused upload" });
  await store.clearAuthenticatedSession();
  as(A);
  return (cacheOf(A) ?? "").includes("Refused upload") ? "kept" : false;
});
await check("Bob signing out removes only Bob's copy, never Alice's", async () => {
  as(B);
  await store.bindAuthenticatedUser(B.user);
  const bobHad = cacheOf(B) !== null;
  await store.clearAuthenticatedSession();
  return bobHad && cacheOf(B) === null && (cacheOf(A) ?? "").includes("Refused upload");
});
await check("Alice's cloud still has her last confirmed edit", async () => {
  as(A);
  const c = await cloudOf(A);
  return c.records.notes.some((x) => x.id === "a-note" && x.title === "Edited offline");
});

await store.clearAuthenticatedSession();
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
process.exit(fail ? 1 : 0);
