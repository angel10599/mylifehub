// Logic tests for task completion, repeats, 30-day history, alarms on reopen, per-month budgets
// and wishlist purchases, run against the app's real TypeScript modules (store, selectors, alarm
// engine) in Node. No Firebase involved. Run: npm run test:logic
import { appModule, installBrowserGlobals, registerAppHooks } from "./support/hooks.mjs";

registerAppHooks("./firebase-null.mjs");
installBrowserGlobals();
const src = appModule;

const store = await src("data/store.ts");
const life = await src("data/taskLifecycle.ts");
const budgets = await src("data/budgets.ts");
const sel = await src("data/selectors.ts");
const alarms = await src("data/alarms.ts");
const date = await src("lib/date.ts");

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

const DAY = 86_400_000;
const today = date.todayISO();
const plus = (n) => date.addDays(today, n);
const nowIso = () => new Date().toISOString();
const base = () => store.getState();
let seq = 0;
const mkTask = (over = {}) => ({ id: `t-${++seq}`, title: `Task ${seq}`, priority: "medium", category: "personal", recurring: "none", completed: false, createdAt: nowIso(), ...over });
const reset = (over = {}) =>
  store.setState((s) => ({ ...s, tasks: [], expenses: [], wishlist: [], bills: [], savings: [], alarmStates: {}, alarmHistory: [], ...over }));
const T = (id) => base().tasks.find((t) => t.id === id);

