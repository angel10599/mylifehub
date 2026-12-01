// Firestore security rules tests for MyLifeHub: ownership, other users, signed-out visitors,
// impersonation, field limits, and the app's real sync operations. Uses the app's real
// src/data/firestoreSync.ts, so the payloads are exactly what the app sends.
// Run: npm run test:emulator (inside `firebase emulators:exec`).
import { readFileSync } from "node:fs";
import { assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, registerAppHooks, SAMPLE_STATE_PATH } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");
const SAMPLE_PATH = SAMPLE_STATE_PATH;

const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInAnonymously } = await import("firebase/auth");
const fs = await import("firebase/firestore");
const { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, setDoc, deleteDoc, collection, serverTimestamp, Timestamp, terminate } = fs;
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const onboarding = await appModule("data/onboarding.ts");

const sample = JSON.parse(readFileSync(SAMPLE_PATH, "utf8"));
const COLS = sync.DOMAIN_COLLECTIONS;
const clone = (x) => JSON.parse(JSON.stringify(x));
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v));
const nowIso = () => new Date().toISOString();

let pass = 0, fail = 0;
const failures = [];
async function expectOk(label, fn) {
  try {
    const r = await fn();
    if (r === false) throw new Error("check returned false");
    pass++; console.log(`  PASS  ${label}${typeof r === "string" ? ` (${r})` : ""}`);
  } catch (e) {
    fail++; failures.push(label); console.log(`  FAIL  ${label} → ${(e.code || "") + " " + (e.message || "").split("\n")[0].slice(0, 220)}`);
  }
}
async function expectDenied(label, fn) {
  try {
    await fn();
    fail++; failures.push(label); console.log(`  FAIL  ${label} → was ALLOWED`);
  } catch (e) {
    if (e.code === "permission-denied") { pass++; console.log(`  PASS  ${label} (denied)`); }
    else { fail++; failures.push(label); console.log(`  FAIL  ${label} → unexpected error ${e.code} ${(e.message || "").slice(0, 160)}`); }
  }
}
function client(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-mylifehub", authDomain: "demo-mylifehub.firebaseapp.com" }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  return { app, auth, db };
}
const recordPayload = (uid, item) => ({ ...item, uid, syncedAt: serverTimestamp() });
const task = (over = {}) => ({ id: "t-" + Math.random().toString(36).slice(2, 9), title: "Task", priority: "low", category: "other", recurring: "none", completed: false, createdAt: nowIso(), ...over });

const A = client("A"), B = client("B"), anon = client("anon");
for (const c of [A, B, anon]) await warmUp(c.db);
const ua = (await createUserWithEmailAndPassword(A.auth, "alice@example.com", "password-a")).user;
const ub = (await createUserWithEmailAndPassword(B.auth, "bob@example.com", "password-b")).user;
const as = (c) => emu.setDb(c.db);

// ------------------------------------------------------------------
console.log("\n[1] The app's real operations, signed in as the owner");
as(A);
await expectOk("profile created on first sign-in (syncUserProfile)", () => sync.syncUserProfile(ua));
await expectOk("profile merged on later sign-in (syncUserProfile)", () => sync.syncUserProfile(ua));
const answered = { ...onboarding.createInitialOnboardingProfile("PHP"), completed: true, status: "completed", currentStep: 4, primaryGoal: "savings",
  monthlyIncome: 45000, incomeStatus: "entered", monthlyBudget: 30000, budgetStatus: "entered", trackedActivities: ["bills", "savings-goals"],
  reminderPrefs: ["bills-due"], completedAt: nowIso() };
