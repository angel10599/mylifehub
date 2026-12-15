// Emulator tests for the fields added by the behavior spec (task anchorDay/retainFrom, wishlist
// expenseId, settings.monthlyBudgets), plus the app's real store load → upkeep → sync path.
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
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, serverTimestamp, terminate } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);

const sample = JSON.parse(readFileSync(SAMPLE_PATH, "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const nowIso = () => new Date().toISOString();
const DAY = 86_400_000;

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
const rec = (uid, item) => ({ ...item, uid, syncedAt: serverTimestamp() });
const task = (over = {}) => ({ id: "t-" + Math.random().toString(36).slice(2, 9), title: "Task", priority: "low", category: "other", recurring: "none", completed: false, createdAt: nowIso(), ...over });
const wish = (over = {}) => ({ id: "w-" + Math.random().toString(36).slice(2, 9), name: "Lamp", price: 1150, category: "home", priority: "medium", purchased: false, createdAt: nowIso(), ...over });

const R = client("R"), D = client("D"), E = client("E");
for (const c of [R, D, E]) await warmUp(c.db);
const ur = (await createUserWithEmailAndPassword(R.auth, "rules@example.com", "password-r")).user;
const ud = (await createUserWithEmailAndPassword(D.auth, "dana@example.com", "password-d")).user;
const ue = (await createUserWithEmailAndPassword(E.auth, "eve@example.com", "password-e")).user;

// ------------------------------------------------------------------
console.log("\n[7] New fields: accepted when valid, rejected when not");
emu.setDb(R.db);
await sync.syncUserProfile(ur);
await sync.writeFullWorkspace(ur.uid, sample, false);
const tpath = (id) => doc(R.db, "users", ur.uid, "tasks", id);
await expectOk("task with anchorDay 31 and retainFrom (create)", () => setDoc(tpath("t-a"), rec(ur.uid, task({ id: "t-a", recurring: "monthly", dueDate: "2026-02-28", anchorDay: 31, completed: true, retainFrom: nowIso() }))));
await expectOk("…and updated (reopened: anchorDay 1, retainFrom removed)", async () => {
  const d = (await getDoc(tpath("t-a"))).data();
  delete d.retainFrom;
  await setDoc(tpath("t-a"), { ...d, anchorDay: 1, dueDate: "2026-03-01", completed: false, syncedAt: serverTimestamp() });
});
for (const [label, v] of [["0", 0], ["32", 32], ["1.5", 1.5], ['"31" (text)', "31"]]) {
  await expectDenied(`anchorDay ${label}`, () => setDoc(tpath("t-bad"), rec(ur.uid, task({ id: "t-bad", anchorDay: v }))));
}
await expectDenied("retainFrom that isn't a date-time", () => setDoc(tpath("t-bad2"), rec(ur.uid, task({ id: "t-bad2", completed: true, retainFrom: "yesterday" }))));

// Repeats: weekdays, and custom with its rule
await expectOk("task repeating on weekdays", () => setDoc(tpath("t-wd"), rec(ur.uid, task({ id: "t-wd", recurring: "weekdays", dueDate: "2026-12-07" }))));
await expectOk("custom repeat: every 2 weeks on Mon/Wed until a date", () =>
  setDoc(tpath("t-c1"), rec(ur.uid, task({ id: "t-c1", recurring: "custom", dueDate: "2026-12-07", repeatRule: { every: 2, unit: "week", days: [1, 3], until: "2027-03-01" } }))));
await expectOk("custom repeat: every 3 days, no end", () => setDoc(tpath("t-c2"), rec(ur.uid, task({ id: "t-c2", recurring: "custom", dueDate: "2026-12-07", repeatRule: { every: 3, unit: "day" } }))));
await expectOk("…changed back to weekly (rule removed)", async () => {
  const d = (await getDoc(tpath("t-c2"))).data();
  delete d.repeatRule;
  await setDoc(tpath("t-c2"), { ...d, recurring: "weekly", syncedAt: serverTimestamp() });
});
for (const [label, over] of [
  ["custom without a rule", { recurring: "custom" }],
  ["a rule on a task that isn't custom", { recurring: "weekly", repeatRule: { every: 1, unit: "week", days: [1] } }],
  ["an unknown repeat", { recurring: "hourly" }],
  ["every 0", { recurring: "custom", repeatRule: { every: 0, unit: "day" } }],
  ["every 100", { recurring: "custom", repeatRule: { every: 100, unit: "day" } }],
  ["every 1.5", { recurring: "custom", repeatRule: { every: 1.5, unit: "day" } }],
  ["unit month", { recurring: "custom", repeatRule: { every: 1, unit: "month" } }],
  ["weekday 7", { recurring: "custom", repeatRule: { every: 1, unit: "week", days: [7] } }],
  ["the same weekday twice", { recurring: "custom", repeatRule: { every: 1, unit: "week", days: [1, 1] } }],
  ["an empty list of days", { recurring: "custom", repeatRule: { every: 1, unit: "week", days: [] } }],
  ["an end date that isn't a date", { recurring: "custom", repeatRule: { every: 1, unit: "day", until: "soon" } }],
  ["an extra field in the rule", { recurring: "custom", repeatRule: { every: 1, unit: "day", count: 5 } }],
]) {
  await expectDenied(`repeat: ${label}`, () => setDoc(tpath("t-rbad"), rec(ur.uid, task({ id: "t-rbad", dueDate: "2026-12-07", ...over }))));
}
const wpath = (id) => doc(R.db, "users", ur.uid, "wishlist", id);
await expectOk("wishlist item with expenseId", () => setDoc(wpath("w-a"), rec(ur.uid, wish({ id: "w-a", purchased: true, purchasedOn: "2026-11-30", expenseId: "x_abc123" }))));
await expectDenied("expenseId that isn't text", () => setDoc(wpath("w-bad"), rec(ur.uid, wish({ id: "w-bad", expenseId: 42 }))));
await expectDenied("expenseId longer than 2,000 characters", () => setDoc(wpath("w-bad2"), rec(ur.uid, wish({ id: "w-bad2", expenseId: "x".repeat(2001) }))));
const months = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${2000 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, 25000]));
const withBudgets = (v) => ({ ...sample, settings: { ...sample.settings, monthlyBudgets: v } });
await expectOk("settings with monthlyBudgets for 3 months (syncWorkspaceDiff)", () => sync.syncWorkspaceDiff(ur.uid, sample, withBudgets({ "2026-09": 25000, "2026-10": 25000, "2026-11": 30000 })));
await expectOk("settings with 2,400 months of budgets", () => sync.syncWorkspaceDiff(ur.uid, sample, withBudgets(months(2400))));
await expectDenied("settings with 2,401 months of budgets", () => sync.syncWorkspaceDiff(ur.uid, sample, withBudgets(months(2401))));
await expectDenied("monthlyBudgets as a list", () => sync.syncWorkspaceDiff(ur.uid, sample, withBudgets([25000])));
await expectDenied("monthlyBudgets as text", () => sync.syncWorkspaceDiff(ur.uid, sample, withBudgets("25000")));
// "Repeat my budget every month" and "Monthly money summary": optional on/off settings
const withSetting = (k, v) => ({ ...sample, settings: { ...sample.settings, [k]: v } });
await expectOk("settings with budgetRepeat on", () => sync.syncWorkspaceDiff(ur.uid, sample, withSetting("budgetRepeat", true)));
await expectOk("settings with monthlyReport off", () => sync.syncWorkspaceDiff(ur.uid, sample, withSetting("monthlyReport", false)));
await expectDenied("budgetRepeat as text", () => sync.syncWorkspaceDiff(ur.uid, sample, withSetting("budgetRepeat", "yes")));
await expectDenied("monthlyReport as a number", () => sync.syncWorkspaceDiff(ur.uid, sample, withSetting("monthlyReport", 1)));
await expectDenied("an unknown setting is still refused", () => sync.syncWorkspaceDiff(ur.uid, sample, withSetting("budgetRepeatX", true)));
const newCfg = { enabled: true, minutesBefore: [60, 10], preset: "standard", soundEnabled: true, sound: "musicbox", volume: 0.45, snoozeMinutes: 5, repeatAlarm: false };
const oldCfg = { ...newCfg, alarmEnabled: true, alarmLeadMinutes: 2 };
await expectOk("reminder settings in the new shape (no alarmEnabled/alarmLeadMinutes)", () => setDoc(tpath("t-cfg-new"), rec(ur.uid, task({ id: "t-cfg-new", dueDate: "2026-12-01", dueTime: "10:00", reminder: newCfg }))));
await expectOk("reminder settings in the old shape (records saved before the change)", () => setDoc(tpath("t-cfg-old"), rec(ur.uid, task({ id: "t-cfg-old", dueDate: "2026-12-01", dueTime: "10:00", reminder: oldCfg }))));
await expectOk("event and bill with the new reminder shape", async () => {
  await setDoc(doc(R.db, "users", ur.uid, "events", "e-cfg"), rec(ur.uid, { id: "e-cfg", title: "Dentist", date: "2026-12-02", allDay: false, startTime: "10:00", category: "appointment", reminder: newCfg }));
  await setDoc(doc(R.db, "users", ur.uid, "bills", "b-cfg"), rec(ur.uid, { id: "b-cfg", name: "Rent", amount: 15000, dueDate: "2026-12-05", category: "rent", frequency: "monthly", offsets: [3], history: [], reminder: newCfg }));
});
await expectDenied("old key with a wrong type (alarmLeadMinutes as text)", () => setDoc(tpath("t-cfg-bad1"), rec(ur.uid, task({ id: "t-cfg-bad1", reminder: { ...newCfg, alarmLeadMinutes: "2" } }))));
await expectDenied("old key with a wrong type (alarmEnabled as text)", () => setDoc(tpath("t-cfg-bad2"), rec(ur.uid, task({ id: "t-cfg-bad2", reminder: { ...newCfg, alarmEnabled: "yes" } }))));
await expectDenied("reminder settings missing a required key (preset)", () => { const c = { ...newCfg }; delete c.preset; return setDoc(tpath("t-cfg-bad3"), rec(ur.uid, task({ id: "t-cfg-bad3", reminder: c }))); });
await expectDenied("reminder settings with an unknown key", () => setDoc(tpath("t-cfg-bad4"), rec(ur.uid, task({ id: "t-cfg-bad4", reminder: { ...newCfg, loud: true } }))));
emu.setDb(E.db);
await expectDenied("another user writes a task with the new fields into this account", () => setDoc(doc(E.db, "users", ur.uid, "tasks", "t-x"), rec(ur.uid, task({ id: "t-x", anchorDay: 5 }))));
await expectDenied("another user reads this account's per-month budgets", () => getDoc(doc(E.db, "users", ur.uid, "appData", "workspace")));