// ------------------------------------------------------------------
console.log("\n[1] Repeating tasks: next valid date");
const next = life.nextTaskDueDate;
check("daily, due today → tomorrow", () => eq(next(today, "daily", today), plus(1)));
check("daily, overdue by 3 days → tomorrow (missed days skipped, never in the past)", () => eq(next(plus(-3), "daily", today), plus(1)));
check("daily, completed early (due in 5 days) → the day after its due date", () => eq(next(plus(5), "daily", today), plus(6)));
check("weekly, due Mon 2026-11-23, completed Sun 11-29 → Mon 11-30", () => eq(next("2026-11-23", "weekly", "2026-11-29"), "2026-11-30"));
check("weekly, due Mon 11-23, completed Mon 11-30 → Mon 12-07 (after today)", () => eq(next("2026-11-23", "weekly", "2026-11-30"), "2026-12-07"));
check("weekly, overdue by 5 weeks → next same weekday after today", () => eq(next("2026-10-26", "weekly", "2026-11-30"), "2026-12-07"));
check("weekly, completed early → one week after its due date", () => eq(next("2026-12-04", "weekly", "2026-11-30"), "2026-12-11"));
check("monthly Jan 31 → Feb 28 → Mar 31 → Apr 30 → May 31 (keeps the 31st)", () => {
  let t = { dueDate: "2026-01-31", recurring: "monthly" };
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const n = life.nextOccurrenceTemplate(t, t.dueDate);
    seen.push(n.dueDate);
    t = { ...t, ...n };
  }
  return eq(seen, ["2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
});
check("monthly on the 30th → Feb 28 in 2027, Feb 29 in 2028", () => {
  const a = life.nextOccurrenceTemplate({ dueDate: "2027-01-30", recurring: "monthly" }, "2027-01-30");
  const b = life.nextOccurrenceTemplate({ dueDate: "2028-01-30", recurring: "monthly" }, "2028-01-30");
  return eq([a.dueDate, b.dueDate], ["2027-02-28", "2028-02-29"]);
});
check("monthly, due Jan 15, completed Apr 20 → May 15 (Feb–Apr skipped)", () => eq(next("2026-01-15", "monthly", "2026-04-20"), "2026-05-15"));
check("monthly, due Jan 15, completed Apr 10 → Apr 15", () => eq(next("2026-01-15", "monthly", "2026-04-10"), "2026-04-15"));
check("monthly, completed early → the month after its due date", () => eq(next("2026-12-15", "monthly", "2026-11-30"), "2027-01-15"));
check("yearly Feb 29 2024 → 2025-02-28 → 2026-02-28 → 2027-02-28 → 2028-02-29", () => {
  let t = { dueDate: "2024-02-29", recurring: "yearly" };
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const n = life.nextOccurrenceTemplate(t, t.dueDate);
    seen.push(n.dueDate);
    t = { ...t, ...n };
  }
  return eq(seen, ["2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
});
check("yearly, overdue 3 years → next anniversary after today", () => eq(next("2023-06-10", "yearly", "2026-11-30"), "2027-06-10"));
check("a task moved to another day is re-anchored there (anchor 31, moved to Feb 20 → Mar 20)", () =>
  eq(life.nextOccurrenceTemplate({ dueDate: "2026-02-20", recurring: "monthly", anchorDay: 31 }, "2026-02-20").dueDate, "2026-03-20"));
check("anchor kept while the due date is its short-month form (anchor 31 on Feb 28 → Mar 31)", () =>
  eq(life.nextOccurrenceTemplate({ dueDate: "2026-02-28", recurring: "monthly", anchorDay: 31 }, "2026-02-28").dueDate, "2026-03-31"));

// ------------------------------------------------------------------
console.log("\n[2] Completing and reopening tasks (store.toggleTask)");
reset();
const plain = mkTask({ dueDate: today });
store.upsert("tasks", plain);
let r = store.toggleTask(plain.id);
check("completing records completed + completion time, no copy for a one-off task", () => {
  const t = T(plain.id);
  const age = Date.now() - Date.parse(t.completedAt);
  return t.completed && age >= 0 && age < 5000 && r.completed && !r.spawned && base().tasks.length === 1;
});
r = store.toggleTask(plain.id);
check("reopening clears completion and the retention start", () => !T(plain.id).completed && !T(plain.id).completedAt && !T(plain.id).retainFrom && r.completed === false);

reset();
const daily = mkTask({ title: "Water plants", dueDate: plus(-3), recurring: "daily" });
store.upsert("tasks", daily);
r = store.toggleTask(daily.id);
const copy1 = r.spawned;
check("overdue daily task: next copy is due tomorrow, not in the past", () => eq(copy1?.dueDate, plus(1)));
check("the completed task links to its next copy", () => T(daily.id).spawnedId === copy1.id);
store.toggleTask(daily.id);
check("reopening right away removes the untouched next copy", () => !T(copy1.id) && !T(daily.id).spawnedId && base().tasks.length === 1);
r = store.toggleTask(daily.id);
const copy2 = r.spawned;
check("completing again creates exactly one next copy", () => base().tasks.filter((t) => !t.completed).length === 1 && T(daily.id).spawnedId === copy2.id);

store.patch("tasks", copy2.id, { title: "Water plants (and the balcony ones)" });
store.toggleTask(daily.id);
check("reopening keeps a next copy the user edited", () => !!T(copy2.id) && T(daily.id).spawnedId === copy2.id);
r = store.toggleTask(daily.id);
check("…and completing again reuses it instead of adding another", () => !r.spawned && r.next?.id === copy2.id && base().tasks.length === 2);

reset();
const weekly = mkTask({ title: "Weekly review", dueDate: today, recurring: "weekly" });
store.upsert("tasks", weekly);
const w1 = store.toggleTask(weekly.id).spawned;
const w2 = store.toggleTask(w1.id).spawned; // the next copy gets done too, and spawns its own
store.toggleTask(weekly.id); // reopen the first one
check("reopening keeps a next copy that was already completed", () => !!T(w1.id) && T(w1.id).completed && T(weekly.id).spawnedId === w1.id);
r = store.toggleTask(weekly.id);
check("…and completing again adds no duplicate occurrence", () => !r.spawned && base().tasks.filter((t) => t.title === "Weekly review").length === 3 && !!T(w2.id));

reset();
const cycle = mkTask({ title: "Daily stretch", dueDate: today, recurring: "daily" });
store.upsert("tasks", cycle);
for (let i = 0; i < 6; i++) store.toggleTask(cycle.id);
check("six complete/reopen cycles leave no extra occurrences", () => base().tasks.length === 1 && !T(cycle.id).completed);
store.toggleTask(cycle.id);
check("…and a final completion leaves exactly one open next occurrence", () => base().tasks.filter((t) => !t.completed).length === 1);

reset();
const monthly = mkTask({ title: "Pay credit card", dueDate: "2026-01-31", recurring: "monthly" });
store.upsert("tasks", monthly);
const m1 = store.toggleTask(monthly.id).spawned;
check("completed monthly copy stores its anchor day (31)", () => m1.anchorDay === 31 && m1.dueDate > today);

reset();
const undoMe = mkTask({ dueDate: today });
store.upsert("tasks", undoMe);
store.toggleTask(undoMe.id);
store.setTaskCompleted(undoMe.id, false);
check("Undo (setTaskCompleted false) reopens the task", () => !T(undoMe.id).completed);
store.setTaskCompleted(undoMe.id, false);
check("…and does nothing when it's already open", () => !T(undoMe.id).completed && base().tasks.length === 1);

// ------------------------------------------------------------------
console.log("\n[3] Reopening restores the alarm");
reset();
const reminder = { enabled: true, minutesBefore: [60], preset: "standard", soundEnabled: false, sound: "chime", volume: 0.5, snoozeMinutes: 5, repeatAlarm: false };
const timed = mkTask({ title: "Call the clinic", dueDate: plus(1), dueTime: "10:00", reminder });
store.upsert("tasks", timed);
const occKey = alarms.occBaseKey("task", timed.id, timed.dueDate, "10:00");
const ringAt = alarms.parseLocalDateTime(timed.dueDate, "10:00").getTime() + 30_000; // 10:00:30, the main alarm rings at the scheduled time
store.setState((s) => ({ ...s, alarmStates: { [occKey]: { key: occKey, status: "upcoming", snoozeCount: 0, firedTriggers: { "adv:60": true } } } })); // the 1-hour heads-up already went off
check("open timed task rings at its scheduled time", () => alarms.evaluateAlarms(base(), ringAt).activeAlarms.some((a) => a.refId === timed.id));
store.toggleTask(timed.id);
check("completed: alarm state is 'completed' and it no longer rings", () =>
  base().alarmStates[occKey].status === "completed" && !alarms.evaluateAlarms(base(), ringAt).activeAlarms.some((a) => a.refId === timed.id));
store.toggleTask(timed.id);
check("reopened: alarm state is active again (status upcoming, not acted on)", () => {
  const i = base().alarmStates[occKey];
  return i.status === "upcoming" && !i.actedAt && !i.missedShown && i.snoozeCount === 0;
});
check("reopened: the 1-hour heads-up already shown isn't repeated", () => base().alarmStates[occKey].firedTriggers["adv:60"] === true);
check("reopened: the main alarm rings again at its time", () => alarms.evaluateAlarms(base(), ringAt).activeAlarms.some((a) => a.refId === timed.id));

reset();
const past = mkTask({ title: "Submit form", dueDate: plus(-1), dueTime: "10:00", reminder });
store.upsert("tasks", past);
store.toggleTask(past.id);
store.toggleTask(past.id);
check("reopening a timed task whose time passed (within 3 days) reports it as missed", () =>
  alarms.evaluateAlarms(base(), Date.now()).missedAlarms.some((a) => a.refId === past.id));

// ------------------------------------------------------------------
console.log("\n[4] Completed History: 30 days from the completion time");
const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const doneAgo = (ms, over = {}) => mkTask({ completed: true, completedAt: new Date(NOW - ms).toISOString(), ...over });
const keep = doneAgo(30 * DAY - 60_000);
const drop = doneAgo(30 * DAY);
const oldDue = doneAgo(1 * DAY, { dueDate: "2026-09-01" });
const open = mkTask({ dueDate: "2026-01-01", createdAt: "2026-01-01T00:00:00.000Z" });
const legacy = mkTask({ completed: true });
const list = [keep, drop, oldDue, open, legacy];
const after = life.applyTaskRetention(list, NOW);
check("completed 29 days 23 h 59 min ago → kept", () => after.some((t) => t.id === keep.id));
check("completed exactly 30 days ago → removed", () => !after.some((t) => t.id === drop.id));
check("counted from completion, not due date (due Sep 1, completed yesterday → kept)", () => after.some((t) => t.id === oldDue.id));
check("open tasks are never removed, however old", () => after.some((t) => t.id === open.id));
check("completed without a completion time → kept, 30 days start now (retainFrom)", () => after.find((t) => t.id === legacy.id)?.retainFrom === new Date(NOW).toISOString());
const later = life.applyTaskRetention(after, NOW + 30 * DAY);
check("…and removed 30 days after that", () => !later.some((t) => t.id === legacy.id));
check("its displayed completion time is not invented (completedAt stays empty)", () => !after.find((t) => t.id === legacy.id).completedAt);
check("nothing to do → the same array comes back (no store update, no sync)", () => life.applyTaskRetention(after, NOW + 1000) === after);
check("days left shown in Completed: 30 at completion, 1 on the last day", () =>
  life.retentionDaysLeft({ completedAt: new Date(NOW).toISOString() }, NOW) === 30 && life.retentionDaysLeft({ completedAt: new Date(NOW - 29.5 * DAY).toISOString() }, NOW) === 1);

reset({ tasks: [keep, drop, open] });
store.runTaskRetention(NOW);
check("store.runTaskRetention removes expired tasks from the store", () => !T(drop.id) && !!T(keep.id) && !!T(open.id));
reset({ tasks: [keep, drop] });
const rolled = store.rollover(base(), NOW);
check("the daily upkeep (rollover, run on load and at day change) applies the same rule", () => !rolled.tasks.some((t) => t.id === drop.id) && rolled.tasks.some((t) => t.id === keep.id));
reset();
const fresh = mkTask({ dueDate: today });
store.upsert("tasks", fresh);
store.toggleTask(fresh.id);
store.runTaskRetention(Date.now() + 30 * DAY + 1000);
check("a task completed now is removed once 30 days pass", () => !T(fresh.id));
reset();
const reopened = mkTask({ dueDate: today });
store.upsert("tasks", reopened);
store.toggleTask(reopened.id);
store.toggleTask(reopened.id);
store.runTaskRetention(Date.now() + 40 * DAY);
check("a task reopened within the 30 days is back in Active and never removed", () => !!T(reopened.id) && !T(reopened.id).completed);

// ------------------------------------------------------------------
console.log("\n[5] Today's progress and Dashboard statistics");
const prog = life.todayTaskProgress(
  [
    mkTask({ id: "p-open-today", dueDate: today }),
    mkTask({ id: "p-open-overdue", dueDate: plus(-2) }),
    mkTask({ id: "p-done-today", dueDate: today, completed: true, completedAt: nowIso() }),
    mkTask({ id: "p-done-overdue-today", dueDate: plus(-4), completed: true, completedAt: nowIso() }),
    mkTask({ id: "p-done-early-due-today", dueDate: today, completed: true, completedAt: new Date(Date.now() - 2 * DAY).toISOString() }),
    mkTask({ id: "p-done-yesterday", dueDate: plus(-1), completed: true, completedAt: new Date(Date.now() - DAY - 3600_000).toISOString() }),
    mkTask({ id: "p-future", dueDate: plus(3) }),
    mkTask({ id: "p-nodate" }),
  ],
  today,
);
check("active list holds only open tasks due today or earlier", () => eq(prog.open.map((t) => t.id).sort(), ["p-open-overdue", "p-open-today"]));
check("done counts today's completions (incl. an overdue task finished today) and tasks due today", () => prog.done === 3);
check("total = open + done today (5)", () => prog.total === 5);

// ------------------------------------------------------------------
console.log("\n[6] Budgets saved per month");
const settings0 = { ...base().settings, monthlyBudget: 25000, monthlyBudgets: undefined };
const activity = {
  expenses: [{ id: "x1", title: "a", amount: 100, category: "food", date: "2026-08-14" }],
  bills: [{ id: "b1", history: [{ id: "h", paidOn: "2026-09-03", amount: 50, forDue: "2026-09-05" }] }],
  savings: [{ id: "s1", history: [{ id: "e", date: "2026-10-01", amount: 10 }] }],
};
const s1 = budgets.ensureMonthlyBudgets(settings0, activity, "2026-11-30");
check("before per-month budgets exist, every month uses the single budget", () => budgets.budgetForMonth(settings0, "2025-01") === 25000);
check("first run: Aug–Nov 2026 (months with activity through this month) all get ₱25,000", () =>
  eq(s1.monthlyBudgets, { "2026-08": 25000, "2026-09": 25000, "2026-10": 25000, "2026-11": 25000 }));
check("months before any activity show no budget", () => budgets.budgetForMonth(s1, "2026-07") === 0);
check("running it again changes nothing (same object)", () => budgets.ensureMonthlyBudgets(s1, activity, "2026-11-30") === s1);
const s2 = budgets.withMonthBudget(s1, "2026-11", 30000, "2026-11-30");
check("changing this month's budget: Nov = ₱30,000, Aug–Oct keep ₱25,000", () =>
  eq([s2.monthlyBudgets["2026-08"], s2.monthlyBudgets["2026-10"], s2.monthlyBudgets["2026-11"], s2.monthlyBudget], [25000, 25000, 30000, 30000]));
check("next month has no budget yet (a new month doesn't reuse the last one unless it repeats)", () => budgets.budgetForMonth(s2, "2026-12") === 0);
check("…with 'Repeat my budget every month' on, next month starts with ₱30,000", () => budgets.budgetForMonth({ ...s2, budgetRepeat: true }, "2026-12") === 30000);
const s3off = budgets.ensureMonthlyBudgets(s2, activity, "2027-02-02");
check("months the app wasn't opened in each get their own entry, with no budget (Dec, Jan, Feb = 0); Nov keeps ₱30,000", () =>
  eq([s3off.monthlyBudgets["2026-11"], s3off.monthlyBudgets["2026-12"], s3off.monthlyBudgets["2027-01"], s3off.monthlyBudgets["2027-02"], s3off.monthlyBudget], [30000, 0, 0, 0, 0]));
const s3 = budgets.ensureMonthlyBudgets({ ...s2, budgetRepeat: true }, activity, "2027-02-02");
check("…and with repeat on, they start with ₱30,000", () =>
  eq([s3.monthlyBudgets["2026-12"], s3.monthlyBudgets["2027-01"], s3.monthlyBudgets["2027-02"], s3.monthlyBudget], [30000, 30000, 30000, 30000]));
const s4 = budgets.withMonthBudget(s3, "2026-12", 18000, "2027-02-02");
check("editing a past month changes only that month", () =>
  eq([s4.monthlyBudgets["2026-11"], s4.monthlyBudgets["2026-12"], s4.monthlyBudgets["2027-01"], s4.monthlyBudget], [30000, 18000, 30000, 30000]));
check("invalid saved entries are ignored", () => eq(budgets.cleanMonthlyBudgets({ "2026-01": 5, bad: 1, "2026-02": -3, "2026-03": "9", "2026-04": NaN }), { "2026-01": 5 }));

console.log("\n[6c] A new month: its own budget, spending from zero, history kept");
{
  const dec = { ...settings0, monthlyBudget: 20000, monthlyBudgets: { "2026-11": 18000, "2026-12": 20000 } };
  const recs = {
    expenses: [{ id: "d1", title: "Noche Buena", amount: 4500, category: "food", date: "2026-12-24" }, { id: "n1", title: "Fare", amount: 300, category: "transport", date: "2026-11-03" }],
    bills: [{ id: "b", name: "Electricity", amount: 1200, category: "electricity", dueDate: "2027-01-05", frequency: "monthly", offsets: [], history: [{ id: "bh", paidOn: "2026-12-05", amount: 1200, forDue: "2026-12-05" }] }],
    savings: [{ id: "j", name: "Trip", target: 50000, color: "#9c7ff0", icon: "piggy", achieved: false, createdAt: "2026-10-01T00:00:00.000Z", history: [{ id: "j1", date: "2026-10-01", amount: 30000 }, { id: "j2", date: "2026-12-10", amount: 2000 }, { id: "j3", date: "2026-12-20", amount: -500 }] }],
  };
  const jan = budgets.ensureMonthlyBudgets(dec, recs, "2027-01-01");
  check("Dec 31 → Jan 1: January gets its own entry, with no budget; this month's mirror is 0", () => jan.monthlyBudgets["2027-01"] === 0 && jan.monthlyBudget === 0);
  check("…December and November keep their budgets", () => jan.monthlyBudgets["2026-12"] === 20000 && jan.monthlyBudgets["2026-11"] === 18000);
  check("…it happens once: running it again (refresh, another sign-in) changes nothing", () => budgets.ensureMonthlyBudgets(jan, recs, "2027-01-01") === jan && budgets.ensureMonthlyBudgets(jan, recs, "2027-01-20") === jan);
  check("…turning on repeat later doesn't rewrite January's entry", () => budgets.ensureMonthlyBudgets({ ...jan, budgetRepeat: true }, recs, "2027-01-02").monthlyBudgets["2027-01"] === 0);
  const janRepeat = budgets.ensureMonthlyBudgets({ ...dec, budgetRepeat: true }, recs, "2027-01-01");
  check("with repeat on, January starts with December's ₱20,000", () => janRepeat.monthlyBudgets["2027-01"] === 20000 && janRepeat.monthlyBudget === 20000);
  const planned = budgets.ensureMonthlyBudgets(budgets.withMonthBudget(dec, "2027-01", 15000, "2026-12-14"), recs, "2027-01-01");
  check("a budget planned for January in December is kept when January begins", () => planned.monthlyBudgets["2027-01"] === 15000 && planned.monthlyBudget === 15000);
  check("the year changes correctly: Dec 2026 → Jan 2027, Jan 2027 → Dec 2026", () => budgets.shiftMonthKey("2026-12", 1) === "2027-01" && budgets.shiftMonthKey("2027-01", -1) === "2026-12");
  const sJan = { ...base(), ...recs, settings: jan };
  const fJan = sel.financeSummary(sJan, "2027-01-01");
  check("January's spending starts at 0 (December's expenses and bills aren't carried over)", () => fJan.spent === 0 && fJan.budget === 0 && Object.keys(fJan.byCategory).length === 0);
  const fDec = sel.financeSummary(sJan, "2026-12-31");
  check("December's history is still there: ₱5,700 spent (₱4,500 food + ₱1,200 bills) of ₱20,000", () => fDec.spent === 5700 && fDec.budget === 20000 && fDec.byCategory.food === 4500 && fDec.byCategory.bills === 1200);
  check("savings jars don't reset: the jar still holds ₱31,500 in January", () => store.savedAmount(recs.savings[0]) === 31500);

  console.log("\n[6d] The monthly money summary");
  const r = sel.monthReport(sJan, "2026-12");
  check("December's summary: ₱5,700 spent, 1 expense, 1 bill, ₱20,000 budget", () => r && r.spent === 5700 && r.expenseCount === 1 && r.billCount === 1 && r.budget === 20000);
  check("…top categories, largest first, bills as one category", () => eq(r.top.map((c) => [c.label, c.amount]), [["Food", 4500], ["Bills", 1200]]));
  check("…savings: ₱2,000 put in and ₱500 taken out that month (not the jar's ₱31,500 balance)", () => r.savedIn === 2000 && r.takenOut === 500);
  const text = sel.monthReportText(r);
  check("…in plain words", () =>
    text === "You spent ₱5,700 in December. That's within your ₱20,000 budget, with ₱14,300 left over. Most went to Food (₱4,500) and Bills (₱1,200). You put ₱2,000 into your savings jars and took out ₱500.", text);
  check("spending exactly the budget is said plainly (not '₱0 left over')", () => sel.monthReportText({ ...r, budget: 5700 }).includes("That's exactly your ₱5,700 budget."));
  check("over budget is said plainly", () => sel.monthReportText({ ...r, budget: 5000 }).includes("That's ₱700 more than your ₱5,000 budget."));
  check("a month without a budget says so", () => sel.monthReportText({ ...r, budget: 0 }).includes("There was no budget set for December."));
  check("a month with nothing recorded has no summary", () => sel.monthReport(sJan, "2026-09") === null && sel.monthReport(sJan, "2027-01") === null);
  check("a month with only savings has a summary (nothing spent)", () => sel.monthReportText(sel.monthReport(sJan, "2026-10")).startsWith("You didn't record any spending in October. You put ₱30,000"));
  const notifs = (st, day) => sel.deriveNotifications(st, day).filter((n) => n.id.startsWith("month-report:"));
  check("on Jan 1 the summary of December arrives, once, linking to December's budget", () => {
    const n = notifs(sJan, "2027-01-01");
    return n.length === 1 && n[0].id === "month-report:2026-12" && n[0].link === "/money?item=budget&month=2026-12" && n[0].title === "Your December 2026 money summary" && n[0].body === text;
  });
  check("…it's the same notification all month (same id, so read / cleared stick and it's never repeated)", () => notifs(sJan, "2027-01-31")[0]?.id === "month-report:2026-12");
  check("…February brings January's instead; January had nothing, so none", () => notifs(sJan, "2027-02-01").length === 0);
  check("…cleared, it stays away", () => notifs({ ...sJan, notifCleared: { "month-report:2026-12": true } }, "2027-01-05").length === 0);
  check("…turned off in Settings, there's none", () => notifs({ ...sJan, settings: { ...jan, monthlyReport: false } }, "2027-01-01").length === 0);
  check("…a new account with nothing last month gets none", () => notifs({ ...base(), expenses: [], bills: [], savings: [], settings: jan }, "2027-01-01").length === 0);

  console.log("\n[6e] What's new: real, dated release notes");
  const ann = (await src("data/announcements.ts"));
  const notes = ann.defaultAnnouncements();
  check("release notes have fixed dates (the same whatever today is)", () => eq(notes.map((a) => a.publishedAt), ann.defaultAnnouncements().map((a) => a.publishedAt)) && notes.every((a) => /^2026-\d\d-\d\d$/.test(a.publishedAt)));
  check("newest first", () => eq(ann.sortAnnouncements(notes).map((a) => a.id), notes.map((a) => a.id)));
  check("each one explains what changed in full (details to open)", () => notes.every((a) => a.published && a.description.length > 40 && a.details?.length && a.details.every((d) => d.points.length > 0)));
  check("unique ids (so 'read' can't mix two up)", () => new Set(notes.map((a) => a.id)).size === notes.length);
  check("the old placeholder entries are gone (none says data is only stored in this browser)", () => !notes.some((a) => /stored locally/i.test(a.description) || a.id.startsWith("ann-")));
}

console.log("\n[6b] The month's budget is a limit for new and edited expenses");
{
  const lim = (expenses, bills = [], monthlyBudgets = { "2026-11": 100, "2026-12": 1000 }) => ({ settings: { ...settings0, monthlyBudget: 1000, monthlyBudgets }, expenses, bills });
  const xp = (id, amount, d = "2026-12-05") => ({ id, title: id, amount, category: "food", date: d });
  const C = budgets.checkExpenseBudget;
  check("an expense equal to the whole budget is allowed", () => C(lim([]), { id: "n", amount: 1000, date: "2026-12-14" }).ok);
  check("an expense equal to what's left is allowed (₱900 spent + ₱100 of ₱1,000)", () => C(lim([xp("a", 900)]), { id: "n", amount: 100, date: "2026-12-14" }).ok);
  check("one centavo over what's left is declined, with what's left and the budget", () =>
    eq(C(lim([xp("a", 900)]), { id: "n", amount: 100.01, date: "2026-12-14" }), { ok: false, month: "2026-12", budget: 1000, spent: 900, left: 100 }));
  check("bill payments that month count as spending too", () =>
    !C(lim([xp("a", 600)], [{ id: "b", history: [{ id: "h", paidOn: "2026-12-02", amount: 300, forDue: "2026-12-02" }] }]), { id: "n", amount: 101, date: "2026-12-14" }).ok);
  check("other months' spending doesn't count", () => C(lim([xp("a", 900, "2026-10-05")]), { id: "n", amount: 1000, date: "2026-12-14" }).ok);
  check("centavos add up exactly (₱0.10 + ₱0.20 fits a ₱0.30 budget)", () => C(lim([xp("a", 0.1)], [], { "2026-12": 0.3 }), { id: "n", amount: 0.2, date: "2026-12-14" }).ok);
  const overMonth = lim([xp("a", 500), xp("b", 1000)]);
  check("editing an expense down is allowed even in a month already over budget", () => C(overMonth, { ...xp("a", 400) }).ok);
  check("…and saving it unchanged is allowed", () => C(overMonth, { ...xp("a", 500) }).ok);
  check("editing it up in an over-budget month is declined (its old amount isn't counted twice)", () =>
    eq(C(overMonth, { ...xp("a", 600) }), { ok: false, month: "2026-12", budget: 1000, spent: 1000, left: 0 }));
  check("editing within the budget is allowed (₱300 → ₱700 with ₱300 more spent)", () => C(lim([xp("a", 300), xp("b", 300)]), { ...xp("a", 700) }).ok);
  check("moving an expense into a month without room is declined", () => !C(lim([xp("a", 500)]), { ...xp("a", 500, "2026-11-20") }).ok);
  check("a month with no budget set has no limit", () => C(lim([]), { id: "n", amount: 999999, date: "2026-09-01" }).ok);
  check("a month with no budget yet (not repeating) has no limit", () => C(lim([]), { id: "n", amount: 1001, date: "2027-01-03" }).ok);
  check("with the budget repeating, next month's limit is the one it starts with", () => {
    const st = lim([]);
    return !C({ ...st, settings: { ...st.settings, budgetRepeat: true } }, { id: "n", amount: 1001, date: "2027-01-03" }).ok;
  });
}

reset({ expenses: [
  { id: "xa", title: "Groceries", amount: 9000, category: "food", date: today },
  { id: "xb", title: "Old", amount: 1000, category: "food", date: date.addMonths(today, -1) },
] });
store.setState((s) => ({ ...s, settings: { ...s.settings, monthlyBudget: 25000, monthlyBudgets: undefined } }));
store.runRollover();
const cur = today.slice(0, 7);
const prevMonth = budgets.shiftMonthKey(cur, -1);
check("store: first upkeep records this month and last month at ₱25,000", () =>
  base().settings.monthlyBudgets[cur] === 25000 && base().settings.monthlyBudgets[prevMonth] === 25000);
store.updateSettings({ monthlyBudget: 10000 });
check("store: Settings/onboarding budget change sets this month only", () =>
  base().settings.monthlyBudgets[cur] === 10000 && base().settings.monthlyBudgets[prevMonth] === 25000 && base().settings.monthlyBudget === 10000);
store.setMonthBudget(prevMonth, 12000);
check("store: Money › Spending edits a past month without touching this month", () =>
  base().settings.monthlyBudgets[prevMonth] === 12000 && base().settings.monthlyBudget === 10000);
const lastDayPrev = date.addDays(date.startOfMonth(today), -1);
check("financeSummary uses the viewed month's budget (this month ₱10,000, last month ₱12,000)", () =>
  sel.financeSummary(base(), today).budget === 10000 && sel.financeSummary(base(), lastDayPrev).budget === 12000);
check("budget alert uses this month's budget (₱9,000 of ₱10,000 = 90% → approaching)", () =>
  sel.deriveNotifications(base(), today).some((n) => n.id === `budget-limit:${cur}:80`));
store.setMonthBudget(cur, 8000);
check("…and switches to 'exceeded' when this month's budget drops below spending", () =>
  sel.deriveNotifications(base(), today).some((n) => n.id === `budget-limit:${cur}:100`));

// ------------------------------------------------------------------
console.log("\n[7] Wishlist purchases and their expense");
reset();
const wish = (over = {}) => ({ id: `w-${++seq}`, name: "Wireless earbuds", price: 4999, category: "electronics", priority: "high", purchased: false, createdAt: nowIso(), ...over });
// Room in this month's budget for the two purchases below (the budget is a limit; see [6b])
store.setMonthBudget(today.slice(0, 7), 50_000);
const w = wish();
store.upsert("wishlist", w);
store.markWishPurchased(w.id);
check("marking purchased always records the purchase date (today)", () => base().wishlist[0].purchased && base().wishlist[0].purchasedOn === today);
const x = store.createExpenseForWish(w.id);
check("Yes → expense created with the item's name, price, today's date, matching category", () =>
  x && eq({ t: x.title, a: x.amount, d: x.date, c: x.category }, { t: "Wireless earbuds", a: 4999, d: today, c: "shopping" }) && base().expenses.length === 1);
check("…and linked to the item", () => base().wishlist[0].expenseId === x.id);
check("category mapping: hobbies → fun, home → home, school → school, other → other", () =>
  eq(["hobbies", "home", "school", "other", "gifts", "beauty"].map((c) => store.WISH_TO_EXPENSE_CAT[c]), ["fun", "home", "school", "other", "shopping", "shopping"]));
check("the purchase counts toward this month's spending", () => sel.financeSummary(base(), today).spentExpenses === 4999);
store.unmarkWishPurchased(w.id, { removeExpense: false });
check("un-marking and choosing 'Keep expense' keeps the expense and unlinks it", () =>
  !base().wishlist[0].purchased && !base().wishlist[0].purchasedOn && !base().wishlist[0].expenseId && base().expenses.length === 1);
store.markWishPurchased(w.id);
const x2 = store.createExpenseForWish(w.id);
store.unmarkWishPurchased(w.id, { removeExpense: true });
check("un-marking and confirming 'Remove expense' removes only that expense", () =>
  !base().expenses.some((e) => e.id === x2.id) && base().expenses.some((e) => e.id === x.id) && !base().wishlist[0].expenseId);
const free = wish({ name: "Gift from Tita", price: 0, category: "gifts" });
store.upsert("wishlist", free);
store.markWishPurchased(free.id);
check("a ₱0 item creates no ₱0 expense (the app asks for the amount instead)", () => store.createExpenseForWish(free.id) === null && base().expenses.length === 1);
{
  const pricey = wish({ name: "Laptop", price: 1_000_000 });
  store.upsert("wishlist", pricey);
  store.markWishPurchased(pricey.id);
  const before = base().expenses.length;
  check("a purchase that would go over this month's budget logs no expense (the form opens instead)", () =>
    store.createExpenseForWish(pricey.id) === null && base().expenses.length === before && !base().wishlist.find((x) => x.id === pricey.id).expenseId);
}
store.linkExpenseToWish(free.id, "x-typed");
check("an expense entered by hand is linked to the item", () => base().wishlist.find((i) => i.id === free.id).expenseId === "x-typed");
check("expense draft uses the purchase date", () => store.wishExpenseDraft({ ...w, purchasedOn: "2026-11-02" }).date === "2026-11-02");

// ------------------------------------------------------------------ update notice: which errors mean "page code is gone"
console.log("\n[Update notice] recognising a page whose code couldn't be downloaded");
const upd = await src("lib/appUpdate.ts");
const chunkErrors = [
  ["Chrome", new TypeError("Failed to fetch dynamically imported module: https://app.example/assets/Tasks-abc.js")],
  ["Firefox", new TypeError("error loading dynamically imported module: https://app.example/assets/Tasks-abc.js")],
  ["Safari", new TypeError("Importing a module script failed.")],
  ["Vite CSS preload", new Error("Unable to preload CSS for /assets/Tasks-abc.css")],
  ["MIME check", new TypeError('Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of "text/html".')],
  ["webpack-style name", Object.assign(new Error("Loading chunk 12 failed."), { name: "ChunkLoadError" })],
];
for (const [label, err] of chunkErrors) check(`${label}: treated as a page that couldn't be downloaded`, () => upd.isChunkLoadError(err));
for (const [label, err] of [
  ["a bug in a page", new TypeError("Cannot read properties of undefined (reading 'map')")],
  ["a Firestore error", Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" })],
  ["nothing", null],
  ["a number", 42],
]) check(`${label}: not mistaken for one (shows "Something went wrong" instead)`, () => !upd.isChunkLoadError(err));
check("without a build ID (development) no update checks run", () => upd.currentBuild() === null);
{
  let fetched = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetched = true; throw new Error("no network in this test"); };
  const res = await upd.checkForUpdate({ force: true });
  globalThis.fetch = realFetch;
  check("a forced check in development asks nothing and reports 'unknown'", () => res.status === "unknown" && !fetched);
}

// ------------------------------------------------------------------
console.log("\n[Installing MyLifeHub] which steps each device gets, and asking at most once");
{
  // The browser events need a window that can dispatch them (the stub above can't).
  const { addEventListener: _a, removeEventListener: _r, ...timers } = globalThis.window;
  const win = Object.assign(new EventTarget(), timers, { matchMedia: () => ({ matches: false, addEventListener() {} }) });
  globalThis.window = win;
  const inst = await src("lib/install.ts");
  const UA = {
    iPhoneSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1",
    iPhoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158.0.0.0 Mobile/15E148 Safari/604.1",
    iPadDesktopMode: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15",
    androidChrome: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36",
    androidTablet: "Mozilla/5.0 (Linux; Android 16; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
    androidEdge: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 EdgA/158.0.0.0",
    androidFirefox: "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15",
    macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
    winChrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
    winEdge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0",
    winFirefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0",
  };
  const cases = [
    ["iPhone Safari", UA.iPhoneSafari, 5, "ios"],
    ["iPhone Chrome", UA.iPhoneChrome, 5, "ios"],
    ["iPad (presents itself as a Mac, but has touch)", UA.iPadDesktopMode, 5, "ios"],
    ["Android phone, Chrome", UA.androidChrome, 5, "android"],
    ["Android tablet, Chrome", UA.androidTablet, 10, "android"],
    ["Android, Edge", UA.androidEdge, 5, "android"],
    ["Android, Firefox", UA.androidFirefox, 5, "android"],
    ["Mac, Safari", UA.macSafari, 0, "mac-safari"],
    ["Mac, Chrome", UA.macChrome, 0, "desktop"],
    ["Windows, Chrome", UA.winChrome, 0, "desktop"],
    ["Windows, Edge", UA.winEdge, 0, "desktop"],
    ["Windows, Firefox (can't install apps)", UA.winFirefox, 0, "unsupported"],
  ];
  for (const [label, ua, touch, want] of cases) check(`${label}: ${want} steps`, () => eq(inst.detectInstallPlatform(ua, touch), want));
  check("iPhone instructions are never Android ones (and the other way round)", () =>
    inst.detectInstallPlatform(UA.iPhoneChrome, 5) !== "android" && inst.detectInstallPlatform(UA.androidChrome, 5) !== "ios");

  const st = (over) => ({ platform: "desktop", standalone: false, installedHere: false, canPrompt: false, ...over });
  check("the browser offers a prompt: suggested once", () => inst.shouldSuggestInstall(st({ canPrompt: true }), false) === true);
  check("iPhone/iPad (no prompt there): suggested once, with the steps", () => inst.shouldSuggestInstall(st({ platform: "ios" }), false) === true);
  check("already suggested in this browser: never again", () => inst.shouldSuggestInstall(st({ canPrompt: true }), true) === false);
  check("inside the installed app: never suggested or offered", () =>
    !inst.shouldSuggestInstall(st({ canPrompt: true, standalone: true }), false) && !inst.installOffered(st({ canPrompt: true, standalone: true, platform: "ios" })));
  check("installed from this browser: never suggested or offered", () =>
    !inst.shouldSuggestInstall(st({ platform: "ios", installedHere: true }), false) && !inst.installOffered(st({ platform: "android", installedHere: true })));
  check("no prompt on a computer (or Firefox): no suggestion and no menu item (Settings explains)", () =>
    !inst.shouldSuggestInstall(st({}), false) && !inst.installOffered(st({})) && !inst.installOffered(st({ platform: "unsupported" })));
  check("Android without a prompt (e.g. Firefox): offered in the menu with steps, not suggested", () =>
    inst.installOffered(st({ platform: "android" })) && !inst.shouldSuggestInstall(st({ platform: "android" }), false));

  // The real browser events, through the module's listeners.
  inst.startInstallTracking();
  let prompted = 0;
  const offer = (outcome) => {
    const e = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(e, { prompt: async () => void prompted++, userChoice: Promise.resolve({ outcome }) });
    window.dispatchEvent(e);
    return e;
  };
  const e1 = offer("dismissed");
  check("the browser's own install mini-bar is replaced by MyLifeHub's button (event kept)", () => e1.defaultPrevented && inst.getInstallState().canPrompt);
  const r1 = await inst.promptInstall();
  check("Install opens the native prompt; declining it leaves MyLifeHub not installed", () => r1 === "dismissed" && prompted === 1 && !inst.getInstallState().installedHere && !inst.getInstallState().canPrompt);
  const r0 = await inst.promptInstall();
  check("a used prompt isn't reused (the steps show instead)", () => r0 === "unavailable" && prompted === 1);
  offer("accepted");
  const r2 = await inst.promptInstall();
  check("accepting installs: the option disappears and is remembered", () => r2 === "accepted" && inst.getInstallState().installedHere && localStorage.getItem("mylifehub:app-installed") === "1");
  offer("dismissed");
  check("uninstalled later (the browser offers it again): the option comes back", () => !inst.getInstallState().installedHere && localStorage.getItem("mylifehub:app-installed") === null);
  window.dispatchEvent(new Event("appinstalled"));
  check("installed from the browser's own menu: the option disappears too", () => inst.getInstallState().installedHere && !inst.getInstallState().canPrompt);
  check("the one-time suggestion is remembered once shown", () => (inst.markInstallSuggested(), inst.installSuggested()));
}

// ------------------------------------------------------------------
console.log("\n[R] Weekdays and custom repeats; 12-hour times");
{
  // 2026-12-04 is a Friday, 12-05 Saturday, 12-07 Monday.
  check("weekdays: Friday → Monday", () => eq(next("2026-12-04", "weekdays", "2026-12-04"), "2026-12-07"));
  check("weekdays: Monday → Tuesday", () => eq(next("2026-12-07", "weekdays", "2026-12-07"), "2026-12-08"));
  check("weekdays: overdue since Mon 11-23, done Wed 12-02 → Thu 12-03 (missed days skipped)", () => eq(next("2026-11-23", "weekdays", "2026-12-02"), "2026-12-03"));
  check("weekdays: done on Saturday → Monday", () => eq(next("2026-12-04", "weekdays", "2026-12-05"), "2026-12-07"));
  const every3 = { every: 3, unit: "day" };
  check("custom every 3 days: 12-01 → 12-04", () => eq(next("2026-12-01", "custom", "2026-12-01", undefined, every3), "2026-12-04"));
  check("custom every 3 days, overdue since 11-20, done 12-01 → 12-02 (keeps the 3-day rhythm)", () => eq(next("2026-11-20", "custom", "2026-12-01", undefined, every3), "2026-12-02"));
  const monWedBiweekly = { every: 2, unit: "week", days: [1, 3] };
  check("custom every 2 weeks on Mon/Wed: Mon 12-07 → Wed 12-09", () => eq(next("2026-12-07", "custom", "2026-12-07", undefined, monWedBiweekly), "2026-12-09"));
  check("…Wed 12-09 → Mon 12-21 (the week in between skipped)", () => eq(next("2026-12-09", "custom", "2026-12-09", undefined, monWedBiweekly), "2026-12-21"));
  check("custom weekly on Tue/Thu/Sat: Sat 12-05 → Tue 12-08", () => eq(next("2026-12-05", "custom", "2026-12-05", undefined, { every: 1, unit: "week", days: [2, 4, 6] }), "2026-12-08"));
  check("custom weekly with no days picked: same weekday next week", () => eq(next("2026-12-07", "custom", "2026-12-07", undefined, { every: 1, unit: "week" }), "2026-12-14"));
  check("custom with an end date: the last occurrence has no next one", () => eq(next("2026-12-08", "custom", "2026-12-08", undefined, { every: 1, unit: "day", until: "2026-12-08" }), undefined));
  check("custom with an end date: the occurrence on the end date itself still comes", () => eq(next("2026-12-07", "custom", "2026-12-07", undefined, { every: 1, unit: "day", until: "2026-12-08" }), "2026-12-08"));
  check("first date: weekdays starting on a Saturday begin Monday", () => eq(life.firstOccurrenceFrom("2026-12-05", "weekdays"), "2026-12-07"));
  check("first date: custom Wednesdays starting on a Saturday begin Wednesday", () => eq(life.firstOccurrenceFrom("2026-12-05", "custom", { every: 2, unit: "week", days: [3] }), "2026-12-09"));
  check("first date: other repeats keep the chosen date", () => eq([life.firstOccurrenceFrom("2026-12-05", "daily"), life.firstOccurrenceFrom("2026-12-05", "custom", every3)], ["2026-12-05", "2026-12-05"]));
  check("rule cleanup: every clamped to 1–99, days sorted without repeats or bad values", () =>
    eq(life.normalizeRepeatRule({ every: 250, unit: "week", days: [3, 1, 3, 9, -1] }), { every: 99, unit: "week", days: [1, 3] }) &&
    eq(life.normalizeRepeatRule({ every: 0, unit: "day", days: [1] }), { every: 1, unit: "day" }));
  check("repeat in words", () =>
    eq(
      [
        life.describeRepeat({ recurring: "weekdays" }),
        life.describeRepeat({ recurring: "custom", repeatRule: monWedBiweekly }),
        life.describeRepeat({ recurring: "custom", repeatRule: { every: 1, unit: "week", days: [1, 2, 3, 4, 5] } }),
        life.describeRepeat({ recurring: "custom", repeatRule: { ...every3, until: "2027-01-31" } }),
      ],
      ["Weekdays", "Every 2 weeks on Mon, Wed", "Every week on weekdays", "Every 3 days until 2027-01-31"],
    ));

  reset();
  const custom = mkTask({ title: "Gym", dueDate: today, recurring: "custom", repeatRule: { every: 2, unit: "day" } });
  store.upsert("tasks", custom);
  let rc = store.toggleTask(custom.id);
  check("completing a custom repeat adds one copy on its next date, with the same rule", () =>
    !!rc.spawned && rc.spawned.dueDate === plus(2) && eq(rc.spawned.repeatRule, custom.repeatRule) && base().tasks.length === 2);
  rc = store.toggleTask(custom.id);
  check("reopening removes the untouched copy", () => !rc.completed && base().tasks.length === 1);
  store.toggleTask(custom.id);
  rc = store.toggleTask(custom.id);
  store.toggleTask(custom.id);
  check("completing, reopening and completing again leaves exactly one copy", () => base().tasks.filter((t) => t.title === "Gym").length === 2);

  reset();
  const ending = mkTask({ title: "Course", dueDate: today, recurring: "custom", repeatRule: { every: 1, unit: "day", until: today } });
  store.upsert("tasks", ending);
  rc = store.toggleTask(ending.id);
  check("completing the last occurrence of a custom repeat ends the series (no copy)", () => rc.completed && !rc.spawned && !rc.next && base().tasks.length === 1);

  check("times show in 12-hour form with AM/PM", () =>
    eq([date.formatTime("13:05"), date.formatTime("00:30"), date.formatTime("12:00"), date.formatTime("09:15")].map((x) => x.replace(/\s+/g, " ").toUpperCase()), ["1:05 PM", "12:30 AM", "12:00 PM", "9:15 AM"]));
}

// ------------------------------------------------------------------
console.log("\n[M] Reminders become tasks (one-time conversion, safe to repeat)");
{
  const mig = await src("data/reminderMigration.ts");
  const settings = base().settings.alarms;
  const mkRem = (over = {}) => ({ id: `r-${++seq}`, title: `Reminder ${seq}`, date: plus(5), category: "birthday", offsets: [], customDates: [], repeat: "none", done: false, ...over });
  const NOW = Date.now();

  const timed = mkRem({ title: "Mum's birthday", notes: "Buy flowers", time: "18:30", offsets: [7, 1], category: "birthday" });
  const t1 = mig.reminderToTask(timed, settings, nowIso());
  check("title, notes, date and time carried over", () => eq([t1.title, t1.description, t1.dueDate, t1.dueTime], ["Mum's birthday", "Buy flowers", timed.date, "18:30"]));
  check("id comes from the reminder's id", () => eq(t1.id, `rem-${timed.id}`));
  check("category mapped (Birthday → Personal), priority medium, not repeating, open", () => eq([t1.category, t1.priority, t1.recurring, t1.completed], ["personal", "medium", "none", false]));
  check("alarm: the same lead times it rang with before (7 d, 1 d, and 1 h for a timed reminder)", () => eq(t1.reminder.minutesBefore, [10080, 1440, 60]) && t1.reminder.enabled === true);
  check("alarm settings saved on the task (task defaults never replace them)", () => eq(alarms.resolveTaskReminder(t1, settings), alarms.resolveReminderConfig(timed, settings)));

  const custom = { enabled: true, minutesBefore: [30], preset: "persistent", soundEnabled: true, sound: "bells", volume: 0.8, snoozeMinutes: 15, repeatAlarm: true };
  const withCfg = mkRem({ time: "09:00", reminder: custom });
  check("a reminder's own alarm settings are kept exactly (sound, volume, snooze, repeat)", () => eq(mig.reminderToTask(withCfg, settings, nowIso()).reminder, custom));
  const off = mkRem({ reminder: { ...custom, enabled: false } });
  check("alarms switched off stay off", () => mig.reminderToTask(off, settings, nowIso()).reminder.enabled === false);

  const untimed = mkRem({ date: plus(10), customDates: [plus(3), plus(8), plus(12)], offsets: [0] });
  const t2 = mig.reminderToTask(untimed, settings, nowIso());
  check("extra heads-up dates become days-before alerts (7 d and 2 d); one after the date is dropped", () => eq(t2.reminder.minutesBefore, [10080, 2880]) && !t2.dueTime);

  const doneOnce = mkRem({ done: true });
  check("a done reminder becomes a completed task", () => mig.reminderToTask(doneOnce, settings, nowIso()).completed === true);
  const doneMonthly = mkRem({ date: "2030-01-31", repeat: "monthly", done: true });
  const t3 = mig.reminderToTask(doneMonthly, settings, nowIso());
  check("a done monthly reminder becomes its next occurrence, still to do (the series continues)", () => eq([t3.recurring, t3.completed, t3.dueDate, t3.anchorDay], ["monthly", false, "2030-02-28", 31]));
  const yearly = mkRem({ date: plus(40), repeat: "yearly" });
  check("yearly repeat kept", () => eq(mig.reminderToTask(yearly, settings, nowIso()).recurring, "yearly"));
  check("every converted task passes the task shape the app expects (no reminder-only fields)", () =>
    [t1, t2, t3].every((t) => Object.keys(t).every((k) => ["id", "title", "description", "priority", "dueDate", "dueTime", "category", "recurring", "completed", "createdAt", "anchorDay", "reminder"].includes(k))));

  // Whole-state conversion
  const old = mkRem({ title: "Old one" });
  const key = `reminder:${untimed.id}:${untimed.date}:allday`;
  const st0 = { ...base(), tasks: [mkTask({ title: "Existing task" })], reminders: [timed, untimed, doneOnce, old],
    alarmStates: { [key]: { key, status: "upcoming", snoozeCount: 0, firedTriggers: { [`custom:${plus(3)}`]: true, "adv:0": true } } } };
  const st1 = mig.absorbReminders(st0, NOW);
  check("all reminders converted, reminders list empty, existing task untouched", () => st1.reminders.length === 0 && st1.tasks.length === 5 && st1.tasks[0].title === "Existing task");
  const st2 = mig.absorbReminders({ ...st1, reminders: [timed] }, NOW);
  check("running again with a leftover reminder makes no duplicate", () => st2.tasks.length === 5 && st2.reminders.length === 0);
  const edited = { ...st1, tasks: st1.tasks.map((t) => (t.id === `rem-${timed.id}` ? { ...t, title: "Edited after conversion" } : t)), reminders: [timed] };
  check("…and keeps edits made to the converted task", () => mig.absorbReminders(edited, NOW).tasks.find((t) => t.id === `rem-${timed.id}`).title === "Edited after conversion");
  check("nothing to convert returns the same state", () => mig.absorbReminders(st1, NOW) === st1);
  const newKey = `task:rem-${untimed.id}:${untimed.date}:allday`;
  check("alarm progress moved to the task, so heads-ups already shown don't ring again", () =>
    !st1.alarmStates[key] && st1.alarmStates[newKey]?.key === newKey && eq(st1.alarmStates[newKey].firedTriggers, { "adv:10080": true, "adv:0": true }));

  // The alarm engine fires the same alerts for the reminder and for the task it became
  const at = new Date(`${plus(3)}T09:30:00`).getTime(); // 7 days before the untimed reminder (10 days out)
  const evR = alarms.evaluateAlarms({ ...st0, alarmStates: {} }, at);
  const evT = alarms.evaluateAlarms({ ...st1, alarmStates: {} }, at);
  const pick = (ev, id) => ev.advanceAlerts.filter((a) => a.refId === id).map((a) => Math.round(a.triggerAtMs / 60000));
  check("same heads-up alerts before and after conversion (untimed, extra date)", () => pick(evR, untimed.id).length > 0 && eq(pick(evT, `rem-${untimed.id}`), pick(evR, untimed.id)), JSON.stringify(pick(evR, untimed.id)));
  const at2 = new Date(`${plus(4)}T18:35:00`).getTime(); // just after "1 day before" a timed reminder at 18:30 on day 5
  const timedPick = (ev, id) => ev.activeAlarms.filter((a) => a.refId === id).map((a) => [a.triggerKey, a.leadMinutes]);
  check("same alarm for a timed reminder (1 day before)", () => eq(timedPick(alarms.evaluateAlarms({ ...st1, alarmStates: {} }, at2), `rem-${timed.id}`), timedPick(alarms.evaluateAlarms({ ...st0, alarmStates: {} }, at2), timed.id)) && timedPick(alarms.evaluateAlarms({ ...st0, alarmStates: {} }, at2), timed.id).length === 1);

  // Through the store: the conversion runs in the daily upkeep (on opening, and when the day changes)
  reset({ reminders: [mkRem({ title: "Overdue monthly", date: plus(-40), repeat: "monthly" }), mkRem({ title: "Plain", done: true })] });
  store.runRollover();
  const after = base();
  const monthly = after.tasks.find((t) => t.title === "Overdue monthly");
  check("store: reminders converted on upkeep", () => after.reminders.length === 0 && after.tasks.length === 2);
  check("store: a repeating reminder whose date passed first moves to its next date (as before), then converts", () => monthly.dueDate >= today && monthly.recurring === "monthly", monthly.dueDate);
  check("store: the converted done reminder starts its 30 days in Completed History", () => !!after.tasks.find((t) => t.title === "Plain").retainFrom);
  const rc2 = store.toggleTask(monthly.id);
  check("store: completing the converted monthly task brings the next month (normal task repeat)", () => rc2.completed && !!rc2.spawned && base().tasks.some((t) => t.title === "Overdue monthly" && !t.completed && t.dueDate > monthly.dueDate));
}

// ------------------------------------------------------------------
console.log("\n[N] The app always opens on Home; old Calendar and Reminders links go to Tasks");
{
  const landing = await src("lib/landing.ts");
  // A minimal page: an address, history.replaceState and sessionStorage
  const session = new Map();
  globalThis.sessionStorage = { getItem: (k) => (session.has(k) ? session.get(k) : null), setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k) };
  const savedWindow = globalThis.window;
  const open = (pathname) => {
    let path = pathname;
    globalThis.window = { ...savedWindow, location: { get pathname() { return path; } }, history: { replaceState: (_s, _t, url) => { path = url; } } };
    landing.openOnHome();
    return path;
  };
  try {
    for (const p of ["/tasks", "/money", "/plans", "/journal", "/settings", "/calendar", "/reminders", "/plans/goals/g1", "/tasks/", "/no-such-page"]) {
      check(`opening ${p} starts on Home`, () => eq(open(p), "/"));
    }
    for (const p of ["/", "/login", "/signup", "/onboarding", "/inbox", "/notifications"]) {
      check(`opening ${p} stays there`, () => eq(open(p), p));
    }
    landing.keepPageOnNextLoad();
    check("the app's own update reload comes back on the same page", () => eq(open("/money"), "/money"));
    check("…only once: the next open starts on Home again", () => eq(open("/money"), "/"));
  } finally {
    globalThis.window = savedWindow;
    delete globalThis.sessionStorage;
  }
  check("old links: /calendar → Tasks (upcoming)", () => eq(store.migrateLink("/calendar"), "/tasks?tab=upcoming"));
  check("old links: /calendar?tab=reminders → Tasks (upcoming)", () => eq(store.migrateLink("/calendar?tab=reminders"), "/tasks?tab=upcoming"));
  check("old links: /reminders → Tasks (upcoming)", () => eq(store.migrateLink("/reminders"), "/tasks?tab=upcoming"));
  check("old links: others unchanged (/money?tab=bills)", () => eq(store.migrateLink("/money?tab=bills"), "/money?tab=bills"));
}

// ------------------------------------------------------------------
console.log("\n[O] Saved event links from before the Events tab open the event (read-time, nothing rewritten)");
{
  const OLD = "/tasks?tab=upcoming";
  check("an old event alarm link opens that event", () => eq(sel.currentLink("event", OLD, "e1"), "/tasks?type=events&event=e1"));
  check("…without a known id, the Events tab", () => eq(sel.currentLink("event", OLD), "/tasks?type=events"));
  check("…an even older /calendar event link too", () => eq(sel.currentLink("event", "/calendar", "e1"), "/tasks?type=events&event=e1"));
  check("an old reminder link opens upcoming tasks (reminders are tasks now)", () => eq(sel.currentLink("reminder", OLD, "r1"), "/tasks?type=tasks&tab=upcoming"));
  check("current event links are left as they are", () => eq(sel.currentLink("event", "/tasks?type=events&event=e2", "e1"), "/tasks?type=events&event=e2"));
  check("other links are left as they are", () => eq(sel.currentLink("bill", "/money?tab=bills", "b1"), "/money?tab=bills") && eq(sel.currentLink("task", "/tasks", "t1"), "/tasks"));

  const s0 = base();
  const entry = (id, kind, refId, link) => ({ id, occKey: `${kind}:${refId}:x`, kind, refId, title: `${kind} ${refId}`, scheduledAt: nowIso(), status: "missed", message: "Missed", at: nowIso(), link });
  const s1 = {
    ...s0,
    notifCleared: {},
    alarmHistory: [entry("old-ev", "event", "e-old", OLD), entry("new-ev", "event", "e-new", "/tasks?type=events&event=e-new"), entry("old-rem", "reminder", "r-old", OLD)],
    storedNotifs: [{ id: "event:e-st:2026-01-01", kind: "event", title: "Stored event", body: "", at: nowIso(), link: OLD }],
  };
  const before = JSON.stringify({ h: s1.alarmHistory, n: s1.storedNotifs });
  const notifs = sel.deriveNotifications(s1, today);
  const linkOf = (id) => notifs.find((n) => n.id === id)?.link;
  check("bell: an old alarm-history event entry opens its event", () => eq(linkOf("ah:old-ev"), "/tasks?type=events&event=e-old"));
  check("bell: a newer alarm-history event entry is unchanged", () => eq(linkOf("ah:new-ev"), "/tasks?type=events&event=e-new"));
  check("bell: an old alarm-history reminder entry opens upcoming tasks", () => eq(linkOf("ah:old-rem"), "/tasks?type=tasks&tab=upcoming"));
  check("bell: an old stored event notification opens its event (id from the notification)", () => eq(linkOf("event:e-st:2026-01-01"), "/tasks?type=events&event=e-st"));
  check("nothing is added: one notification per saved entry", () => eq(notifs.filter((n) => ["ah:old-ev", "ah:new-ev", "ah:old-rem", "event:e-st:2026-01-01"].includes(n.id)).length, 4));
  check("the saved alarm history and notifications are not rewritten", () => eq(JSON.stringify({ h: s1.alarmHistory, n: s1.storedNotifs }), before));
}

// ------------------------------------------------------------------
console.log("\n[P] Signed money (Home's \"saved this month\", Money's jars and history)");
{
  const fmt = await src("lib/format.ts");
  fmt.setCurrency("PHP");
  const plain = (v) => fmt.money(v, { decimals: false });
  check("money in: +₱1,700", () => eq(fmt.signedMoney(1700, { decimals: false }), "+" + plain(1700)));
  check("money out: a minus sign, never \"+-\"", () => eq(fmt.signedMoney(-200, { decimals: false }), "\u2212" + plain(200)) && !fmt.signedMoney(-200).includes("+") && !fmt.signedMoney(-200).includes("-"));
  check("nothing: no sign", () => eq(fmt.signedMoney(0, { decimals: false }), plain(0)));
  check("cents shown when there are cents", () => eq(fmt.signedMoney(-12.5), "\u2212" + fmt.money(12.5)));
  // The month total Home shows: withdrawals larger than deposits give a negative month
  const s = store.getState();
  const T = date.todayISO();
  const st = { ...s, savings: [{ id: "sm1", name: "Jar", target: 1000, color: "#000", icon: "gift", achieved: false, createdAt: "", history: [{ id: "a", date: T, amount: 100 }, { id: "b", date: T, amount: -300 }] }] };
  const f = sel.financeSummary(st, T);
  check("a month with more taken out than saved: −₱200 saved this month", () => eq(f.savedThisMonth, -200) && eq(fmt.signedMoney(f.savedThisMonth, { decimals: false }), "\u2212" + plain(200)));
}

// ------------------------------------------------------------------
console.log("\n[Q] Repeating bills keep their day of the month (found again from payment history)");
{
  const bs = await src("data/billSchedule.ts");
  // Noon local time on a date, for rollover's "now"
  const at = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d, 12).getTime(); };
  let n = 0;
  const pays = (...dates) => dates.map((d) => ({ id: `bp-${++n}`, paidOn: d, amount: 100, forDue: d }));
  // A bill whose cycle due on `dueDate` has been paid (its payment is recorded too), after earlier payments `earlier`
  const paid = (frequency, dueDate, earlier = []) => ({ id: `b-${++n}`, name: "Bill", amount: 100, dueDate, category: "utilities", frequency, offsets: [], paidAt: dueDate, history: pays(...earlier, dueDate) });
  // What the app does to the bill when opened on `today`
  const roll = (bill, today) => store.rollover({ ...base(), bills: [bill] }, at(today)).bills[0];
  const rolled = (bill, today) => roll(bill, today).dueDate;
  const dayAfter = (iso) => date.addDays(iso, 1);

  // 29th, 30th and 31st after February
  check("monthly on the 31st: Jan 31 → Feb 28 → back to Mar 31", () => eq(rolled(paid("monthly", "2026-01-31"), "2026-02-01"), "2026-02-28") && eq(rolled(paid("monthly", "2026-02-28", ["2026-01-31"]), "2026-03-01"), "2026-03-31"));
  check("monthly on the 30th: Feb 28 → Mar 30", () => eq(rolled(paid("monthly", "2026-02-28", ["2026-01-30"]), "2026-03-01"), "2026-03-30"));
  check("monthly on the 29th: Feb 28 → Mar 29", () => eq(rolled(paid("monthly", "2026-02-28", ["2026-01-29"]), "2026-03-01"), "2026-03-29"));
  check("monthly on the 31st, leap year: Feb 29 → Mar 31", () => eq(rolled(paid("monthly", "2028-01-31"), "2028-02-01"), "2028-02-29") && eq(rolled(paid("monthly", "2028-02-29", ["2028-01-31"]), "2028-03-01"), "2028-03-31"));
  check("monthly on the 29th, leap year: Feb 29, then Mar 29", () => eq(rolled(paid("monthly", "2028-01-29"), "2028-02-01"), "2028-02-29") && eq(rolled(paid("monthly", "2028-02-29", ["2028-01-29"]), "2028-03-01"), "2028-03-29"));
  check("monthly on the 31st: 30-day months end on the 30th, then back to the 31st", () => eq(rolled(paid("monthly", "2026-03-31", ["2026-01-31", "2026-02-28"]), "2026-04-01"), "2026-04-30") && eq(rolled(paid("monthly", "2026-04-30", ["2026-01-31", "2026-02-28", "2026-03-31"]), "2026-05-01"), "2026-05-31"));
  check("a bill already shortened by the old rollover (Jan 31, Feb 28, Mar 28, Apr 28) → May 31", () => eq(rolled(paid("monthly", "2026-04-28", ["2026-01-31", "2026-02-28", "2026-03-28"]), "2026-04-29"), "2026-05-31"));
  check("shortened for most of a year (31st → 28th every month) → back to the 31st", () => {
    const earlier = ["2026-01-31", "2026-02-28", "2026-03-28", "2026-04-28", "2026-05-28", "2026-06-28", "2026-07-28", "2026-08-28", "2026-09-28", "2026-10-28"];
    return eq(rolled(paid("monthly", "2026-11-28", earlier), "2026-11-29"), "2026-12-31");
  });
  check("shortened by a 30-day month (31st kept on the 30th after April) → back to the 31st", () => eq(rolled(paid("monthly", "2026-05-30", ["2026-03-31", "2026-04-30"]), "2026-05-31"), "2026-06-30") && eq(rolled(paid("monthly", "2026-06-30", ["2026-03-31", "2026-04-30", "2026-05-30"]), "2026-07-01"), "2026-07-31"));
  check("quarterly on the 31st: Nov 30 → Feb 28 → May 31", () => eq(rolled(paid("quarterly", "2026-11-30", ["2026-08-31"]), "2026-12-01"), "2027-02-28") && eq(rolled(paid("quarterly", "2027-02-28", ["2026-08-31", "2026-11-30"]), "2027-03-01"), "2027-05-31"));

  // February 29 yearly bills
  check("yearly on Feb 29: Feb 28 in the years between", () => eq(rolled(paid("yearly", "2028-02-29"), "2028-03-01"), "2029-02-28") && eq(rolled(paid("yearly", "2029-02-28", ["2028-02-29"]), "2029-03-01"), "2030-02-28"));
  check("yearly on Feb 29: back on Feb 29 in the next leap year", () => eq(rolled(paid("yearly", "2031-02-28", ["2028-02-29", "2029-02-28", "2030-02-28"]), "2031-03-01"), "2032-02-29"));
  check("yearly on Feb 29, app first opened years later: the leap year's Feb 29 / a plain year's Feb 28", () => eq(rolled(paid("yearly", "2028-02-29"), "2032-01-10"), "2032-02-29") && eq(rolled(paid("yearly", "2028-02-29"), "2030-01-01"), "2030-02-28"));
  check("yearly on Feb 29 already shortened by the old rollover (Feb 28 in 2032) → Feb 29, 2036", () => {
    const b = paid("yearly", "2035-02-28", ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-28", "2033-02-28", "2034-02-28"]);
    return eq(bs.billDay(b), 29) && eq(rolled(b, "2035-03-01"), "2036-02-29");
  });
  check("yearly on Feb 28 stays on Feb 28 in leap years", () => eq(rolled(paid("yearly", "2027-02-28"), "2027-03-01"), "2028-02-28") && eq(rolled(paid("yearly", "2028-02-28", ["2027-02-28"]), "2028-03-01"), "2029-02-28"));

  // Missed cycles and opening the app late
  check("paid Jan 31, app next opened Apr 5 → Apr 30 (the old way gave Apr 28)", () => eq(rolled(paid("monthly", "2026-01-31"), "2026-04-05"), "2026-04-30"));
  check("paid Feb 28 (a 31st bill), app next opened Jun 15 → Jun 30; Jul 2 → Jul 31", () => eq(rolled(paid("monthly", "2026-02-28", ["2026-01-31"]), "2026-06-15"), "2026-06-30") && eq(rolled(paid("monthly", "2026-02-28", ["2026-01-31"]), "2026-07-02"), "2026-07-31"));
  check("opened on the new due date itself: that date (not a cycle later)", () => eq(rolled(paid("monthly", "2026-01-31"), "2026-02-28"), "2026-02-28"));
  check("missed quarterly cycles: Nov 30 (a 31st bill) opened 9 months later → Nov 30, 2027", () => eq(rolled(paid("quarterly", "2026-11-30", ["2026-08-31"]), "2027-09-01"), "2027-11-30"));
  check("a paid bill moves on only once its due date has passed", () => { const b = paid("monthly", "2026-02-28", ["2026-01-31"]); return eq(roll(b, "2026-02-28"), b) && eq(roll(b, "2026-02-10"), b); });
  check("an unpaid overdue bill is never moved on", () => { const b = { ...paid("monthly", "2026-02-28", ["2026-01-31"]), paidAt: undefined }; return eq(roll(b, "2026-04-05"), b); });
  check("moving on clears the paid mark and keeps every other field", () => { const b = paid("monthly", "2026-02-28", ["2026-01-31"]); const r = roll(b, "2026-03-01"); return eq({ ...r, dueDate: b.dueDate, paidAt: b.paidAt }, b) && eq(r.paidAt, undefined); });

  // Payment records are only read
  check("payment records are never rewritten (same array, same entries)", () => {
    const b = paid("monthly", "2026-04-28", ["2026-01-31", "2026-02-28", "2026-03-28"]);
    const copy = JSON.parse(JSON.stringify(b.history));
    const r = roll(b, "2026-04-29");
    return r.history === b.history && eq(r.history, copy);
  });

  // Undoing a payment
  const undoBill = { ...paid("monthly", "2026-02-28", ["2026-01-31"]), paidAt: undefined };
  undoBill.history = undoBill.history.slice(0, 1);
  check("paying, then undoing the payment: back to unpaid, history as before, not moved on", () => {
    reset({ bills: [undoBill] });
    store.payBill(undoBill.id, undefined, "2026-02-27");
    if (base().bills[0].history.length !== 2 || base().bills[0].paidAt !== "2026-02-27") return false;
    store.reopenBill(undoBill.id);
    const undone = base().bills[0];
    return eq(undone.paidAt, undefined) && eq(undone.history, undoBill.history) && eq(store.rollover(base(), at("2026-03-05")).bills[0].dueDate, "2026-02-28");
  });
  check("paid again after undoing: moves on to the bill's day (Mar 31)", () => {
    store.payBill(undoBill.id, undefined, "2026-02-28");
    return eq(store.rollover(base(), at("2026-03-01")).bills[0].dueDate, "2026-03-31");
  });
  check("duplicate payment records for one cycle: still Mar 31", () => {
    const b = paid("monthly", "2026-02-28", ["2026-01-31", "2026-01-31"]);
    b.history.push({ ...b.history.at(-1), id: "dup" });
    return eq(rolled(b, "2026-03-01"), "2026-03-31");
  });

  // Due dates changed on purpose
  check("changed on purpose from the 31st to Feb 15: stays on the 15th", () => eq(rolled(paid("monthly", "2026-02-15", ["2026-01-31"]), "2026-02-16"), "2026-03-15"));
  check("changed on purpose from the 15th to Feb 28: stays on the 28th", () => eq(rolled(paid("monthly", "2026-02-28", ["2026-01-15"]), "2026-03-01"), "2026-03-28"));
  check("changed on purpose from Mar 31 to Apr 28: stays on the 28th", () => eq(rolled(paid("monthly", "2026-04-28", ["2026-03-31"]), "2026-04-29"), "2026-05-28"));
  check("changed on purpose after a shortened run (31st, 28th) to Mar 20: stays on the 20th", () => eq(rolled(paid("monthly", "2026-03-20", ["2026-01-31", "2026-02-28"]), "2026-03-21"), "2026-04-20"));
  check("changed on purpose to a later day (10th → Feb 25): stays on the 25th", () => eq(rolled(paid("monthly", "2026-02-25", ["2026-01-10"]), "2026-02-26"), "2026-03-25"));
  check("changed on purpose from the 28th to Mar 31: stays on the 31st", () => eq(rolled(paid("monthly", "2026-03-31", ["2026-02-28"]), "2026-04-01"), "2026-04-30") && eq(rolled(paid("monthly", "2026-04-30", ["2026-02-28", "2026-03-31"]), "2026-05-01"), "2026-05-31"));
  check("changed back and forth: the latest change wins (31st → 10th → 31st → 12th)", () => eq(rolled(paid("monthly", "2026-04-12", ["2026-01-31", "2026-02-10", "2026-03-31"]), "2026-04-13"), "2026-05-12"));
  check("the current due date is never changed before it is paid and has passed", () => { const b = { ...paid("monthly", "2026-03-28", ["2026-01-31", "2026-02-28"]), paidAt: undefined }; return eq(roll(b, "2026-03-10"), b); });

  // Too little to go on: the current day is kept
  check("no earlier payments: the current day is kept (Feb 28 → Mar 28)", () => { const b = paid("monthly", "2026-02-28"); return eq(bs.billDay(b), 28) && eq(rolled(b, "2026-03-01"), "2026-03-28"); });
  check("no payment records at all (history empty or missing): current day kept", () => {
    const b = { ...paid("monthly", "2026-04-30"), history: [] };
    const { history, ...noHistory } = b;
    return eq(rolled(b, "2026-05-01"), "2026-05-30") && eq(bs.billDay(noHistory), 30) && eq(bs.nextBillDue(noHistory), "2026-05-30") && eq(bs.rolledBillDue(noHistory, "2026-05-01"), "2026-05-30");
  });
  check("unreadable recorded dates are ignored (missing, invalid, null entries): current day kept", () => {
    const b = paid("monthly", "2026-02-28");
    b.history = [null, { id: "x1", paidOn: "2026-01-31", amount: 1 }, { id: "x2", paidOn: "", amount: 1, forDue: "2026-02-30" }, { id: "x3", paidOn: "", amount: 1, forDue: "31/01/2026" }, { id: "x4", paidOn: "", amount: 1, forDue: 20260131 }, ...b.history];
    return eq(bs.billDay(b), 28) && eq(rolled(b, "2026-03-01"), "2026-03-28");
  });
  check("records for dates after the current due date are ignored", () => {
    const b = paid("monthly", "2026-02-28");
    b.history = [...b.history, ...pays("2026-05-31", "2026-07-31")];
    return eq(bs.billDay(b), 28) && eq(rolled(b, "2026-03-01"), "2026-03-28");
  });
  check("records out of order are read oldest first", () => eq(rolled(paid("monthly", "2026-04-28", ["2026-03-28", "2026-01-31", "2026-02-28"]), "2026-04-29"), "2026-05-31"));
  check("a stray record off the bill's cycle first, then the 31st: still Mar 31", () => eq(rolled(paid("monthly", "2026-02-28", ["2025-12-05", "2026-01-31"]), "2026-03-01"), "2026-03-31"));
  check("history from when the bill was weekly (same month): current day kept", () => eq(rolled(paid("monthly", "2026-01-28", ["2026-01-07", "2026-01-14", "2026-01-21"]), "2026-01-29"), "2026-02-28"));
  check("history from when the bill was monthly, now quarterly (one month apart): current day kept", () => eq(rolled(paid("quarterly", "2026-02-28", ["2026-01-31"]), "2026-03-01"), "2026-05-28"));
  check("a recorded date centuries earlier is not followed (current day kept), and nothing hangs", () => { const t0 = Date.now(); const b = paid("monthly", "2026-02-28", ["1700-01-31"]); return eq(bs.billDay(b), 28) && eq(rolled(b, "2026-03-01"), "2026-03-28") && Date.now() - t0 < 2000; });
  check("a bill with an unreadable due date is left as it is", () => { const b = { ...paid("monthly", "2026-02-28", ["2026-01-31"]), dueDate: "soon" }; return eq(roll(b, "2026-03-01"), b) && eq(bs.billDay(b), undefined); });

  // Weekly and one-off bills
  check("weekly bills move 7 days at a time, as before", () => eq(rolled(paid("weekly", "2026-02-26"), "2026-03-10"), "2026-03-12") && eq(bs.nextBillDue(paid("weekly", "2026-02-26")), "2026-03-05") && eq(bs.billDay(paid("weekly", "2026-02-26")), undefined));
  check("one-off bills are never moved on", () => { const b = paid("once", "2026-01-31"); return eq(roll(b, "2026-06-01"), b) && eq(bs.nextBillDue(b), "2026-01-31"); });

  // Bills on the 1st–28th are unaffected
  check("bills due on the 1st–28th move exactly as before (every day; monthly, quarterly, yearly; up to 3 years late)", () => {
    const old = (b, today) => { let d = b.dueDate; while (d < today) d = store.nextDate(d, b.frequency); return d; };
    const back = { monthly: -1, quarterly: -3, yearly: -12 };
    let checked = 0;
    for (const freq of ["monthly", "quarterly", "yearly"]) {
      for (let day = 1; day <= 28; day++) {
        for (const month of ["2025-01", "2026-02", "2027-11", "2028-02"]) {
          const due = `${month}-${String(day).padStart(2, "0")}`;
          const b = paid(freq, due, [date.addMonths(due, back[freq])]);
          for (const late of [1, 40, 400, 1100]) {
            const today = date.addDays(due, late);
            if (rolled(b, today) !== old(b, today)) throw new Error(`${freq} ${due} opened ${today}: ${rolled(b, today)} vs ${old(b, today)}`);
            checked++;
          }
        }
      }
    }
    return `${checked} cases`;
  });

  // The "Next" date shown on Money matches where the bill will move
  check("the \"Next\" date shown matches where the bill moves once its due date passes", () => {
    const bills = [
      paid("monthly", "2026-02-28", ["2026-01-31"]),
      paid("monthly", "2026-04-28", ["2026-01-31", "2026-02-28", "2026-03-28"]),
      paid("monthly", "2026-02-15", ["2026-01-31"]),
      paid("quarterly", "2026-11-30", ["2026-08-31"]),
      paid("yearly", "2031-02-28", ["2028-02-29", "2029-02-28", "2030-02-28"]),
      paid("yearly", "2027-02-28"),
      paid("weekly", "2026-02-26"),
    ];
    for (const b of bills) if (bs.nextBillDue(b) !== rolled(b, dayAfter(b.dueDate))) throw new Error(`${b.frequency} ${b.dueDate}: Next ${bs.nextBillDue(b)} vs ${rolled(b, dayAfter(b.dueDate))}`);
    return eq(bs.nextBillDue(bills[0]), "2026-03-31") && eq(bs.nextBillDue(bills[4]), "2032-02-29");
  });
  reset();
}

