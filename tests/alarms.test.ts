import assert from "node:assert/strict";
import {
  defaultReminderConfig,
  evaluateAlarms,
  migrateReminderConfig,
  occBaseKey,
  parseLocalDateTime,
  resolveEventReminder,
  resolveReminderConfig,
  resolveTaskReminder,
} from "../src/data/alarms";
import { DEFAULT_ALARM_SETTINGS, emptyState } from "../src/data/mock";
import {
  getState,
  patch,
  payBill,
  recordAlarmEvent,
  remove,
  rescheduleScheduledItem,
  setState,
  toggleTask,
  upsert,
} from "../src/data/store";
import { todayISO } from "../src/lib/date";
import type { AlarmInstanceState, AppState, CalendarEvent, Reminder, Task } from "../src/data/types";

function makeBaseState(overrides: Partial<AppState> = {}): AppState {
  return {
    ...emptyState(),
    ...overrides,
  };
}

function makeTask(partial: Partial<Task> = {}): Task {
  return {
    id: "t_test_1",
    title: "Morning standup",
    priority: "medium",
    dueDate: todayISO(),
    dueTime: "10:00",
    category: "work",
    recurring: "none",
    completed: false,
    createdAt: new Date().toISOString(),
    ...partial,
  };
}

function atLocal(date: string, hhmm: string, offsetMinutes = 0): number {
  return parseLocalDateTime(date, hhmm).getTime() + offsetMinutes * 60_000;
}