await expectOk("onboarding answers saved on an existing profile (saveUserOnboarding)", () => sync.saveUserOnboarding(ua, answered));
await expectOk("later sign-in keeps and returns the onboarding answers (syncUserProfile)", async () => {
  const r = await sync.syncUserProfile(ua);
  return r.onboarding?.status === "completed" && r.onboarding.monthlyIncome === 45000;
});
await expectOk("in-progress onboarding with unanswered (null) fields", () => sync.saveUserOnboarding(ua, onboarding.createInitialOnboardingProfile(null)));
await expectOk("restore completed onboarding", () => sync.saveUserOnboarding(ua, answered));
const C = client("C");
const uc = (await createUserWithEmailAndPassword(C.auth, "cara@example.com", "password-c")).user;
emu.setDb(C.db);
await expectOk("onboarding saved before the profile exists (saveUserOnboarding create path)", () => sync.saveUserOnboarding(uc, answered));
emu.setDb(A.db);
await expectDenied("onboarding with an invalid status", () => setDoc(doc(A.db, "users", ua.uid), { onboarding: { ...answered, status: "hacked" }, updatedAt: serverTimestamp() }, { merge: true }));
await expectDenied("onboarding with an unknown field", () => setDoc(doc(A.db, "users", ua.uid), { onboarding: { ...answered, isAdmin: true }, updatedAt: serverTimestamp() }, { merge: true }));
await expectDenied("profile with an unknown top-level field", () => setDoc(doc(A.db, "users", ua.uid), { role: "admin", updatedAt: serverTimestamp() }, { merge: true }));
await expectOk("load on a brand-new account finds nothing (fetchUserWorkspace)", async () => (await sync.fetchUserWorkspace(ua.uid)).exists === false);
const opCount = 1 + COLS.reduce((n, c) => n + sample[c].length, 0);
await expectOk(`first upload of the full sample state, one batch of ${opCount} writes (writeFullWorkspace)`, () => sync.writeFullWorkspace(ua.uid, sample, true));
let loaded;
await expectOk("load it back (fetchUserWorkspace)", async () => { loaded = await sync.fetchUserWorkspace(ua.uid); return loaded.exists; });
await expectOk("every record comes back unchanged (all 9 collections)", () => {
  for (const c of COLS) {
    const a = canon([...sample[c]].sort((x, y) => x.id.localeCompare(y.id)));
    const b = canon([...loaded.rawState[c]].sort((x, y) => x.id.localeCompare(y.id)));
    if (a !== b) throw new Error(`${c} differs`);
  }
  return `${opCount - 1} records`;
});
await expectOk("settings, themes and other workspace fields come back unchanged", () => {
  for (const k of ["settings", "themes", "captures", "storedNotifs", "notifRead", "alarmStates", "alarmHistory", "lastOpened", "version"]) {
    if (canon(sample[k]) !== canon(loaded.rawState[k])) throw new Error(`${k} differs`);
  }
});

let prev = clone(sample);
let next = clone(sample);
next.tasks[0] = { ...next.tasks[0], title: "Edited title", completed: true, completedAt: nowIso() };
next.notes = [{ id: "n-new", kind: "journal", title: "", body: "New entry", tags: ["x"], pinned: false, color: "mint", mood: "calm", date: "2026-11-29", createdAt: nowIso(), updatedAt: nowIso() }, ...next.notes];
const removedExpense = next.expenses[0].id;
next.expenses = next.expenses.slice(1);
next.settings = { ...next.settings, name: "Alice", currency: "VND" };
next.captures = [{ id: "c-new", text: "remember milk", createdAt: nowIso() }, ...next.captures];
await expectOk("edit + add + delete + settings change in one sync (syncWorkspaceDiff)", () => sync.syncWorkspaceDiff(ua.uid, prev, next));
await expectOk("…and the cloud copy reflects all of it", async () => {
  const r = (await sync.fetchUserWorkspace(ua.uid)).rawState;
  return r.tasks.some((t) => t.title === "Edited title") && r.notes.some((n) => n.id === "n-new") && !r.expenses.some((e) => e.id === removedExpense)
    && r.settings.name === "Alice" && r.captures[0].id === "c-new";
});
prev = next;

await expectOk("re-upload over existing documents (writeFullWorkspace update path, e.g. importing local data)", () => sync.writeFullWorkspace(ua.uid, prev, true));

