// Logic tests for pending changes (src/data/pendingChanges.ts): what counts as a change the cloud
// hasn't confirmed, and how kept changes are applied on top of the cloud copy at sign-in without
// ever overwriting a newer change from another device or bringing back something deleted.
// No Firebase involved. Run: npm run test:pending
import { appModule, installBrowserGlobals, registerAppHooks } from "./support/hooks.mjs";

registerAppHooks("./firebase-null.mjs");
const storage = installBrowserGlobals();
const pc = await appModule("data/pendingChanges.ts");
const mock = await appModule("data/mock.ts");
const sync = await appModule("data/firestoreSync.ts");

let pass = 0, fail = 0;
const failures = [];
function check(label, fn) {
  try {
    const r = fn();
    if (r === false) throw new Error("check returned false");
    pass++;
    console.log(`  PASS  ${label}${typeof r === "string" ? ` (${r})` : ""}`);
  } catch (e) {
    fail++;
    failures.push(label);
    console.log(`  FAIL  ${label} → ${e.message}`);
  }
}
const eq = (a, b, what = "") => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  return true;
};
const clone = (x) => JSON.parse(JSON.stringify(x));
const task = (id, over = {}) => ({ id, title: `Task ${id}`, priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: "2026-12-01T08:00:00.000Z", ...over });
/** A cloud copy with three tasks, a bill, two brain-dump notes and settings. */
function cloudCopy() {
  const s = mock.emptyState();
  s.tasks = [task("t1"), task("t2"), task("t3")];
  s.bills = [{ id: "b1", name: "Rent", amount: 1000, dueDate: "2026-12-20", frequency: "monthly", category: "housing" }];
  s.captures = [{ id: "c1", text: "older note", createdAt: "2026-12-01T08:00:00.000Z" }, { id: "c0", text: "oldest", createdAt: "2026-11-30T08:00:00.000Z" }];
  s.settings = { ...s.settings, name: "Pia", currency: "PHP", monthlyBudget: 1000 };
  return s;
}
/** Pending changes of `local` made on top of `base`, as one page would keep them. */
const journalOf = (base, local, { sent = [], at = 1000, page = "p1" } = {}) => ({ v: 1, uid: "u1", page, saved: at, units: pc.buildPendingUnits(base, local, sent, [], at) });
const units = (base, local) => pc.buildPendingUnits(base, local, [], [], 1);
const findTask = (s, id) => s.tasks.find((t) => t.id === id);

console.log("\n[PC1] Fingerprints");
check("key order and undefined values don't matter (Firestore keeps neither)", () =>
  pc.canonicalJson({ b: 1, a: { d: undefined, c: [2, 1] } }) === pc.canonicalJson({ a: { c: [2, 1] }, b: 1 }));
check("list order does matter", () => pc.fingerprint([1, 2]) !== pc.fingerprint([2, 1]));
check("missing is different from null and from empty", () => new Set([pc.fingerprint(undefined), pc.fingerprint(null), pc.fingerprint(""), pc.fingerprint({})]).size === 4);
check("same content, same fingerprint", () => pc.fingerprint(task("x")) === pc.fingerprint(clone(task("x"))));