export async function runAllAlarmTests() {
  const today = todayISO();
  const tests: Array<{ name: string; fn: () => void }> = [];
  const test = (name: string, fn: () => void) => tests.push({ name, fn });

  // 1. 10:00 AM task with 10-minute advance reminder triggers at 9:50 AM and again at 10:00 AM.
  test("1. Triggers 10m advance alarm at 9:50 AM and main alarm at 10:00 AM", () => {
    const task = makeTask({
      dueDate: today,
      dueTime: "10:00",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [10] }),
    });
    const state = makeBaseState({ tasks: [task] });

    assert.equal(evaluateAlarms(state, atLocal(today, "09:49")).activeAlarms.length, 0);

    const at950 = evaluateAlarms(state, atLocal(today, "09:50")).activeAlarms;
    assert.equal(at950.length, 1);
    assert.equal(at950[0].triggerKey, "adv:10");
    assert.equal(at950[0].isMainAlarm, false);
    assert.equal(at950[0].leadMinutes, 10);

    const at1000 = evaluateAlarms(state, atLocal(today, "10:00")).activeAlarms;
    assert.equal(at1000.length, 1);
    assert.equal(at1000[0].triggerKey, "main");
    assert.equal(at1000[0].isMainAlarm, true);
    assert.equal(at1000[0].leadMinutes, 0);
  });

  // 2. Dismissing 9:50 AM alarm does not cancel 10:00 AM main alarm.
  test("2. Dismissing 9:50 AM advance alarm keeps 10:00 AM main alarm active", () => {
    const task = makeTask({
      dueDate: today,
      dueTime: "10:00",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [10] }),
    });
    const key = occBaseKey("task", task.id, today, "10:00");
    const state = makeBaseState({
      tasks: [task],
      alarmStates: {
        [key]: {
          key,
          status: "upcoming",
          snoozeCount: 0,
          firedTriggers: { "adv:10": true },
        },
      },
    });

    assert.equal(evaluateAlarms(state, atLocal(today, "09:51")).activeAlarms.length, 0);

    const at1000 = evaluateAlarms(state, atLocal(today, "10:00")).activeAlarms;
    assert.equal(at1000.length, 1);
    assert.equal(at1000[0].triggerKey, "main");
    assert.equal(at1000[0].isMainAlarm, true);
  });

  // 3. Main alarm keeps ringing past 30s/60s/+30m until stopped or completed (across Alert Styles).
  test("3. Main alarm persists indefinitely across Alert Styles until manually stopped", () => {
    for (const preset of ["gentle", "standard", "persistent"] as const) {
      const task = makeTask({
        id: `t_${preset}`,
        dueDate: today,
        dueTime: "10:00",
        reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, preset, minutesBefore: [] }),
      });
      const key = occBaseKey("task", task.id, today, "10:00");
      const activeInst: AlarmInstanceState = {
        key,
        status: "active",
        activeTriggerKey: "main",
        snoozeCount: 0,
        firedTriggers: { main: true },
      };

      const state = makeBaseState({ tasks: [task], alarmStates: { [key]: activeInst } });

      // Still actively ringing +1m, +10m, and +45m later with zero missed/dismissed downgrade
      for (const minsLater of [1, 10, 45]) {
        const res = evaluateAlarms(state, atLocal(today, "10:00", minsLater));
        assert.equal(res.activeAlarms.length, 1, `${preset} stopped early at +${minsLater}m`);
        assert.equal(res.activeAlarms[0].triggerKey, "main");
        assert.equal(res.missedAlarms.length, 0);
      }

      // Only stops after manual Stop Alarm (`dismissed` + `main_stopped`)
      const stoppedState = makeBaseState({
        tasks: [task],
        alarmStates: {
          [key]: {
            key,
            status: "dismissed",
            snoozeCount: 0,
            firedTriggers: { main: true, main_stopped: true },
            actedAt: new Date().toISOString(),
          },
        },
      });
      assert.equal(evaluateAlarms(stoppedState, atLocal(today, "10:15")).activeAlarms.length, 0);
    }
  });

  // 4. Multiple selected advance reminders trigger independently at their respective intervals.
  test("4. Multiple advance reminders trigger independently then main alarm triggers", () => {
    const task = makeTask({
      dueDate: today,
      dueTime: "10:00",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [60, 15, 10] }),
    });
    const key = occBaseKey("task", task.id, today, "10:00");
    const inst: AlarmInstanceState = { key, status: "upcoming", snoozeCount: 0, firedTriggers: {} };
    const state = makeBaseState({ tasks: [task], alarmStates: { [key]: inst } });

    const r1 = evaluateAlarms(state, atLocal(today, "09:00")).activeAlarms;
    assert.equal(r1[0]?.triggerKey, "adv:60");
    inst.firedTriggers["adv:60"] = true;

    const r2 = evaluateAlarms(state, atLocal(today, "09:45")).activeAlarms;
    assert.equal(r2[0]?.triggerKey, "adv:15");
    inst.firedTriggers["adv:15"] = true;

    const r3 = evaluateAlarms(state, atLocal(today, "09:50")).activeAlarms;
    assert.equal(r3[0]?.triggerKey, "adv:10");
    inst.firedTriggers["adv:10"] = true;

    const rMain = evaluateAlarms(state, atLocal(today, "10:00")).activeAlarms;
    assert.equal(rMain[0]?.triggerKey, "main");
    assert.equal(rMain[0]?.isMainAlarm, true);
  });

  // 5. Custom reminder interval triggers at the exact time.
  test("5. Custom reminder interval (45m before & 3h before) triggers at exact time", () => {
    const task = makeTask({
      dueDate: today,
      dueTime: "10:00",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [180, 45] }),
    });
    const key = occBaseKey("task", task.id, today, "10:00");
    const inst: AlarmInstanceState = { key, status: "upcoming", snoozeCount: 0, firedTriggers: {} };
    const state = makeBaseState({ tasks: [task], alarmStates: { [key]: inst } });

    assert.equal(evaluateAlarms(state, atLocal(today, "06:59")).activeAlarms.length, 0);
    assert.equal(evaluateAlarms(state, atLocal(today, "07:00")).activeAlarms[0]?.triggerKey, "adv:180");
    inst.firedTriggers["adv:180"] = true;

    assert.equal(evaluateAlarms(state, atLocal(today, "09:14")).activeAlarms.length, 0);
    assert.equal(evaluateAlarms(state, atLocal(today, "09:15")).activeAlarms[0]?.triggerKey, "adv:45");
  });

  // 6. No advance reminder selected means only the main alarm triggers at scheduled time.
  test("6. Empty Advance Reminder Schedule triggers only main alarm at 10:00 AM", () => {
    const task = makeTask({
      dueDate: today,
      dueTime: "10:00",
      reminder: undefined,
    });
    const resolved = resolveTaskReminder(task, DEFAULT_ALARM_SETTINGS);
    assert.deepEqual(resolved.minutesBefore, []);
    assert.equal(resolved.enabled, true);

    const state = makeBaseState({ tasks: [task] });
    for (const checkTime of ["09:00", "09:50", "09:58", "09:59"]) {
      assert.equal(evaluateAlarms(state, atLocal(today, checkTime)).activeAlarms.length, 0);
    }

    const at1000 = evaluateAlarms(state, atLocal(today, "10:00")).activeAlarms;
    assert.equal(at1000.length, 1);
    assert.equal(at1000[0].triggerKey, "main");
    assert.equal(at1000[0].isMainAlarm, true);
  });

  // 7. Snoozing pauses the active alarm and triggers again at snooze expiry.
  test("7. Snoozing pauses alarm and re-triggers when snooze duration elapses", () => {
    const task = makeTask({
      dueDate: today,
      dueTime: "10:00",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [10] }),
    });
    const key = occBaseKey("task", task.id, today, "10:00");
    const snoozeUntilMs = atLocal(today, "10:05");
    const state = makeBaseState({
      tasks: [task],
      alarmStates: {
        [key]: {
          key,
          status: "snoozed",
          snoozedUntil: new Date(snoozeUntilMs).toISOString(),
          snoozedIsMain: true,
          snoozeCount: 1,
          firedTriggers: { main: true },
        },
      },
    });

    assert.equal(evaluateAlarms(state, atLocal(today, "10:04")).activeAlarms.length, 0);
    const reRung = evaluateAlarms(state, snoozeUntilMs).activeAlarms;
    assert.equal(reRung.length, 1);
    assert.equal(reRung[0].isSnoozed, true);
    assert.equal(reRung[0].triggerKey, "snooze:1");
  });

  // 8. Completing an item cancels all remaining triggers for that occurrence.
  test("8. Completing a task/bill/reminder stops active alarm and cancels remaining triggers", () => {
    setState(() => emptyState());
    const t = makeTask({
      id: "t_comp",
      dueDate: today,
      dueTime: "10:00",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [15, 10] }),
    });
    upsert("tasks", t);
    const occKey = occBaseKey("task", t.id, today, "10:00");
    recordAlarmEvent({
      occKey,
      triggerKey: "adv:15",
      kind: "task",
      refId: t.id,
      title: t.title,
      scheduledAt: new Date(atLocal(today, "10:00")).toISOString(),
      status: "active",
      message: "Advance ringing",
      link: "/tasks",
    });

    assert.equal(evaluateAlarms(getState(), atLocal(today, "09:46")).activeAlarms.length, 1);
    toggleTask(t.id);
    assert.equal(evaluateAlarms(getState(), atLocal(today, "09:50")).activeAlarms.length, 0);
    assert.equal(evaluateAlarms(getState(), atLocal(today, "10:00")).activeAlarms.length, 0);

    // Same for bills & reminders
    upsert("bills", {
      id: "b_comp",
      name: "Internet",
      amount: 1500,
      dueDate: today,
      dueTime: "14:00",
      category: "internet",
      frequency: "once",
      offsets: [],
      history: [],
    });
    assert.equal(evaluateAlarms(getState(), atLocal(today, "14:00")).activeAlarms.length, 1);
    payBill("b_comp");
    assert.equal(evaluateAlarms(getState(), atLocal(today, "14:00")).activeAlarms.length, 0);
  });

  // 9. Editing, deleting, or rescheduling clears old triggers and recalculates schedules.
  test("9. Editing time/reminders, deleting, or rescheduling clears old triggers and recalculates", () => {
    setState(() => emptyState());
    const ev: CalendarEvent = {
      id: "e_edit",
      title: "Team sync",
      date: today,
      allDay: false,
      startTime: "10:00",
      category: "work",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [10] }),
    };
    upsert("events", ev);
    const oldKey = occBaseKey("event", ev.id, today, "10:00");
    recordAlarmEvent({
      occKey: oldKey,
      triggerKey: "adv:10",
      kind: "event",
      refId: ev.id,
      title: ev.title,
      scheduledAt: new Date(atLocal(today, "10:00")).toISOString(),
      status: "upcoming",
      message: "Fired",
      link: "/calendar",
    });

    // Move time 10:00 -> 11:00 and update advance reminder to 20m before
    upsert("events", {
      ...ev,
      startTime: "11:00",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [20] }),
    });
    assert.equal(getState().alarmStates[oldKey], undefined, "old occurrence state must be pruned on edit");
    assert.equal(evaluateAlarms(getState(), atLocal(today, "10:00")).activeAlarms.length, 0);
    assert.equal(evaluateAlarms(getState(), atLocal(today, "10:40")).activeAlarms[0]?.triggerKey, "adv:20");
    assert.equal(evaluateAlarms(getState(), atLocal(today, "11:00")).activeAlarms[0]?.triggerKey, "main");

    // Reschedule & delete
    const rem: Reminder = {
      id: "r_move",
      title: "Submit form",
      date: today,
      time: "15:00",
      category: "deadline",
      offsets: [],
      customDates: [],
      repeat: "none",
      done: false,
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [15] }),
    };
    upsert("reminders", rem);
    rescheduleScheduledItem({
      kind: "reminder",
      refId: rem.id,
      occKey: occBaseKey("reminder", rem.id, today, "15:00"),
      newDate: today,
      newTime: "16:30",
    });
    assert.equal(evaluateAlarms(getState(), atLocal(today, "16:15")).activeAlarms[0]?.triggerKey, "adv:15");
    remove("reminders", rem.id);
    assert.equal(evaluateAlarms(getState(), atLocal(today, "16:15")).activeAlarms.length, 0);
    assert.equal(Object.keys(getState().alarmStates).some((k) => k.startsWith("reminder:r_move:")), false);
  });

  // 10. Recurring tasks get independent alarm schedules without duplicates; reopen restores alarm.
  test("10. Recurring tasks generate independent next-occurrence schedules without duplicates", () => {
    setState(() => emptyState());
    const rec = makeTask({
      id: "t_rec",
      title: "Evening walk",
      dueDate: today,
      dueTime: "19:00",
      recurring: "daily",
      reminder: defaultReminderConfig(DEFAULT_ALARM_SETTINGS, { enabled: true, minutesBefore: [10] }),
    });
    upsert("tasks", rec);
    const firstKey = occBaseKey("task", rec.id, today, "19:00");
    recordAlarmEvent({
      occKey: firstKey,
      triggerKey: "adv:10",
      kind: "task",
      refId: rec.id,
      title: rec.title,
      scheduledAt: new Date(atLocal(today, "19:00")).toISOString(),
      status: "active",
      message: "Fired",
      link: "/tasks",
    });

    const res = toggleTask(rec.id);
    assert.equal(res.completed, true);
    assert.ok(res.next, "recurring task should spawn next occurrence");
    const nextTask = res.next!;
    assert.notEqual(nextTask.id, rec.id);
    assert.ok(nextTask.dueDate! > today);

    // Completed occurrence stops firing; next occurrence has a clean unfired schedule at its own time
    assert.equal(evaluateAlarms(getState(), atLocal(today, "19:00")).activeAlarms.length, 0);
    const nextDayAlarms = evaluateAlarms(getState(), atLocal(nextTask.dueDate!, "18:50")).activeAlarms;
    assert.equal(nextDayAlarms.length, 1);
    assert.equal(nextDayAlarms[0].refId, nextTask.id);
    assert.equal(nextDayAlarms[0].triggerKey, "adv:10");

    // Reopening before main alarm lets main alarm ring cleanly
    const reopened = toggleTask(rec.id);
    assert.equal(reopened.completed, false);
    const mainRetry = evaluateAlarms(getState(), atLocal(today, "19:00")).activeAlarms;
    assert.equal(mainRetry.length, 1);
    assert.equal(mainRetry[0].triggerKey, "main");
  });

  // Bonus: Legacy 2-minute toggle migration & Calendar Event default resolution
  test("Migration drops redundant 2m toggle safely and preserves custom/selected schedules", () => {
    const legacyDefault = migrateReminderConfig(
      {
        enabled: true,
        alarmEnabled: true,
        alarmLeadMinutes: 2,
        minutesBefore: [10],
        preset: "standard",
      },
      DEFAULT_ALARM_SETTINGS,
    );
    assert.deepEqual(legacyDefault.minutesBefore, [10]);
    assert.equal("alarmEnabled" in legacyDefault, false);
    assert.equal("alarmLeadMinutes" in legacyDefault, false);

    const legacyCustomLead = migrateReminderConfig(
      {
        enabled: true,
        alarmEnabled: true,
        alarmLeadMinutes: 5,
        minutesBefore: [60],
      },
      DEFAULT_ALARM_SETTINGS,
    );
    assert.deepEqual(legacyCustomLead.minutesBefore, [60, 5]);

    const timedEvent = resolveEventReminder(
      {
        id: "ev_1",
        title: "Doctor",
        date: today,
        allDay: false,
        startTime: "10:00",
        category: "appointment",
      },
      DEFAULT_ALARM_SETTINGS,
    );
    assert.equal(timedEvent.enabled, true);

    const timedReminder = resolveReminderConfig(
      {
        id: "rem_1",
        title: "Submit tax",
        date: today,
        time: "17:00",
        category: "deadline",
        offsets: [],
        customDates: [],
        repeat: "none",
        done: false,
      },
      DEFAULT_ALARM_SETTINGS,
    );
    assert.equal(timedReminder.enabled, true);
  });

  let passed = 0;
  for (const t of tests) {
    t.fn();
    passed += 1;
    console.log(`PASS: ${t.name}`);
  }
  console.log(`\n${passed}/${tests.length} alarm tests passed.`);
}