// ------------------------------------------------------------------
console.log("\n[R] Savings jars: Achieved / Reopen stay as the user set them");
{
  let n = 0;
  const entry = (amount) => ({ id: `se-t${++n}`, date: today, amount });
  const jar = (target, amounts = [], achieved = false) => ({ id: `sg-t${++n}`, name: "Trip", target, color: "#000", icon: "gift", achieved, createdAt: nowIso(), history: amounts.map(entry) });
  const J = (id) => base().savings.find((g) => g.id === id);
  const start = (g) => { reset({ savings: [g] }); return g.id; };
  const setAchieved = (id, v) => store.patch("savings", id, { achieved: v });

  // A deposit that reaches the target
  check("a deposit that reaches the target from below marks the jar achieved", () => { const id = start(jar(1000, [600])); store.addContribution(id, 400); return eq(J(id).achieved, true); });
  check("a deposit that passes the target marks it too", () => { const id = start(jar(1000, [600])); store.addContribution(id, 900); return eq(J(id).achieved, true); });
  check("a deposit that stays below the target doesn't", () => { const id = start(jar(1000, [600])); store.addContribution(id, 300); return eq(J(id).achieved, false); });
  // Reopened after reaching the target
  let reopened;
  check("reopened after reaching the target: a further deposit keeps it open", () => { reopened = start(jar(1000, [600])); store.addContribution(reopened, 400); setAchieved(reopened, false); store.addContribution(reopened, 100); return eq(J(reopened).achieved, false); });
  check("reopened, then taken below the target and back up past it: still open", () => {
    store.addContribution(reopened, -400);
    store.addContribution(reopened, 500);
    return eq(J(reopened).achieved, false) && eq(store.savedAmount(J(reopened)), 1200);
  });
  check("reopened, deleting entries and adding again: still open", () => {
    store.removeContribution(reopened, J(reopened).history.at(-1).id);
    store.addContribution(reopened, 300);
    return eq(J(reopened).achieved, false);
  });
  check("reopened: stays open until marked achieved again, then stays achieved", () => { setAchieved(reopened, true); store.addContribution(reopened, -900); return eq(J(reopened).achieved, true); });
  // Marked achieved by hand
  check("marked achieved by hand below the target: stays achieved through deposits and withdrawals", () => {
    const id = start(jar(1000, [300]));
    setAchieved(id, true);
    store.addContribution(id, 100);
    store.addContribution(id, -350);
    return eq(J(id).achieved, true);
  });
  // Withdrawals
  check("an achieved jar stays achieved when money is taken out below the target", () => { const id = start(jar(1000, [600])); store.addContribution(id, 400); store.addContribution(id, -500); return eq(J(id).achieved, true); });
  check("a withdrawal never marks an open jar achieved", () => { const id = start(jar(1000, [1200])); store.addContribution(id, -100); return eq(J(id).achieved, false); });
  // Deleting entries
  check("deleting an entry keeps the flag (achieved stays achieved)", () => { const id = start(jar(1000, [600])); store.addContribution(id, 400); store.removeContribution(id, J(id).history.at(-1).id); return eq(J(id).achieved, true) && eq(store.savedAmount(J(id)), 600); });
  check("deleting an entry keeps the flag (open stays open)", () => { const id = start(jar(1000, [600, 200])); store.removeContribution(id, J(id).history[1].id); return eq(J(id).achieved, false); });
  check("deleting a withdrawal so the balance is back above the target: still open", () => { const id = start(jar(1000, [1000, -500])); store.removeContribution(id, J(id).history[1].id); return eq(J(id).achieved, false) && eq(store.savedAmount(J(id)), 1000); });
  check("money added to an achieved jar is recorded and the flag is unchanged", () => { const id = start(jar(1000, [1000], true)); store.addContribution(id, 50); return eq(J(id).history.length, 2) && eq(J(id).achieved, true); });

  // Editing the jar
  const edit = (before, changes) => store.achievedAfterEdit(before, { ...before, ...changes });
  check("an ordinary edit (name, colour) keeps the flag either way", () => eq(edit(jar(1000, [1200], false), { name: "New" }), false) && eq(edit(jar(1000, [200], true), { color: "#fff" }), true));
  check("raising the target above the balance reopens an achieved jar", () => eq(edit(jar(1000, [1000], true), { target: 1500 }), false));
  check("raising the target to the balance or below it keeps it achieved", () => eq(edit(jar(1000, [1500], true), { target: 1500 }), true) && eq(edit(jar(1000, [1500], true), { target: 1200 }), true));
  check("lowering the target keeps the flag (open stays open, achieved stays achieved)", () => eq(edit(jar(1000, [800], false), { target: 500 }), false) && eq(edit(jar(1000, [800], true), { target: 500 }), true));
  check("a new jar that starts at or above its target is achieved; below it is not", () => eq(store.achievedAfterEdit(undefined, jar(500, [500])), true) && eq(store.achievedAfterEdit(undefined, jar(500, [100])), false) && eq(store.achievedAfterEdit(undefined, jar(500)), false));
  check("after raising the target, reaching the new target marks it achieved again", () => {
    const g = jar(1000, [1000], true);
    const raised = { ...g, target: 1500, achieved: edit(g, { target: 1500 }) };
    const id = start(raised);
    store.addContribution(id, 500);
    return eq(raised.achieved, false) && eq(J(id).achieved, true);
  });

  // The helper the deposit form uses for its message
  check("achievedAfterEntry: true only for a deposit that reaches the target for the first time", () =>
    eq(store.achievedAfterEntry(jar(1000, [900]), 100), true) &&
    eq(store.achievedAfterEntry(jar(1000, [1100, -200]), 100), false) &&
    eq(store.achievedAfterEntry(jar(1000, [900]), -100), false) &&
    eq(store.achievedAfterEntry(jar(1000, [900]), 0), false) &&
    eq(store.achievedAfterEntry(jar(1000, [100], true), -50), true));
  check("saved jars keep the same fields: nothing new is stored", () => { const g = jar(1000, [600]); const id = start(g); store.addContribution(id, 400); return eq(Object.keys(J(id)).sort(), Object.keys(g).sort()); });
  reset();
}