const full = {
  tasks: task({ id: "t-full", description: "d", dueDate: "2026-12-01", dueTime: "09:30", recurring: "weekly", completed: true, completedAt: nowIso(), spawnedId: "t-next",
    reminder: { enabled: true, minutesBefore: [1440, 60], alarmEnabled: true, alarmLeadMinutes: 2, preset: "standard", soundEnabled: true, sound: "musicbox", volume: 0.7, snoozeMinutes: 5, repeatAlarm: false } }),
  events: { id: "e-full", title: "Dentist", date: "2026-12-02", allDay: false, startTime: "10:00", endTime: "11:00", category: "appointment", location: "Clinic", notes: "Bring card",
    reminder: { enabled: true, minutesBefore: [60], alarmEnabled: false, alarmLeadMinutes: 5, preset: "gentle", soundEnabled: false, sound: "chime", volume: 0.5, snoozeMinutes: 10, repeatAlarm: true } },
  reminders: { id: "r-full", title: "Mom's birthday", date: "2026-12-20", time: "08:00", category: "birthday", offsets: [0, 7], customDates: ["2026-12-10"], repeat: "yearly", notes: "Cake", done: false },
  savings: { id: "s-full", name: "Japan trip", target: 120000, targetDate: "2027-06-01", description: "Spring", image: "file:img_s_full", color: "#9c7ff0", icon: "plane",
    history: [{ id: "se1", date: "2026-11-01", amount: 5000, note: "first" }, { id: "se2", date: "2026-11-15", amount: -500 }], achieved: false, createdAt: nowIso() },
  bills: { id: "b-full", name: "Rent", amount: 15000, dueDate: "2026-12-05", dueTime: "12:00", category: "rent", frequency: "monthly", offsets: [3, 1], notes: "Landlord", paidAt: "2026-11-04",
    history: [{ id: "bp1", paidOn: "2026-11-04", amount: 15000, forDue: "2026-11-05" }] },
  expenses: { id: "x-full", title: "Groceries", amount: 2140.5, category: "food", date: "2026-11-28", note: "weekly" },
  wishlist: { id: "w-full", name: "Headphones", image: "https://example.com/p.jpg", price: 4999, previousPrice: 5999, link: "https://shop.example.com/item", category: "electronics", priority: "high",
    plannedDate: "2026-12-24", savingsGoalId: "s-full", notes: "on sale", purchased: true, purchasedOn: "2026-11-29", createdAt: nowIso() },
  goals: { id: "g-full", title: "Learn guitar", description: "basics", category: "personal", startDate: "2026-11-01", targetDate: "2027-03-01",
    milestones: [{ id: "m1", title: "Chords", done: true, doneOn: "2026-11-20" }, { id: "m2", title: "Song", done: false, due: "2026-12-31" }], manualProgress: 0, status: "active",
    image: "file:img_g_full", notes: "daily 15 min", createdAt: nowIso() },
  notes: { id: "n-full", kind: "note", title: "Groceries list", body: "eggs\nmilk", tags: ["home"], pinned: true, color: "peach", date: "2026-11-29", createdAt: nowIso(), updatedAt: nowIso() },
};
next = clone(prev);
for (const c of COLS) next[c] = [full[c], ...next[c]];
await expectOk("a record of every type with all optional fields filled (syncWorkspaceDiff)", () => sync.syncWorkspaceDiff(ua.uid, prev, next));
prev = next;