// ------------------------------------------------------------------
console.log("\n[8] The app's store against the emulator: load, upkeep, sync, reload");
emu.setDb(D.db);
installBrowserGlobals();
const store = await src("data/store.ts");
const date = await src("lib/date.ts");
const today = date.todayISO();
const cur = today.slice(0, 7);
const lastMonthDay = date.addMonths(today, -1);

const seeded = clone(sample);
seeded.settings = { ...seeded.settings, monthlyBudget: 25000 };
delete seeded.settings.monthlyBudgets;
seeded.reminders = []; // this section is about tasks, budgets and the wishlist ([9] covers reminders)
seeded.tasks = [
  task({ id: "t-expired", title: "Finished long ago", completed: true, completedAt: new Date(Date.now() - 31 * DAY).toISOString(), dueDate: "2026-09-01" }),
  task({ id: "t-recent", title: "Finished last week", completed: true, completedAt: new Date(Date.now() - 7 * DAY).toISOString() }),
  task({ id: "t-legacy", title: "Completed before completion times", completed: true }),
  task({ id: "t-open", title: "Still to do", dueDate: today }),
  task({ id: "t-month", title: "Pay card", dueDate: "2026-01-31", recurring: "monthly" }),
];
seeded.expenses = [{ id: "x-last", title: "Last month", amount: 500, category: "food", date: lastMonthDay }];
seeded.wishlist = [wish({ id: "w-buy", name: "Desk lamp", price: 1150, category: "home" })];
await sync.syncUserProfile(ud);
await expectOk("cloud workspace written the way a previous app version left it", () => sync.writeFullWorkspace(ud.uid, seeded, false));

