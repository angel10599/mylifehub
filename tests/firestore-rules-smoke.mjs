import assert from "node:assert/strict";

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host) throw new Error("FIRESTORE_EMULATOR_HOST is not set");

// Emulator-only test project ("demo-" projects never reach real Firebase services).
const projectId = "demo-mylifehub";
const base = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;

const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const fakeToken = (uid) =>
  `${b64u({ alg: "none", typ: "JWT" })}.${b64u({
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    auth_time: Math.floor(Date.now() / 1000),
    user_id: uid,
    sub: uid,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    firebase: { identities: {}, sign_in_provider: "password" },
  })}.`;

async function commitDoc(uid, path, fields) {
  const res = await fetch(`${base}:commit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(uid ? { Authorization: `Bearer ${fakeToken(uid)}` } : {}),
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: `projects/${projectId}/databases/(default)/documents/${path}`,
            fields,
          },
          updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
        },
      ],
    }),
  });
  return { status: res.status, text: await res.text() };
}

const nowIso = new Date().toISOString();

// 1. Streamlined ReminderConfig (no alarmEnabled / alarmLeadMinutes) on a Task
const r1 = await commitDoc("userA", "users/userA/tasks/t1", {
  id: { stringValue: "t1" },
  uid: { stringValue: "userA" },
  title: { stringValue: "Morning standup" },
  priority: { stringValue: "medium" },
  dueDate: { stringValue: "2026-11-30" },
  dueTime: { stringValue: "10:00" },
  category: { stringValue: "work" },
  recurring: { stringValue: "none" },
  completed: { booleanValue: false },
  createdAt: { stringValue: nowIso },
  reminder: {
    mapValue: {
      fields: {
        enabled: { booleanValue: true },
        minutesBefore: { arrayValue: { values: [{ integerValue: "10" }] } },
        preset: { stringValue: "standard" },
        soundEnabled: { booleanValue: true },
        sound: { stringValue: "chime" },
        volume: { doubleValue: 0.45 },
        snoozeMinutes: { integerValue: "5" },
        repeatAlarm: { booleanValue: false },
      },
    },
  },
});
assert.equal(r1.status, 200, `Streamlined ReminderConfig Task rejected: ${r1.text}`);
console.log("PASS: Streamlined ReminderConfig allowed on Task");

// 2. Legacy ReminderConfig (with alarmEnabled / alarmLeadMinutes) remains backward-compatible
const r2 = await commitDoc("userA", "users/userA/tasks/t2", {
  id: { stringValue: "t2" },
  uid: { stringValue: "userA" },
  title: { stringValue: "Legacy task" },
  priority: { stringValue: "low" },
  category: { stringValue: "personal" },
  recurring: { stringValue: "none" },
  completed: { booleanValue: false },
  createdAt: { stringValue: nowIso },
  reminder: {
    mapValue: {
      fields: {
        enabled: { booleanValue: true },
        minutesBefore: { arrayValue: { values: [] } },
        alarmEnabled: { booleanValue: true },
        alarmLeadMinutes: { integerValue: "2" },
        preset: { stringValue: "gentle" },
        soundEnabled: { booleanValue: false },
        sound: { stringValue: "chime" },
        volume: { doubleValue: 0.4 },
        snoozeMinutes: { integerValue: "5" },
        repeatAlarm: { booleanValue: false },
      },
    },
  },
});
assert.equal(r2.status, 200, `Legacy ReminderConfig Task rejected: ${r2.text}`);
console.log("PASS: Legacy ReminderConfig remains accepted");

// 3. Cross-user write rejected by firestore.rules
const r3 = await commitDoc("userB", "users/userA/tasks/t3", {
  id: { stringValue: "t3" },
  uid: { stringValue: "userA" },
  title: { stringValue: "Intruder" },
  priority: { stringValue: "high" },
  category: { stringValue: "other" },
  recurring: { stringValue: "none" },
  completed: { booleanValue: false },
  createdAt: { stringValue: nowIso },
});
assert.equal(r3.status, 403, `Expected 403 for cross-user write, got ${r3.status}: ${r3.text}`);
console.log("PASS: Cross-user write blocked (403)");