// ------------------------------------------------------------------
console.log("\n[2] The six issues from the audit");
await expectOk("#1 notes keep their own updatedAt through upload and load", async () => {
  const r = (await sync.fetchUserWorkspace(ua.uid)).rawState;
  for (const n of prev.notes) {
    const got = r.notes.find((x) => x.id === n.id);
    if (got?.updatedAt !== n.updatedAt) throw new Error(`note ${n.id}: ${got?.updatedAt} ≠ ${n.updatedAt}`);
  }
  return `${prev.notes.length} notes`;
});
await expectOk("#1 …while the stored document has syncedAt as the server's upload time", async () => {
  const raw = (await getDoc(doc(A.db, "users", ua.uid, "notes", "n-full"))).data();
  return raw.syncedAt instanceof Timestamp && typeof raw.updatedAt === "string";
});
await expectDenied("#1 a record without syncedAt is rejected", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-nosync"), { ...task({ id: "t-nosync" }), uid: ua.uid }));

next = clone(prev);
const many = (n, f) => Object.fromEntries(Array.from({ length: n }, (_, i) => f(i)));
next.notifRead = many(5000, (i) => [`bill:b${i}:2026-11-${String((i % 28) + 1).padStart(2, "0")}:s`, true]);
next.notifCleared = many(3000, (i) => [`task-over:t${i}:2026-10-01`, true]);
next.notifToasted = many(3000, (i) => [`rem:r${i}:2026-09-01`, true]);
next.alarmStates = many(2000, (i) => [`task:t${i}:2026-11-01:09:00`, { key: `task:t${i}:2026-11-01:09:00`, status: "dismissed", snoozeCount: 1, firedTriggers: { "lead-2": true }, actedAt: nowIso() }]);
await expectOk("#2 workspace with 5,000 read + 3,000 cleared + 3,000 shown flags and 2,000 alarm states", () => sync.syncWorkspaceDiff(ua.uid, prev, next));
prev = next;

next = clone(prev);
next.tasks = [task({ id: "t-long", title: "T".repeat(1500), description: "D".repeat(60000) }), ...next.tasks];
next.notes = [{ ...full.notes, id: "n-long", title: "", body: "B".repeat(300000) }, ...next.notes];
next.events = [{ ...full.events, id: "e-long", notes: "N".repeat(90000) }, ...next.events];
await expectOk("#3 1,500-char title, 60,000-char description, 90,000-char event notes, 300,000-char journal body", () => sync.syncWorkspaceDiff(ua.uid, prev, next));
prev = next;
await expectDenied("#3 limits still apply: 2,001-char title", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-2001"), recordPayload(ua.uid, task({ id: "t-2001", title: "x".repeat(2001) }))));
await expectDenied("#3 limits still apply: 500,001-char note body", () => setDoc(doc(A.db, "users", ua.uid, "notes", "n-huge"), recordPayload(ua.uid, { ...full.notes, id: "n-huge", body: "x".repeat(500001) })));

next = clone(prev);
const hist = (n, f) => Array.from({ length: n }, (_, i) => f(i));
next.savings = [{ ...full.savings, id: "s-hist", history: hist(3000, (i) => ({ id: `se${i}`, date: "2026-01-01", amount: 50 })) }, ...next.savings];
next.bills = [{ ...full.bills, id: "b-hist", history: hist(3000, (i) => ({ id: `bp${i}`, paidOn: "2026-01-01", amount: 100, forDue: "2026-01-01" })) }, ...next.bills];
await expectOk("#4 savings goal and bill with 3,000 history entries each", () => sync.syncWorkspaceDiff(ua.uid, prev, next));
prev = next;
await expectDenied("#4 limits still apply: 10,001 history entries", () => setDoc(doc(A.db, "users", ua.uid, "savings", "s-10001"),
  recordPayload(ua.uid, { ...full.savings, id: "s-10001", history: hist(10001, (i) => ({ id: `e${i}`, date: "2026-01-01", amount: 1 })) })));

next = clone(prev);
next.settings = { ...next.settings, currency: "VND", monthlyBudget: 50000000000 };
next.savings = [{ ...full.savings, id: "s-vnd", target: 2000000000000 }, ...next.savings];
next.bills = [{ ...full.bills, id: "b-vnd", amount: 3000000000 }, ...next.bills];
next.expenses = [{ ...full.expenses, id: "x-vnd", amount: 1500000000 }, ...next.expenses];
next.wishlist = [{ ...full.wishlist, id: "w-vnd", price: 40000000000, previousPrice: 45000000000 }, ...next.wishlist];
await expectOk("#5 VND-scale records on their own (target 2×10^12, bill 3×10^9, expense 1.5×10^9, price 4×10^10)", () => sync.syncWorkspaceDiff(ua.uid, prev, { ...next, settings: prev.settings }));
await expectOk("#5 VND-scale money: budget 5×10^10 together with the records above", () => sync.syncWorkspaceDiff(ua.uid, prev, next));
prev = next;
await expectDenied("#5 limits still apply: amount above 10^15", () => setDoc(doc(A.db, "users", ua.uid, "bills", "b-huge"), recordPayload(ua.uid, { ...full.bills, id: "b-huge", amount: 2e15 })));
await expectDenied("#5 zero or negative bill amount still rejected", () => setDoc(doc(A.db, "users", ua.uid, "bills", "b-zero"), recordPayload(ua.uid, { ...full.bills, id: "b-zero", amount: 0 })));

next = clone(prev);
const ghostPrev = clone(prev);
ghostPrev.tasks = [task({ id: "t-never-uploaded" }), ...ghostPrev.tasks];
next.tasks = next.tasks.map((t, i) => (i === 0 ? { ...t, title: "changed alongside the delete" } : t));
await expectOk("#6 deleting a record that never reached Firestore, in the same batch as an edit (syncWorkspaceDiff)", () => sync.syncWorkspaceDiff(ua.uid, ghostPrev, next));
prev = next;
await expectOk("#6 deleting a missing document directly", () => deleteDoc(doc(A.db, "users", ua.uid, "goals", "never-existed")));

// ------------------------------------------------------------------
console.log("\n[3] Another signed-in user (Bob) against Alice's data");
as(B);
await expectOk("Bob can set up his own account normally", async () => { await sync.syncUserProfile(ub); await sync.writeFullWorkspace(ub.uid, sample, false); });
await expectDenied("Bob reads Alice's profile", () => getDoc(doc(B.db, "users", ua.uid)));
await expectDenied("Bob loads Alice's workspace with the app's own loader", () => sync.fetchUserWorkspace(ua.uid));
for (const c of COLS) await expectDenied(`Bob lists Alice's ${c}`, () => getDocs(collection(B.db, "users", ua.uid, c)));
await expectDenied("Bob lists all users", () => getDocs(collection(B.db, "users")));
await expectDenied("Bob uploads data into Alice's account with the app's uploader", () => sync.writeFullWorkspace(ua.uid, sample, false));
await expectDenied("Bob overwrites Alice's profile", () => setDoc(doc(B.db, "users", ua.uid), { uid: ua.uid, email: "bob@example.com", displayName: "x", photoURL: "", providers: ["password"], createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
await expectDenied("Bob saves onboarding answers onto Alice's profile (saveUserOnboarding)", () => sync.saveUserOnboarding({ ...ub, uid: ua.uid, providerData: ub.providerData, email: ub.email }, answered));
await expectDenied("Bob deletes one of Alice's tasks", () => deleteDoc(doc(B.db, "users", ua.uid, "tasks", "t-full")));
await expectDenied("Bob deletes a missing doc under Alice's path", () => deleteDoc(doc(B.db, "users", ua.uid, "tasks", "nope")));

console.log("\n[4] Signed-out and anonymous visitors");
await expectDenied("signed-out: read Alice's profile", () => getDoc(doc(anon.db, "users", ua.uid)));
await expectDenied("signed-out: read Alice's workspace", () => getDoc(doc(anon.db, "users", ua.uid, "appData", "workspace")));
await expectDenied("signed-out: list Alice's tasks", () => getDocs(collection(anon.db, "users", ua.uid, "tasks")));
await expectDenied("signed-out: write a task into Alice's account", () => setDoc(doc(anon.db, "users", ua.uid, "tasks", "x"), recordPayload(ua.uid, task({ id: "x" }))));
const anonUser = (await signInAnonymously(anon.auth)).user;
await expectDenied("anonymous sign-in: read Alice's notes", () => getDocs(collection(anon.db, "users", ua.uid, "notes")));
await expectOk("anonymous sign-in: only its own empty path is readable", async () => (await getDocs(collection(anon.db, "users", anonUser.uid, "tasks"))).empty);

console.log("\n[5] Ownership and impersonation");
as(A);
await expectDenied("Alice creates a task in her path stamped with Bob's uid", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-spoof"), recordPayload(ub.uid, task({ id: "t-spoof" }))));
await expectDenied("Alice changes the uid on her existing task", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-full"), recordPayload(ub.uid, full.tasks)));
await expectDenied("Alice writes a task into Bob's path claiming to be Bob", () => setDoc(doc(A.db, "users", ub.uid, "tasks", "t-in-bob"), recordPayload(ub.uid, task({ id: "t-in-bob" }))));
await expectDenied("Alice writes a record whose id differs from its document id", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "doc-1"), recordPayload(ua.uid, task({ id: "other-id" }))));
await expectDenied("Alice sets her profile uid to Bob's", () => setDoc(doc(A.db, "users", ua.uid), { uid: ub.uid, updatedAt: serverTimestamp() }, { merge: true }));
await expectDenied("Alice sets her workspace uid to Bob's", () => setDoc(doc(A.db, "users", ua.uid, "appData", "workspace"), { uid: ub.uid, updatedAt: serverTimestamp() }, { merge: true }));
await expectDenied("forged syncedAt (client-chosen time instead of server time)", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-forged"), { ...task({ id: "t-forged" }), uid: ua.uid, syncedAt: Timestamp.fromDate(new Date("2020-01-01")) }));
await expectDenied("changing createdAt on an existing task", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-full"), recordPayload(ua.uid, { ...full.tasks, createdAt: "2020-01-01T00:00:00.000Z" })));
await expectDenied("unknown extra field on a record", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-extra"), recordPayload(ua.uid, task({ id: "t-extra", isAdmin: true }))));
await expectDenied("invalid category value", () => setDoc(doc(A.db, "users", ua.uid, "tasks", "t-enum"), recordPayload(ua.uid, task({ id: "t-enum", category: "hacking" }))));
await expectDenied("missing required field (title)", () => { const t = task({ id: "t-missing" }); delete t.title; return setDoc(doc(A.db, "users", ua.uid, "tasks", "t-missing"), recordPayload(ua.uid, t)); });
await expectDenied("unknown field in settings", () => sync.syncWorkspaceDiff(ua.uid, prev, { ...prev, settings: { ...prev.settings, role: "admin" } }));

console.log("\n[6] Paths outside users/{uid}, and deletions the app never makes");
await expectDenied("write to a top-level collection", () => setDoc(doc(A.db, "public", "x"), { a: 1 }));
await expectDenied("read a top-level collection", () => getDocs(collection(A.db, "public")));
await expectDenied("write to an unknown collection under her own uid", () => setDoc(doc(A.db, "users", ua.uid, "secrets", "x"), { a: 1 }));
await expectDenied("write to appData/other (only appData/workspace exists)", () => setDoc(doc(A.db, "users", ua.uid, "appData", "other"), { a: 1 }));
await expectDenied("delete own profile", () => deleteDoc(doc(A.db, "users", ua.uid)));
await expectDenied("delete own workspace", () => deleteDoc(doc(A.db, "users", ua.uid, "appData", "workspace")));
await expectDenied("creating savings goal with raw inline data:image base64 bypass is blocked", () =>
  setDoc(doc(A.db, "users", ua.uid, "savings", "s-inline-bypass"), recordPayload(ua.uid, { ...full.savings, id: "s-inline-bypass", image: "data:image/jpeg;base64,/9j/4AAQSkZJRg==" })),
);
await expectOk("delete own task (allowed)", () => deleteDoc(doc(A.db, "users", ua.uid, "tasks", "t-full")));

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
for (const c of [A, B, C, anon]) await terminate(c.db);
process.exit(fail ? 1 : 0);