await expectOk("sign-in loads it (store.bindAuthenticatedUser)", async () => { await store.bindAuthenticatedUser(ud); return store.getState().tasks.length === 4; });
await expectOk("upkeep changes are uploaded (store.flushCloudSync)", () => store.flushCloudSync().then(() => !store.getStorageError() || Promise.reject(new Error(store.getStorageError()))));
let cloud = (await sync.fetchUserWorkspace(ud.uid)).rawState;
const ct = (id) => cloud.tasks.find((t) => t.id === id);
await expectOk("the task completed 31 days ago is deleted from the cloud", () => !ct("t-expired"));
await expectOk("the task completed last week stays", () => !!ct("t-recent"));
await expectOk("the completed task without a completion time got its retention start (retainFrom)", () => typeof ct("t-legacy")?.retainFrom === "string" && !ct("t-legacy").completedAt);
await expectOk("open tasks are untouched", () => !!ct("t-open") && !ct("t-open").completed);
await expectOk("per-month budgets saved: last month and this month at ₱25,000", () => cloud.settings.monthlyBudgets?.[cur] === 25000 && cloud.settings.monthlyBudgets?.[lastMonthDay.slice(0, 7)] === 25000);

const r1 = store.toggleTask("t-month");
store.markWishPurchased("w-buy");
const x = store.createExpenseForWish("w-buy");
store.updateSettings({ monthlyBudget: 30000 });
store.setMonthBudget(lastMonthDay.slice(0, 7), 20000);
await store.flushCloudSync();
cloud = (await sync.fetchUserWorkspace(ud.uid)).rawState;
await expectOk("completed monthly task's next copy synced with anchorDay 31, due after today", () => {
  const n = cloud.tasks.find((t) => t.id === r1.spawned?.id);
  return n?.anchorDay === 31 && n.dueDate > today && cloud.tasks.find((t) => t.id === "t-month")?.spawnedId === n.id;
});
await expectOk("purchase synced: item bought today, linked expense in the cloud", () => {
  const w = cloud.wishlist.find((i) => i.id === "w-buy");
  return w.purchased && w.purchasedOn === today && w.expenseId === x.id && cloud.expenses.some((e) => e.id === x.id && e.amount === 1150 && e.category === "home");
});
await expectOk("budgets synced: this month ₱30,000, last month ₱20,000", () => cloud.settings.monthlyBudgets[cur] === 30000 && cloud.settings.monthlyBudgets[lastMonthDay.slice(0, 7)] === 20000 && cloud.settings.monthlyBudget === 30000);