console.log("\n[PC2] What counts as a pending change");
check("nothing changed: nothing pending", () => units(cloudCopy(), cloudCopy()).length === 0);
check("a ticked task: exactly that task", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: base.tasks.map((t) => (t.id === "t2" ? { ...t, completed: true } : t)) };
  const u = units(base, local);
  return eq(u.map((x) => [x.kind, x.field, x.key, x.value.completed]), [["record", "tasks", "t2", true]]) && u[0].ok.length === 1;
});
check("a new record has no cloud version (made on top of 'missing')", () => {
  const base = cloudCopy();
  const u = units(base, { ...base, tasks: [...base.tasks, task("t9")] });
  return eq(u.map((x) => [x.key, x.ok]), [["t9", ["-"]]]);
});
check("a deleted record is a deletion", () => {
  const base = cloudCopy();
  const u = units(base, { ...base, bills: [] });
  return eq(u.map((x) => [x.field, x.key, x.deleted, "value" in x]), [["bills", "b1", true, false]]);
});
check("a setting is its own change (field level), the other settings are not", () => {
  const base = cloudCopy();
  const u = units(base, { ...base, settings: { ...base.settings, currency: "USD" } });
  return eq(u.map((x) => [x.kind, x.field, x.key, x.value]), [["entry", "settings", "currency", "USD"]]);
});
check("a new brain-dump note is one item, with its place in the list", () => {
  const base = cloudCopy();
  const u = units(base, { ...base, captures: [{ id: "c2", text: "new", createdAt: "2026-12-03T08:00:00.000Z" }, ...base.captures] });
  return eq(u.map((x) => [x.kind, x.field, x.key, x.pos]), [["item", "captures", "c2", 0]]);
});
check("read markers and alarm states are per key", () => {
  const base = cloudCopy();
  const u = units(base, { ...base, notifRead: { ...base.notifRead, n1: true }, alarmStates: { ...base.alarmStates, "task:t1": { key: "task:t1", status: "dismissed" } } });
  return eq(u.map((x) => [x.field, x.key]).sort(), [["alarmStates", "task:t1"], ["notifRead", "n1"]]);
});
check("announcements are never pending (they aren't stored in the cloud)", () => {
  const base = cloudCopy();
  return units(base, { ...base, announcements: [] }).length === 0;
});
check("the same content in new objects (e.g. reloaded) is not a change", () => units(cloudCopy(), clone(cloudCopy())).length === 0);

console.log("\n[PC3] Multiple edits, and uploads not confirmed yet");
check("several edits to one record: one change, latest value, still made on top of the confirmed version", () => {
  const base = cloudCopy();
  let local = base;
  for (const title of ["first", "second", "third"]) local = { ...local, tasks: local.tasks.map((t) => (t.id === "t1" ? { ...t, title } : t)) };
  local = { ...local, tasks: local.tasks.map((t) => (t.id === "t1" ? { ...t, completed: true } : t)) };
  const u = units(base, local);
  return u.length === 1 && u[0].value.title === "third" && u[0].value.completed === true && eq(u[0].ok, [pc.fingerprint(findTask(base, "t1"))]);
});
check("versions sent but not confirmed are also accepted as this device's own", () => {
  const base = cloudCopy();
  const v1 = { ...base, tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, title: "v1" } : t)) };
  const v2 = { ...v1, tasks: v1.tasks.map((t) => (t.id === "t1" ? { ...t, title: "v2" } : t)) };
  const sent = pc.sentFingerprints(base, v1);
  const u = pc.buildPendingUnits(base, v2, [sent], [], 1);
  return u.length === 1 && u[0].ok.includes(pc.fingerprint(findTask(base, "t1"))) && u[0].ok.includes(pc.fingerprint(findTask(v1, "t1")));
});
check("a change keeps its time while its value stays the same, and gets a new time when it changes", () => {
  const base = cloudCopy();
  const a = { ...base, tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, title: "a" } : t)) };
  const first = pc.buildPendingUnits(base, a, [], [], 100);
  const again = pc.buildPendingUnits(base, { ...a }, [], first, 200);
  const changed = pc.buildPendingUnits(base, { ...a, tasks: a.tasks.map((t) => (t.id === "t1" ? { ...t, title: "b" } : t)) }, [], again, 300);
  return first[0].at === 100 && again[0].at === 100 && changed[0].at === 300;
});