// ------------------------------------------------------------------
console.log("\n[S] Filled buttons: readable text on every theme, light and dark, in every state");
{
  const theme = await src("theme/applyTheme.ts");
  const { PRESETS } = await src("theme/presets.ts");
  const color = await src("lib/color.ts");
  const STOPS = { "rest gradient start": "--btn-grad-a", "rest gradient end": "--btn-grad-b", "hover gradient start": "--btn-hover-a", "hover gradient end": "--btn-hover-b", face: "--c-button-face", "solid hover (New button)": "--c-button-face-hover" };
  const worst = (v) => Math.min(...Object.values(STOPS).map((k) => color.contrast(v["--c-button-ink"], v[k])));
  const oldInk = (v) => color.readableOn(v["--c-button"], color.mix(v["--c-text"], "#000000", 0.2), "#ffffff");
  const darkText = (t) => color.mix(t.palette.text, "#000000", 0.2);
  // How far the face moved from the theme's button colour, as a share of the way to black or white
  const moved = (v) => {
    const a = color.hexToRgb(v["--c-button"]), f = color.hexToRgb(v["--c-button-face"]);
    const toward = color.luminance(v["--c-button-face"]) <= color.luminance(v["--c-button"]) ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
    return Math.max(...["r", "g", "b"].map((c) => (a[c] === toward[c] ? 0 : Math.abs(f[c] - a[c]) / Math.abs(toward[c] - a[c]))));
  };
  const rows = [];
  for (const t of PRESETS) for (const mode of ["light", "dark"]) rows.push({ t, mode, v: theme.themeVars(t, mode) });
  check(`all 6 themes × light and dark: button text reaches 4.5:1 on every gradient stop, at rest and on hover`, () => {
    const bad = rows.filter((r) => worst(r.v) < 4.5).map((r) => `${r.t.id}/${r.mode} ${worst(r.v).toFixed(2)}`);
    if (rows.length !== 12) throw new Error(`${rows.length} theme/mode pairs`);
    if (bad.length) throw new Error(bad.join(", "));
    return rows.map((r) => `${r.t.id}/${r.mode} ${worst(r.v).toFixed(2)}`).join(", ");
  });
  check("each state's stops read at least as well as the face (the gradient moves away from the text colour)", () => {
    const bad = [];
    for (const r of rows) for (const [name, k] of Object.entries(STOPS)) if (color.contrast(r.v["--c-button-ink"], r.v[k]) < color.contrast(r.v["--c-button-ink"], r.v["--c-button-face"]) - 0.001) bad.push(`${r.t.id}/${r.mode} ${name}`);
    return bad.length ? (() => { throw new Error(bad.join(", ")); })() : true;
  });
  check("Cozy Latte light: hover reads at 4.5:1 or more (it measured 2.94 before)", () => {
    const v = rows.find((r) => r.t.id === "cozy-latte" && r.mode === "light").v;
    const h = Math.min(color.contrast(v["--c-button-ink"], v["--btn-hover-a"]), color.contrast(v["--c-button-ink"], v["--btn-hover-b"]));
    return h >= 4.5 ? `${h.toFixed(2)}` : (() => { throw new Error(h.toFixed(2)); })();
  });
  check("light mode: every theme keeps the text colour it had, and its button moves 20% or less", () => {
    const light = rows.filter((r) => r.mode === "light");
    const bad = light.filter((r) => r.v["--c-button-ink"] !== oldInk(r.v) || moved(r.v) > 0.2 + 1e-9);
    if (bad.length) throw new Error(bad.map((r) => `${r.t.id} ink ${r.v["--c-button-ink"]} (was ${oldInk(r.v)}) moved ${(moved(r.v) * 100).toFixed(1)}%`).join(", "));
    return light.map((r) => `${r.t.id} ${(moved(r.v) * 100).toFixed(1)}%`).join(", ");
  });
  check("dark mode: Dreamy Blossom, Lavender Haze and Cozy Latte keep white text (button deepened 20% or less)", () => {
    const keep = rows.filter((r) => r.mode === "dark" && ["dreamy-blossom", "lavender-haze", "cozy-latte"].includes(r.t.id));
    const bad = keep.filter((r) => r.v["--c-button-ink"] !== "#ffffff" || moved(r.v) > 0.2 + 1e-9);
    return bad.length ? (() => { throw new Error(bad.map((r) => `${r.t.id} ${r.v["--c-button-ink"]} ${(moved(r.v) * 100).toFixed(1)}%`).join(", ")); })() : keep.map((r) => `${r.t.id} ${(moved(r.v) * 100).toFixed(1)}%`).join(", ");
  });
  check("dark mode: Mint Garden, Cloudy Sky and Peach Sorbet use the theme's own dark text (as in light mode), button colour unchanged", () => {
    const sw = rows.filter((r) => r.mode === "dark" && ["mint-garden", "cloudy-sky", "peach-sorbet"].includes(r.t.id));
    const bad = sw.filter((r) => r.v["--c-button-ink"] !== darkText(r.t) || r.v["--c-button-face"] !== r.v["--c-button"] || r.v["--c-button-ink"] !== rows.find((x) => x.t.id === r.t.id && x.mode === "light").v["--c-button-ink"]);
    return bad.length ? (() => { throw new Error(bad.map((r) => `${r.t.id} ${r.v["--c-button-ink"]} face ${r.v["--c-button-face"]}`).join(", ")); })() : true;
  });
  check("dark text is not forced on every dark-mode button: white stays wherever a 20% or smaller change makes it readable", () => {
    const dark = rows.filter((r) => r.mode === "dark");
    const white = dark.filter((r) => r.v["--c-button-ink"] === "#ffffff").length;
    // white would have needed more than 20% on each theme that switched
    const switched = dark.filter((r) => r.v["--c-button-ink"] !== "#ffffff");
    const needs = switched.map((r) => { let t = 0; while (t <= 1 && color.contrast("#ffffff", color.mix(r.v["--c-button"], "#000000", t)) < theme.BUTTON_CONTRAST) t += 0.005; return [r.t.id, t]; });
    if (white !== 3 || needs.some(([, t]) => t <= 0.2)) throw new Error(`${white} white; ${JSON.stringify(needs)}`);
    return needs.map(([id, t]) => `${id}: white needed ${(t * 100).toFixed(1)}%`).join(", ");
  });
  check("the button colour itself (badges, focus ring, glow) is unchanged", () => rows.every((r) => r.v["--c-button"] === (r.mode === "dark" ? theme.deriveDark(r.t.palette).button : r.t.palette.button)));

  // Custom themes: random pastel palettes and deliberately awkward ones
  const custom = (palette, i) => ({ ...PRESETS[0], id: `custom-${i}`, name: `Custom ${i}`, palette });
  const awkward = ["#ffffff", "#000000", "#ffff00", "#00ff00", "#808080", "#767676", "#ff0000", "#0000ff", "#f0e0a0", "#1a1a2e", "#c0c0c0", "#5a5a5a"].flatMap((button, i) => [
    custom({ ...PRESETS[0].palette, button }, `b${i}`),
    custom({ ...PRESETS[0].palette, button, text: "#d0d0d0" }, `bt${i}`), // light text in a light palette
    custom({ ...PRESETS[0].palette, button, text: "#000000", bg1: "#000000" }, `bk${i}`),
  ]);
  const randoms = Array.from({ length: 300 }, (_, i) => custom(color.randomPastelPalette(), `r${i}`));
  check(`custom themes (${randoms.length} random palettes, ${awkward.length} awkward ones), light and dark: 4.5:1 on every stop`, () => {
    const bad = [];
    for (const t of [...randoms, ...awkward]) for (const mode of ["light", "dark"]) { const v = theme.themeVars(t, mode); const w = worst(v); if (!(w >= 4.5)) bad.push(`${t.palette.button}/${t.palette.text}/${mode} ${w.toFixed(2)}`); }
    return bad.length ? (() => { throw new Error(bad.slice(0, 6).join(", ")); })() : true;
  });
  check("custom themes: every colour handed to the page is a valid hex colour", () => {
    const keys = ["--c-button-ink", ...Object.values(STOPS)];
    return [...randoms.slice(0, 50), ...awkward].every((t) => ["light", "dark"].every((mode) => { const v = theme.themeVars(t, mode); return keys.every((k) => /^#[0-9a-f]{6}$/i.test(v[k])); }));
  });
}

// ------------------------------------------------------------------
console.log("\n[T] Known limitations, kept on purpose (nothing new is stored, so these can't be told apart)");
{
  const bs = await src("data/billSchedule.ts");
  let n = 0;
  const pays = (...dates) => dates.map((d) => ({ id: `bt-${++n}`, paidOn: d, amount: 100, forDue: d }));
  const bill = (dueDate, history) => ({ id: `b-t${++n}`, name: "Bill", amount: 100, dueDate, category: "utilities", frequency: "monthly", offsets: [], history });
  // Bills: a date changed by hand to where the old, shortening rollover would also have put it reads as drift
  check("bill due on the 31st, paid Jan 31 and Feb 28, changed by hand to Mar 28: read as drift, next due Apr 30", () =>
    eq(bs.nextBillDue(bill("2027-03-28", pays("2027-01-31", "2027-02-28"))), "2027-04-30"));
  check("…and changed to the 28th again each month after that, it still reads as drift (next May 31)", () =>
    eq(bs.nextBillDue(bill("2027-04-28", pays("2027-01-31", "2027-02-28", "2027-03-28"))), "2027-05-31"));
  check("bill due on the 31st, changed to the 30th right after paying Apr 30: read as drift, back on the 31st in July", () =>
    eq(bs.nextBillDue(bill("2027-05-30", pays("2027-03-31", "2027-04-30"))), "2027-06-30") &&
    eq(bs.nextBillDue(bill("2027-06-30", pays("2027-03-31", "2027-04-30", "2027-05-30"))), "2027-07-31"));
  check("the same change made after a cycle paid on the 31st is kept (May 28 → Jun 28)", () =>
    eq(bs.nextBillDue(bill("2027-05-28", pays("2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"))), "2027-06-28"));

  // Savings jars: a manual Achieved/Reopen leaves no trace besides the flag
  let m = 0;
  const entry = (amount) => ({ id: `se-k${++m}`, date: today, amount });
  const jar = (target, amounts, achieved = false) => ({ id: `sg-k${++m}`, name: "Trip", target, color: "#000", icon: "gift", achieved, createdAt: nowIso(), history: amounts.map(entry) });
  const J = (id) => base().savings.find((g) => g.id === id);
  const start = (g) => { reset({ savings: [g] }); return g.id; };
  const setAchieved = (id, v) => store.patch("savings", id, { achieved: v });
  check("jar marked achieved by hand below its target, then reopened: the first deposit that reaches the target marks it achieved", () => {
    const id = start(jar(1000, [500]));
    setAchieved(id, true); setAchieved(id, false);
    store.addContribution(id, 500);
    return eq(J(id).achieved, true);
  });
  check("jar reopened after reaching its target, then the entries that reached it deleted: a later deposit reaching it marks it achieved", () => {
    const id = start(jar(1000, [600, 400], true));
    setAchieved(id, false);
    store.removeContribution(id, J(id).history[1].id);
    store.addContribution(id, 400);
    return eq(J(id).achieved, true);
  });
  check("jar that once held more than a raised target: reaching the new target from below doesn't mark it", () => {
    const id = start(jar(1000, [1500, -700], true));
    const raised = { ...J(id), target: 1200 };
    const achieved = store.achievedAfterEdit(J(id), raised);
    store.patch("savings", id, { target: 1200, achieved });
    store.addContribution(id, 400);
    return eq(achieved, false) && eq(J(id).achieved, false);
  });
  reset();
}

// ------------------------------------------------------------------
console.log("\n[U] Field limits: the same as the cloud's security rules; what's too long is named, never saved");
{
  const limits = await src("data/limits.ts");
  const must = (cond, what) => { if (!cond) throw new Error(what); return true; };
  const { readFileSync } = await import("node:fs");
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  const one = (re) => {
    const m = rules.match(re);
    if (!m) throw new Error(`not found in firestore.rules: ${re}`);
    return Number(m[1]);
  };
  const every = (re) => [...rules.matchAll(re)].map((m) => Number(m[1]));
  check("titles and names: same limit as the rules' isShortText", () => eq(limits.MAX_SHORT_TEXT, one(/function isShortText\(v\) \{ return isText\(v, (\d+)\)/)));
  check("details and notes: same limit as isLongText", () => eq(limits.MAX_LONG_TEXT, one(/function isLongText\(v\) \{ return isText\(v, (\d+)\)/)));
  check("amounts: same limit as isMoney", () => eq(limits.MAX_MONEY, one(/function isMoney\(v\) \{ return v is number && v >= 0 && v <= (\d+);/)));
  check("links: same limit as isUrl", () => eq(limits.MAX_URL, one(/function isUrl\(v\) \{ return v is string && v\.size\(\) <= (\d+)/)));
  check("note text, tags, milestones, custom dates, quick capture: same as the rules", () =>
    eq(
      [limits.MAX_NOTE_BODY, limits.MAX_NOTE_TAGS, limits.MAX_MILESTONES, limits.MAX_CUSTOM_DATES, limits.MAX_CAPTURES],
      [one(/isText\(d\.body, (\d+)\)/), one(/isList\(d\.tags, (\d+)\)/), one(/isList\(d\.milestones, (\d+)\)/), one(/isList\(d\.customDates, (\d+)\)/), one(/isList\(d\.captures, (\d+)\)/)],
    ));
  check("contributions/payments and reminder times: same as both rules that use them", () =>
    eq([every(/isList\(d\.history, (\d+)\)/g), every(/isList\(d\.offsets, (\d+)\)/g)], [[limits.MAX_HISTORY, limits.MAX_HISTORY], [limits.MAX_REMINDER_OFFSETS, limits.MAX_REMINDER_OFFSETS]]));
  check("onboarding income and budget: same as the profile rule", () =>
    eq(every(/o\.monthly(?:Income|Budget) == null \|\| isNum\(o\.monthly(?:Income|Budget), 0, (\d+)\)/g), [limits.MAX_ONBOARDING_MONEY, limits.MAX_ONBOARDING_MONEY]));
  check("a record's size limit stays below Firestore's 1 MiB per document", () => limits.MAX_RECORD_BYTES < 1_048_576);

  // Every field a person types into that the rules limit is checked by the app, with the same limit
  const RULE_FUNCTION = { tasks: "isTask", events: "isEvent", reminders: "isReminder", savings: "isSavingsGoal", bills: "isBill", expenses: "isExpense", wishlist: "isWishItem", goals: "isGoal", notes: "isNote" };
  const APP_SET = new Set(["spawnedId", "savingsGoalId", "expenseId", "color", "icon"]); // ids and choices the app sets, never typed
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  const ruleLimits = (col, fn) => {
    const startAt = rules.indexOf(`function ${fn}(d, userId, docId) {`);
    if (startAt < 0) throw new Error(`no ${fn} in firestore.rules`);
    const body = rules.slice(startAt, rules.indexOf("\n    function ", startAt + 1));
    const found = {};
    const add = (field, limit) => { if (!APP_SET.has(field)) found[field] = limit; };
    for (const m of body.matchAll(/(?:isTitle|isShortText)\(d\.(\w+)\)|isOptShort\(d, '(\w+)'\)/g)) add(m[1] ?? m[2], `text ${limits.MAX_SHORT_TEXT}`);
    for (const m of body.matchAll(/isLongText\(d\.(\w+)\)|isOptLong\(d, '(\w+)'\)/g)) add(m[1] ?? m[2], `text ${limits.MAX_LONG_TEXT}`);
    for (const m of body.matchAll(/isText\(d\.(\w+), (\d+)\)/g)) add(m[1], `text ${m[2]}`);
    for (const m of body.matchAll(/is(?:Positive)?Money\(d\.(\w+)\)/g)) add(m[1], "money");
    for (const m of body.matchAll(/isList\(d\.(\w+), (\d+)\)/g)) add(m[1], `list ${m[2]}`);
    for (const m of body.matchAll(/isOptUrl\(d, '(\w+)'\)/g)) add(m[1], "link");
    // Pictures are checked where the collection's writes are allowed (isOptImageCreate)
    const block = rules.slice(rules.indexOf(`match /${col}/{docId}`));
    if (block.slice(0, block.indexOf("match /", 1)).includes("isOptImageCreate(request.resource.data, 'image')")) found.image = "link";
    return sorted(found);
  };
  const appLimits = (col) => sorted(Object.fromEntries(limits.RECORD_CHECKS[col].map((c) => [c.field, c.kind === "text" || c.kind === "list" ? `${c.kind} ${c.max}` : c.kind])));
  for (const [col, fn] of Object.entries(RULE_FUNCTION)) {
    check(`${col}: the app checks the same fields, with the same limits, as ${fn} in the rules`, () => eq(appLimits(col), ruleLimits(col, fn), col));
  }

  // Counting the way the rules count (UTF-16 code units, checked against the emulator)
  const P = limits.recordProblems;
  const tooLongTitle = (n) => `The title is too long (${n.toLocaleString("en-US")} characters). The most allowed is 2,000.`;
  check("a title of 2,000 letters is fine; 2,001 is named as too long", () =>
    eq(P("tasks", { title: "x".repeat(2000) }), []) && eq(P("tasks", { title: "x".repeat(2001) }), [tooLongTitle(2001)]));
  check("Chinese characters count one each: 2,000 fine, 2,001 too long", () =>
    eq(P("tasks", { title: "中".repeat(2000) }), []) && eq(P("tasks", { title: "中".repeat(2001) }), [tooLongTitle(2001)]));
  check("an emoji counts two (as the rules count it): 1,000 fine, 1,001 too long", () =>
    eq(P("events", { title: "😀".repeat(1000) }), []) && eq(P("events", { title: "😀".repeat(1001) }), [tooLongTitle(2002)]));
  check("details: 100,000 fine, 100,001 too long", () =>
    eq(P("tasks", { title: "T", description: "d".repeat(100_000) }), []) &&
    eq(P("tasks", { title: "T", description: "d".repeat(100_001) }), ["The details are too long (100,001 characters). The most allowed is 100,000."]) &&
    eq(P("events", { title: "E", notes: "n".repeat(100_001) }), ["The notes are too long (100,001 characters). The most allowed is 100,000."]) &&
    eq(P("expenses", { title: "E", amount: 1, note: "n".repeat(100_001) }), ["The note is too long (100,001 characters). The most allowed is 100,000."]));
  check("amounts: 1,000,000,000,000,000 fine, anything more too large", () =>
    eq(P("bills", { name: "Rent", amount: 1e15 }), []) && eq(P("bills", { name: "Rent", amount: 1e15 + 1 }), ["The amount is too large. The most allowed is 1,000,000,000,000,000."]));
  check("links: 8,192 characters fine, 8,193 too long", () => {
    const at = "https://example.com/" + "a".repeat(8192 - 20);
    return eq(P("wishlist", { name: "Lamp", price: 1, link: at }), []) &&
      eq(P("wishlist", { name: "Lamp", price: 1, link: at + "a" }), ["The product link is too long (8,193 characters). The most allowed is 8,192."]);
  });
  check("a link with HTTPS:// in capitals is refused by the rules; the forms write it in lowercase first", () =>
    eq(P("wishlist", { name: "Lamp", price: 1, link: "HTTPS://example.com" }), ["The product link must start with http:// or https://."]) &&
    eq(limits.normalizeLinkScheme("HTTPS://Example.com/Path"), "https://Example.com/Path") &&
    eq(P("wishlist", { name: "Lamp", price: 1, link: limits.normalizeLinkScheme("HTTPS://example.com") }), []));
  check("uploaded pictures (file: references, inline data:) aren't treated as web links", () =>
    eq(P("goals", { title: "G", milestones: [], image: "file:img_abc" }), []) && eq(P("goals", { title: "G", milestones: [], image: "data:image/png;base64,iVBORw0KGgo=" }), []));
  check("lists: 1,000 milestones fine, 1,001 named; 501 tags named", () =>
    eq(P("goals", { title: "G", milestones: Array(1000).fill({ id: "m", title: "", done: false }) }), []) &&
    eq(P("goals", { title: "G", milestones: Array(1001).fill({ id: "m", title: "", done: false }) }), ["Milestones: 1,001. The most allowed is 1,000."]) &&
    eq(P("notes", { title: "N", body: "", tags: Array(501).fill("t") }), ["Tags: 501. The most allowed is 500."]));
  check("a note under the text limit but over 1 MB (3 bytes per Chinese character) is named as too large", () => {
    const note = { id: "n1", kind: "note", title: "Big", body: "中".repeat(400_000), tags: [] };
    const [problem, ...rest] = P("notes", note);
    return eq(rest, []) && must(/^This note is too large to save to your account \(1\.2 MB\)\. The most one note can hold is about 1 MB\.$/.test(problem), problem);
  });
  check("in a journal entry it's called a journal entry; records are named by their title", () =>
    eq(P("notes", { kind: "journal", title: "", body: "日".repeat(400_000), tags: [] })[0].startsWith("This journal entry is too large"), true) &&
    eq(limits.describeRecord("tasks", { title: "Buy milk" }), "the task “Buy milk”") &&
    eq(limits.describeRecord("expenses", { title: "" }), "the expense") &&
    eq(limits.describeRecord("savings", { name: "x".repeat(50) }), `the savings goal “${"x".repeat(40)}…”`));
  check("a newly chosen picture counts as its short file reference (it's uploaded on its own); one kept inline counts in full", () => {
    const goal = { id: "g1", title: "Trip", milestones: [], description: "d".repeat(100_000), image: "data:image/jpeg;base64,/9j/" + "A".repeat(933_328) };
    return must(limits.recordTooLarge(goal), "an inline picture wasn't counted") && must(!limits.recordTooLarge(limits.withPictureAsFile(goal)), "the new picture was counted in full")
      && eq(limits.withPictureAsFile({ id: "g2", image: "file:img_1" }).image, "file:img_1");
  });

  // Restoring a backup: anything the cloud would refuse is named and nothing is changed
  reset({ tasks: [mkTask({ id: "t-keep", title: "Keep me" })] });
  const before = JSON.stringify(base());
  const backup = (over) => JSON.stringify({ ...base(), tasks: [], ...over });
  const msg = await store.importData(backup({ tasks: [mkTask({ id: "t-long", title: "L".repeat(2001) })], expenses: [{ id: "x1", title: "Lunch", amount: 1e16, category: "food", date: today }] }));
  check("a backup with a too-long title and a too-large amount is refused, naming both", () =>
    must(typeof msg === "string" && msg.startsWith("The backup couldn't be restored, so nothing was changed. Some of it is larger than your account can store."), msg)
    && must(msg.includes(`In the task “${"L".repeat(40)}…”: The title is too long (2,001 characters).`), msg) && must(msg.includes("In the expense “Lunch”: The amount is too large."), msg));
  check("…and nothing was changed", () => eq(JSON.stringify(base()) === before, true));
  const tooManyCaptures = await store.importData(backup({ captures: Array.from({ length: 10_001 }, (_, i) => ({ id: `c${i}`, text: "x", createdAt: nowIso() })) }));
  check("a backup with more than 10,000 quick capture items is refused", () =>
    must((tooManyCaptures ?? "").includes("Quick capture holds up to 10,000 items; this backup has 10,001."), tooManyCaptures ?? "restored") && eq(JSON.stringify(base()) === before, true));
  const bigPicture = await store.importData(backup({
    tasks: [mkTask({ id: "t-restored", title: "Restored" })],
    goals: [{ id: "g-pic", title: "Trip", description: "d".repeat(100_000), category: "personal", startDate: today, milestones: [], manualProgress: 0, status: "active", createdAt: nowIso(), image: "data:image/jpeg;base64,/9j/" + "A".repeat(933_328) }],
  }));
  check("a backup whose goal has a large picture is restored (the picture is stored as a file, not in the goal)", () =>
    must(bigPicture === null, bigPicture ?? "") && must(base().goals.find((g) => g.id === "g-pic")?.image?.startsWith("file:"), "the picture wasn't stored as a file") && must(!!T("t-restored"), "not restored"));
  reset();
}

// ------------------------------------------------------------------
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
process.exit(fail ? 1 : 0);