store.unmarkWishPurchased("w-buy", { removeExpense: true });
store.toggleTask("t-month"); // reopen: the untouched next copy goes away
await store.flushCloudSync();
cloud = (await sync.fetchUserWorkspace(ud.uid)).rawState;
await expectOk("un-marking with 'Remove expense' deletes the expense in the cloud and unlinks the item", () =>
  !cloud.expenses.some((e) => e.id === x.id) && !("expenseId" in cloud.wishlist.find((i) => i.id === "w-buy")) && !cloud.wishlist.find((i) => i.id === "w-buy").purchased);
await expectOk("reopening the monthly task deletes its untouched next copy in the cloud", () => !cloud.tasks.some((t) => t.id === r1.spawned.id) && !cloud.tasks.find((t) => t.id === "t-month").completed);

await store.clearAuthenticatedSession();
localStorage.clear(); // a different browser: nothing cached
await expectOk("signing in again on a fresh browser loads the same data", async () => {
  await store.bindAuthenticatedUser(ud);
  const s = store.getState();
  return s.settings.monthlyBudgets[cur] === 30000 && s.settings.monthlyBudgets[lastMonthDay.slice(0, 7)] === 20000 && !s.tasks.some((t) => t.id === "t-expired")
    && typeof s.tasks.find((t) => t.id === "t-legacy")?.retainFrom === "string";
});
await expectOk("…without changing anything further in the cloud", async () => {
  await store.flushCloudSync();
  const again = (await sync.fetchUserWorkspace(ud.uid)).rawState;
  return JSON.stringify(again.tasks.map((t) => t.id).sort()) === JSON.stringify(cloud.tasks.map((t) => t.id).sort()) && !store.getStorageError();
});
await store.clearAuthenticatedSession();