console.log("\n[PC4] Applying kept changes on top of the cloud copy");
check("cloud unchanged since: the edit is applied", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: base.tasks.map((t) => (t.id === "t2" ? { ...t, completed: true } : t)) };
  const { state, report } = pc.applyPendingChanges(cloudCopy(), [journalOf(base, local)]);
  return findTask(state, "t2").completed === true && report.applied === 1 && report.conflicts.length === 0;
});
check("a new record is added, a deleted one removed", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: [...base.tasks.filter((t) => t.id !== "t3"), task("t9")] };
  const { state, report } = pc.applyPendingChanges(cloudCopy(), [journalOf(base, local)]);
  return eq(state.tasks.map((t) => t.id), ["t1", "t2", "t9"]) && report.applied === 2;
});
check("another device changed the same record since: its version is kept (never overwritten)", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, title: "phone" } : t)) };
  const cloud = cloudCopy();
  cloud.tasks[0] = { ...cloud.tasks[0], title: "laptop" };
  const { state, report } = pc.applyPendingChanges(cloud, [journalOf(base, local)]);
  return findTask(state, "t1").title === "laptop" && eq(report.conflicts, [{ kind: "record", field: "tasks", key: "t1" }]);
});
check("deleted on another device, edited here: stays deleted (not brought back)", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, completed: true } : t)) };
  const cloud = cloudCopy();
  cloud.tasks = cloud.tasks.filter((t) => t.id !== "t1");
  const { state, report } = pc.applyPendingChanges(cloud, [journalOf(base, local)]);
  return !findTask(state, "t1") && report.conflicts.length === 1 && report.applied === 0;
});
check("deleted here, deleted on another device too: stays deleted, nothing to do", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: base.tasks.filter((t) => t.id !== "t1") };
  const cloud = cloudCopy();
  cloud.tasks = cloud.tasks.filter((t) => t.id !== "t1");
  const { state, report } = pc.applyPendingChanges(cloud, [journalOf(base, local)]);
  return !findTask(state, "t1") && report.alreadyThere === 1 && report.conflicts.length === 0;
});
check("deleted here, but changed on another device since: the newer version is kept", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: base.tasks.filter((t) => t.id !== "t1") };
  const cloud = cloudCopy();
  cloud.tasks[0] = { ...cloud.tasks[0], title: "renamed on laptop" };
  const { state, report } = pc.applyPendingChanges(cloud, [journalOf(base, local)]);
  return findTask(state, "t1")?.title === "renamed on laptop" && report.conflicts.length === 1;
});
check("the cloud already has it (e.g. the upload got through): counted, nothing changed", () => {
  const base = cloudCopy();
  const local = { ...base, tasks: base.tasks.map((t) => (t.id === "t2" ? { ...t, completed: true } : t)) };
  const { report } = pc.applyPendingChanges(clone(local), [journalOf(base, local)]);
  return report.alreadyThere === 1 && report.applied === 0 && report.conflicts.length === 0;
});
check("the cloud holds a version this device sent but never saw confirmed: the later edit is applied", () => {
  const base = cloudCopy();
  const v1 = { ...base, tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, title: "v1" } : t)) };
  const v2 = { ...v1, tasks: v1.tasks.map((t) => (t.id === "t1" ? { ...t, title: "v2" } : t)) };
  const { state, report } = pc.applyPendingChanges(clone(v1), [journalOf(base, v2, { sent: [pc.sentFingerprints(base, v1)] })]);
  return findTask(state, "t1").title === "v2" && report.applied === 1;
});
check("settings: this device's currency and another device's name both survive", () => {
  const base = cloudCopy();
  const local = { ...base, settings: { ...base.settings, currency: "USD" } };
  const cloud = cloudCopy();
  cloud.settings = { ...cloud.settings, name: "Pia M" };
  const { state, report } = pc.applyPendingChanges(cloud, [journalOf(base, local)]);
  return state.settings.currency === "USD" && state.settings.name === "Pia M" && report.applied === 1;
});
check("settings: the same setting changed on both devices keeps the other device's", () => {
  const base = cloudCopy();
  const local = { ...base, settings: { ...base.settings, monthlyBudget: 2000 } };
  const cloud = cloudCopy();
  cloud.settings = { ...cloud.settings, monthlyBudget: 3000 };
  const { state, report } = pc.applyPendingChanges(cloud, [journalOf(base, local)]);
  return state.settings.monthlyBudget === 3000 && report.conflicts.length === 1;
});
check("brain-dump notes: new ones go first in this device's order; one added elsewhere stays", () => {
  const base = cloudCopy();
  const local = { ...base, captures: [{ id: "n1", text: "a", createdAt: "x" }, { id: "n2", text: "b", createdAt: "x" }, ...base.captures.filter((c) => c.id !== "c0")] };
  const cloud = cloudCopy();
  cloud.captures = [{ id: "laptop", text: "from laptop", createdAt: "y" }, ...cloud.captures];
  const { state } = pc.applyPendingChanges(cloud, [journalOf(base, local)]);
  return eq(state.captures.map((c) => c.id), ["n1", "n2", "laptop", "c1"]);
});
check("changes kept by two pages (tabs): both applied; for the same record the most recent wins", () => {
  const base = cloudCopy();
  const a = { ...base, tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, title: "tab A" } : t.id === "t2" ? { ...t, completed: true } : t)) };
  const b = { ...base, tasks: base.tasks.map((t) => (t.id === "t1" ? { ...t, title: "tab B (later)" } : t.id === "t3" ? { ...t, completed: true } : t)) };
  const { state } = pc.applyPendingChanges(cloudCopy(), [journalOf(base, a, { at: 100, page: "A" }), journalOf(base, b, { at: 200, page: "B" })]);
  return findTask(state, "t1").title === "tab B (later)" && findTask(state, "t2").completed && findTask(state, "t3").completed;
});
check("the cloud copy itself is never modified", () => {
  const base = cloudCopy();
  const cloud = cloudCopy();
  const before = JSON.stringify(cloud);
  pc.applyPendingChanges(cloud, [journalOf(base, { ...base, tasks: [], settings: { ...base.settings, currency: "EUR" }, captures: [] })]);
  return JSON.stringify(cloud) === before;
});

console.log("\n[PC5] Coverage and cost");
check("every record collection synced to the cloud is covered", () => eq([...pc.RECORD_COLLECTIONS], [...sync.DOMAIN_COLLECTIONS]));
check("every account-wide field stored in the cloud is covered (all but announcements)", () => {
  const expected = Object.keys(mock.emptyState()).filter((k) => !pc.RECORD_COLLECTIONS.includes(k) && k !== "announcements").sort();
  return eq([...pc.WORKSPACE_FIELDS].sort(), expected);
});
check("one edit in a large workspace (3,000 records) is quick to record", () => {
  const base = cloudCopy();
  base.tasks = Array.from({ length: 3000 }, (_, i) => task(`big${i}`, { notes: "x".repeat(200) }));
  const local = { ...base, tasks: base.tasks.map((t, i) => (i === 1500 ? { ...t, completed: true } : t)) };
  const t0 = performance.now();
  let u;
  for (let i = 0; i < 10; i++) u = units(base, local);
  const ms = (performance.now() - t0) / 10;
  if (u.length !== 1 || ms > 50) throw new Error(`${u.length} changes, ${ms.toFixed(1)} ms`);
  return `${ms.toFixed(1)} ms per edit`;
});

console.log("\n[PC6] Kept on the device, per account and per page");
storage.clear();
storage.setItem(pc.pendingKey("u1", "p1"), JSON.stringify({ v: 1, uid: "u1", page: "p1", saved: 1, units: [] }));
storage.setItem(pc.pendingKey("u1", "p2"), JSON.stringify({ v: 1, uid: "u1", page: "p2", saved: 1, units: [] }));
storage.setItem(pc.pendingKey("u2", "p1"), JSON.stringify({ v: 1, uid: "u2", page: "p1", saved: 1, units: [] }));
storage.setItem(pc.pendingKey("u1", "bad"), "{not json");
storage.setItem("mylifehub:cache:u1", "{}");
check("an account's pages are read; other accounts and damaged entries are not", () => eq(pc.readPendingJournals("u1").map((j) => j.page).sort(), ["p1", "p2"]));
check("removing one page's entry leaves the others", () => {
  pc.removePendingJournals("u1", ["p1"]);
  return eq(pc.readPendingJournals("u1").map((j) => j.page), ["p2"]) && pc.readPendingJournals("u2").length === 1;
});
check("removing an account's entries leaves other accounts and other data alone", () => {
  pc.removePendingJournals("u1");
  return storage.getItem(pc.pendingKey("u1", "p2")) === null && storage.getItem(pc.pendingKey("u1", "bad")) === null && pc.readPendingJournals("u2").length === 1 && storage.getItem("mylifehub:cache:u1") === "{}";
});

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
process.exit(fail ? 1 : 0);