// ------------------------------------------------------------------
console.log("\n[9] Reminders become tasks: real sign-in, rules and sync");
{
  emu.setDb(E.db);
  const plus = (n) => date.addDays(today, n);
  const legacy = clone(sample);
  legacy.tasks = [task({ id: "t-keep", title: "Existing task", dueDate: today })];
  legacy.reminders = [
    ...clone(sample.reminders ?? []),
    { id: "r-done", title: "Paid the rent", date: today, category: "bill", offsets: [], customDates: [], repeat: "none", done: true },
    { id: "r-month", title: "Water bill", date: plus(3), time: "08:15", category: "bill", offsets: [1], customDates: [], repeat: "monthly", notes: "Account 1234", done: false,
      reminder: { enabled: true, minutesBefore: [1440, 30], preset: "persistent", soundEnabled: true, sound: "bells", volume: 0.7, snoozeMinutes: 10, repeatAlarm: true } },
    { id: "r-extra", title: "Concert tickets on sale", date: plus(9), category: "sale", offsets: [0], customDates: [plus(2), plus(6)], repeat: "none", done: false },
  ];
  const remIds = legacy.reminders.map((r) => r.id);
  await sync.syncUserProfile(ue);
  await expectOk(`cloud workspace as the previous app version left it (${remIds.length} reminders, 1 task)`, () => sync.writeFullWorkspace(ue.uid, legacy, false));
  await expectOk("signing in converts every reminder into a task", async () => {
    await store.bindAuthenticatedUser(ue);
    const s = store.getState();
    return s.reminders.length === 0 && remIds.every((id) => s.tasks.some((t) => t.id === `rem-${id}`));
  });
  await expectOk("the converted tasks pass the Firestore rules and are uploaded", () => store.flushCloudSync().then(() => !store.getStorageError() || Promise.reject(new Error(store.getStorageError()))));
  let c9 = (await sync.fetchUserWorkspace(ue.uid)).rawState;
  await expectOk("cloud: every reminder is now exactly one task", () => remIds.every((id) => c9.tasks.filter((t) => t.id === `rem-${id}`).length === 1) && c9.tasks.length === 1 + remIds.length, `${c9.tasks.length} tasks`);
  await expectOk("cloud: no reminders left", () => c9.reminders.length === 0);
  await expectOk("cloud: the existing task is untouched", () => c9.tasks.find((t) => t.id === "t-keep")?.title === "Existing task");
  await expectOk("cloud: titles, notes and times kept; dates kept (repeating ones on their next date)", () =>
    legacy.reminders.every((r) => {
      const t = c9.tasks.find((x) => x.id === `rem-${r.id}`);
      return t.title === r.title && (t.dueTime ?? null) === (r.time ?? null) && (t.description ?? null) === (r.notes ?? null)
        && (r.repeat === "none" ? t.dueDate === r.date && t.recurring === "none" : t.recurring === r.repeat && t.dueDate >= today);
    }));
  const m = c9.tasks.find((t) => t.id === "rem-r-month");
  await expectOk("cloud: a reminder's own alarm settings kept exactly", () => JSON.stringify(m.reminder) === JSON.stringify(legacy.reminders.find((r) => r.id === "r-month").reminder));
  await expectOk("cloud: extra heads-up dates became days-before alerts", () => JSON.stringify(c9.tasks.find((t) => t.id === "rem-r-extra").reminder.minutesBefore) === JSON.stringify([10080, 4320]));
  await expectOk("cloud: the done reminder is a completed task with its 30-day retention started", () => { const t = c9.tasks.find((x) => x.id === "rem-r-done"); return t.completed === true && typeof t.retainFrom === "string"; });

  // A reminder delete that never reached the cloud (interrupted upload) or a reminder an older
  // version of the app wrote again: converted on the next sign-in, without a second task.
  await store.clearAuthenticatedSession();
  localStorage.clear();
  const leftover = legacy.reminders[0];
  await setDoc(doc(E.db, "users", ue.uid, "reminders", leftover.id), rec(ue.uid, leftover));
  await expectOk("a leftover reminder is converted on the next sign-in, with no duplicate task", async () => {
    await store.bindAuthenticatedUser(ue);
    await store.flushCloudSync();
    const c = (await sync.fetchUserWorkspace(ue.uid)).rawState;
    return c.reminders.length === 0 && c.tasks.filter((t) => t.id === `rem-${leftover.id}`).length === 1 && c.tasks.length === c9.tasks.length && !store.getStorageError();
  });

  // An older app version on another device adds a reminder while this one is open.
  const { signInWithEmailAndPassword } = await import("firebase/auth");
  const OLD = client("old-device");
  await signInWithEmailAndPassword(OLD.auth, "eve@example.com", "password-e");
  await warmUp(OLD.db);
  const added = { id: "r-live", title: "Dentist (added on an old phone)", date: plus(4), time: "15:00", category: "appointment", offsets: [1], customDates: [], repeat: "none", done: false };
  await setDoc(doc(OLD.db, "users", ue.uid, "reminders", added.id), rec(ue.uid, added));
  await expectOk("a reminder added by an older app on another device becomes a task here while open", async () => {
    for (let i = 0; i < 60 && !store.getState().tasks.some((t) => t.id === "rem-r-live"); i++) await new Promise((r) => setTimeout(r, 250));
    if (!store.getState().tasks.some((t) => t.id === "rem-r-live")) throw new Error("not converted within 15 s");
    await store.flushCloudSync();
    const c = (await sync.fetchUserWorkspace(ue.uid)).rawState;
    return c.reminders.length === 0 && c.tasks.filter((t) => t.id === "rem-r-live").length === 1 && c.tasks.find((t) => t.id === "rem-r-live").dueTime === "15:00";
  });
  await store.clearAuthenticatedSession();
  await terminate(OLD.db);
}

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
for (const c of [R, D, E]) await terminate(c.db);
process.exit(fail ? 1 : 0);
