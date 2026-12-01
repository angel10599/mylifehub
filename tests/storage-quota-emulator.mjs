import assert from "node:assert/strict";

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host) throw new Error("FIRESTORE_EMULATOR_HOST is not set");

// Emulator-only test project ("demo-" projects never reach real Firebase services).
const projectId = "demo-mylifehub";
const base = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;
const docPath = (rel) => `projects/${projectId}/databases/(default)/documents/${rel}`;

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

// Files store the base64 payload only, and sizeBytes is the ACTUAL image size it decodes to.
/** File signatures ("magic bytes") of the supported image types; the rules check them. */
const IMAGE_SIGNATURES = {
  jpeg: [0xff, 0xd8, 0xff, 0xe0],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  gif: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  webp: [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
};
/** Base64 of an image of the given type that is exactly `bytes` bytes; `seed` makes the content distinct. */
function imagePayload(bytes, mime = "jpeg", seed = "A") {
  const buf = Buffer.alloc(bytes, seed.charCodeAt(0));
  Buffer.from(IMAGE_SIGNATURES[mime]).copy(buf, 0, 0, Math.min(bytes, IMAGE_SIGNATURES[mime].length));
  return buf.toString("base64");
}
/** A JPEG base64 payload that decodes to exactly `bytes` bytes. */
function makeImageData(bytes, mime = "jpeg") {
  return imagePayload(bytes, mime);
}
/** Actual bytes a base64 payload decodes to. */
function decodedLen(payload) {
  const pad = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return (payload.length / 4) * 3 - pad;
}
/** An inline image as older records held it (a data URL). */
function makeDataUrl(bytes) {
  return `data:image/jpeg;base64,${makeImageData(bytes)}`;
}

const createdAtFixed = new Date().toISOString();

function fileFields(uid, fileId, data, parentKind = "savings", parentId = "item_1", sizeBytes = decodedLen(data), mimeType = "image/jpeg") {
  return {
    id: { stringValue: fileId },
    uid: { stringValue: uid },
    name: { stringValue: `Photo ${fileId}` },
    mimeType: { stringValue: mimeType },
    data: { stringValue: data },
    sizeBytes: { integerValue: String(sizeBytes) },
    parentKind: { stringValue: parentKind },
    parentId: { stringValue: parentId },
    createdAt: { stringValue: createdAtFixed },
  };
}

function storageFields(uid, usedBytes, fileCount, lastOp, lastFileId, limitBytes = 5242880) {
  return {
    uid: { stringValue: uid },
    usedBytes: { integerValue: String(usedBytes) },
    limitBytes: { integerValue: String(limitBytes) },
    fileCount: { integerValue: String(fileCount) },
    lastOp: { stringValue: lastOp },
    lastFileId: { stringValue: lastFileId },
  };
}

async function commitWrites(uid, writes) {
  const res = await fetch(`${base}:commit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(uid ? { Authorization: `Bearer ${fakeToken(uid)}` } : {}),
    },
    body: JSON.stringify({ writes }),
  });
  return { status: res.status, text: await res.text() };
}

async function readDoc(uid, relPath) {
  const res = await fetch(`${base}/${relPath}`, {
    headers: uid ? { Authorization: `Bearer ${fakeToken(uid)}` } : {},
  });
  return { status: res.status, text: await res.text() };
}

function uploadBatch(uid, fileId, data, usedAfter, countAfter, op = "create", sizeOverride, parentKind = "savings", mimeType = "image/jpeg") {
  return [
    {
      update: {
        name: docPath(`users/${uid}/files/${fileId}`),
        fields: fileFields(uid, fileId, data, parentKind, "parent_1", sizeOverride ?? decodedLen(data), mimeType),
      },
      updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
    },
    {
      update: {
        name: docPath(`users/${uid}/appData/storage`),
        fields: storageFields(uid, usedAfter, countAfter, op, fileId),
      },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
    },
  ];
}

function deleteBatch(uid, fileId, usedAfter, countAfter) {
  return [
    {
      delete: docPath(`users/${uid}/files/${fileId}`),
    },
    {
      update: {
        name: docPath(`users/${uid}/appData/storage`),
        fields: storageFields(uid, usedAfter, countAfter, "delete", fileId),
      },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
    },
  ];
}

// ---------------------------------------------------------------------------
// T1: Create first file (100,000 bytes) + appData/storage succeeds, owner read ok
// ---------------------------------------------------------------------------
const img100k = makeImageData(100_000);
const t1 = await commitWrites("userA", uploadBatch("userA", "f1", img100k, 100_000, 1, "create"));
assert.equal(t1.status, 200, `T1 create failed: ${t1.text}`);
assert.equal((await readDoc("userA", "users/userA/files/f1")).status, 200);
assert.equal((await readDoc("userA", "users/userA/appData/storage")).status, 200);
console.log("PASS T1: First file + storage ledger created atomically and readable by owner");

// ---------------------------------------------------------------------------
// T2: Uploading large (~700,000 byte) base64 file succeeds quickly
// ---------------------------------------------------------------------------
const img700k = makeImageData(700_000);
const t2 = await commitWrites("userA", uploadBatch("userA", "f2", img700k, 800_000, 2, "create"));
assert.equal(t2.status, 200, `T2 700 KB upload failed: ${t2.text}`);
console.log("PASS T2: 700 KB base64 payload validated and accepted");

// ---------------------------------------------------------------------------
// T3: Fill up to exact 5 MiB (5,242,880 bytes), then reject next upload
// ---------------------------------------------------------------------------
// Upload 6 files of 740,000 (6 * 740,000 = 4,440,000 -> total 5,240,000), then exact remaining 2,880 bytes = 5,242,880
let runningUsed = 800_000;
let runningCount = 2;
for (let i = 3; i <= 8; i += 1) {
  const chunk = makeImageData(740_000);
  runningUsed += 740_000;
  runningCount += 1;
  const r = await commitWrites("userA", uploadBatch("userA", `f${i}`, chunk, runningUsed, runningCount, "create"));
  assert.equal(r.status, 200, `T3 chunk ${i} failed: ${r.text}`);
}
const exactFill = makeImageData(5_242_880 - runningUsed); // 2,880 bytes
runningUsed += decodedLen(exactFill);
runningCount += 1;
assert.equal(runningUsed, 5_242_880);
const t3Exact = await commitWrites("userA", uploadBatch("userA", "f_exact", exactFill, runningUsed, runningCount, "create"));
assert.equal(t3Exact.status, 200, `T3 exact 5 MiB boundary failed: ${t3Exact.text}`);

const t3Over = await commitWrites(
  "userA",
  uploadBatch("userA", "f_over", makeImageData(100), 5_242_880 + 100, runningCount + 1, "create"),
);
assert.equal(t3Over.status, 403, `Expected 403 over 5 MiB, got ${t3Over.status}`);
console.log("PASS T3: Exact 5 MiB boundary allowed, > 5 MiB rejected (403)");

// ---------------------------------------------------------------------------
// T4: In-place replacement near 5 MiB (decrease allowed, exceed rejected)
// ---------------------------------------------------------------------------
// f2 is 700,000; total is 5,242,880. Replacing f2 with 600,000 -> 5,142,880 passes
const t4Down = await commitWrites(
  "userA",
  uploadBatch("userA", "f2", makeImageData(600_000), 5_142_880, runningCount, "replace"),
);
assert.equal(t4Down.status, 200, `T4 replace smaller failed: ${t4Down.text}`);

// Trying to replace f2 (now 600,000) with 750,000 -> 5,292,880 > 5,242,880 rejected (403)
const t4Over = await commitWrites(
  "userA",
  uploadBatch("userA", "f2", makeImageData(750_000), 5_292_880, runningCount, "replace"),
);
assert.equal(t4Over.status, 403, `Expected 403 for oversized replacement, got ${t4Over.status}`);
console.log("PASS T4: In-place replacement updates delta correctly and blocks over-quota");

// ---------------------------------------------------------------------------
// T5: Deleting a file restores space and allows a subsequent upload
// ---------------------------------------------------------------------------
// Delete f2 (600,000) -> used becomes 4,542,880, count decreases by 1
const t5Del = await commitWrites("userA", deleteBatch("userA", "f2", 4_542_880, runningCount - 1));
assert.equal(t5Del.status, 200, `T5 delete failed: ${t5Del.text}`);
runningUsed = 4_542_880;
runningCount -= 1;

const t5Reup = await commitWrites(
  "userA",
  uploadBatch("userA", "f_after_del", makeImageData(500_000), runningUsed + 500_000, runningCount + 1, "create"),
);
assert.equal(t5Reup.status, 200, `T5 re-upload after delete failed: ${t5Reup.text}`);
runningUsed += 500_000;
runningCount += 1;
console.log("PASS T5: Deletion restores quota and permits new uploads");

// ---------------------------------------------------------------------------
// T6: Direct ledger tampering (resetting usedBytes, altering limitBytes, deleting ledger)
// ---------------------------------------------------------------------------
const t6Reset = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/appData/storage"),
      fields: storageFields("userA", 0, 0, "delete", "f_after_del"),
    },
    updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t6Reset.status, 403, "Expected 403 resetting usedBytes without deleting file");

const t6Limit = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/appData/storage"),
      fields: storageFields("userA", runningUsed, runningCount, "init", "", 999_999_999),
    },
    updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t6Limit.status, 403, "Expected 403 changing limitBytes");

const t6DelLedger = await commitWrites("userA", [{ delete: docPath("users/userA/appData/storage") }]);
assert.equal(t6DelLedger.status, 403, "Expected 403 deleting storage ledger");
console.log("PASS T6: Direct storage ledger tampering and deletion blocked (403)");

// ---------------------------------------------------------------------------
// T7: Writing/deleting a file without updating storage ledger is rejected
// ---------------------------------------------------------------------------
const t7SoloCreate = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/files/f_solo"),
      fields: fileFields("userA", "f_solo", makeImageData(5000)),
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t7SoloCreate.status, 403, "Expected 403 creating file without storage update");

const t7SoloDel = await commitWrites("userA", [{ delete: docPath("users/userA/files/f1") }]);
assert.equal(t7SoloDel.status, 403, "Expected 403 deleting file without storage update");
console.log("PASS T7: Unaccounted file create/delete blocked (403)");

// ---------------------------------------------------------------------------
// T8: Multi-file batch cheat (2 files created in 1 commit while paying for 1)
// ---------------------------------------------------------------------------
const cheatImg = makeImageData(10_000);
const t8 = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/files/f_cheat1"),
      fields: fileFields("userA", "f_cheat1", cheatImg),
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
  {
    update: {
      name: docPath("users/userA/files/f_cheat2"),
      fields: fileFields("userA", "f_cheat2", cheatImg),
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
  {
    update: {
      name: docPath("users/userA/appData/storage"),
      fields: storageFields("userA", runningUsed + 10_000, runningCount + 1, "create", "f_cheat1"),
    },
    updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t8.status, 403, "Expected 403 for multi-file batch cheat");
console.log("PASS T8: Multi-file batch smuggling blocked (403)");

// ---------------------------------------------------------------------------
// T9: Forged sizeBytes rejected
// ---------------------------------------------------------------------------
const forgedImg = makeImageData(50_000);
const t9 = await commitWrites(
  "userA",
  uploadBatch("userA", "f_forged", forgedImg, runningUsed + 10, runningCount + 1, "create", 10),
);
assert.equal(t9.status, 403, "Expected 403 for forged sizeBytes");
console.log("PASS T9: Forged sizeBytes blocked (403)");

// ---------------------------------------------------------------------------
// T10: Inline base64 bypass on savings, wishlist, and goals rejected on create
// ---------------------------------------------------------------------------
const nowIso = new Date().toISOString();
const inlineB64 = makeDataUrl(2000);

const t10SavInline = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/savings/s_bad"),
      fields: {
        id: { stringValue: "s_bad" },
        uid: { stringValue: "userA" },
        name: { stringValue: "Trip" },
        target: { integerValue: "1000" },
        image: { stringValue: inlineB64 },
        color: { stringValue: "#9a86e6" },
        icon: { stringValue: "plane" },
        history: { arrayValue: { values: [] } },
        achieved: { booleanValue: false },
        createdAt: { stringValue: nowIso },
      },
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t10SavInline.status, 403, "Expected 403 for inline base64 create on savings");

const t10WishInline = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/wishlist/w_bad"),
      fields: {
        id: { stringValue: "w_bad" },
        uid: { stringValue: "userA" },
        name: { stringValue: "Camera" },
        price: { integerValue: "500" },
        image: { stringValue: inlineB64 },
        category: { stringValue: "electronics" },
        priority: { stringValue: "medium" },
        purchased: { booleanValue: false },
        createdAt: { stringValue: nowIso },
      },
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t10WishInline.status, 403, "Expected 403 for inline base64 create on wishlist");

const t10GoalInline = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/goals/g_bad"),
      fields: {
        id: { stringValue: "g_bad" },
        uid: { stringValue: "userA" },
        title: { stringValue: "Run 10k" },
        category: { stringValue: "health" },
        startDate: { stringValue: "2026-12-01" },
        milestones: { arrayValue: { values: [] } },
        manualProgress: { integerValue: "0" },
        status: { stringValue: "active" },
        image: { stringValue: inlineB64 },
        createdAt: { stringValue: nowIso },
      },
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t10GoalInline.status, 403, "Expected 403 for inline base64 create on goals");

// Create savings with file:{id} succeeds, updating it with new inline base64 fails (403)
const t10SavGood = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/savings/s_good"),
      fields: {
        id: { stringValue: "s_good" },
        uid: { stringValue: "userA" },
        name: { stringValue: "Trip" },
        target: { integerValue: "1000" },
        image: { stringValue: "file:f1" },
        color: { stringValue: "#9a86e6" },
        icon: { stringValue: "plane" },
        history: { arrayValue: { values: [] } },
        achieved: { booleanValue: false },
        createdAt: { stringValue: nowIso },
      },
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t10SavGood.status, 200, `T10 file ref create failed: ${t10SavGood.text}`);

const t10UpdateInline = await commitWrites("userA", [
  {
    update: {
      name: docPath("users/userA/savings/s_good"),
      fields: {
        id: { stringValue: "s_good" },
        uid: { stringValue: "userA" },
        name: { stringValue: "Trip" },
        target: { integerValue: "1000" },
        image: { stringValue: inlineB64 },
        color: { stringValue: "#9a86e6" },
        icon: { stringValue: "plane" },
        history: { arrayValue: { values: [] } },
        achieved: { booleanValue: false },
        createdAt: { stringValue: nowIso },
      },
    },
    updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
  },
]);
assert.equal(t10UpdateInline.status, 403, "Expected 403 switching to inline base64 on update");
console.log("PASS T10: Inline base64 blocked on savings/wishlist/goals while file:{id} refs succeed");

// ---------------------------------------------------------------------------
// T11: Cross-user isolation
// ---------------------------------------------------------------------------
assert.equal((await readDoc("userB", "users/userA/files/f1")).status, 403);
assert.equal((await readDoc("userB", "users/userA/appData/storage")).status, 403);
const t11Write = await commitWrites("userB", uploadBatch("userA", "f_intruder", makeImageData(1000), runningUsed + 1000, runningCount + 1, "create"));
assert.equal(t11Write.status, 403, "Expected 403 on cross-user file upload");
const t11Del = await commitWrites("userB", deleteBatch("userA", "f1", runningUsed - 100_000, runningCount - 1));
assert.equal(t11Del.status, 403, "Expected 403 on cross-user file delete");
console.log("PASS T11: Cross-user read/write/delete isolation enforced (403)");

// ---------------------------------------------------------------------------
// T12: Concurrent uploads near 5 MiB for userC
// ---------------------------------------------------------------------------
// Seed userC with 4,500,000 bytes across 7 files
let usedC = 0;
let countC = 0;
for (let i = 1; i <= 6; i += 1) {
  const b = makeImageData(700_000);
  usedC += 700_000;
  countC += 1;
  const r = await commitWrites("userC", uploadBatch("userC", `c${i}`, b, usedC, countC, "create"));
  assert.equal(r.status, 200, `T12 seed c${i} failed: ${r.text}`);
}
const c7 = makeImageData(300_000);
usedC += 300_000; // 4,500,000
countC += 1;
assert.equal((await commitWrites("userC", uploadBatch("userC", "c7", c7, usedC, countC, "create"))).status, 200);

// Two parallel uploads of 600,000 bytes both claiming pre-race base usedC = 4,500,000 -> 5,100,000
const [race1, race2] = await Promise.all([
  commitWrites("userC", uploadBatch("userC", "race_1", makeImageData(600_000), 5_100_000, countC + 1, "create")),
  commitWrites("userC", uploadBatch("userC", "race_2", makeImageData(600_000), 5_100_000, countC + 1, "create")),
]);
const statuses = [race1.status, race2.status].sort();
assert.deepEqual(statuses, [200, 403], `Expected one 200 and one 403 on concurrent near-limit race, got ${statuses}`);

// Retrying the loser with updated base 5,100,000 -> 5,700,000 also fails (403)
const retryLoser = await commitWrites(
  "userC",
  uploadBatch("userC", "race_retry", makeImageData(600_000), 5_700_000, countC + 2, "create"),
);
assert.equal(retryLoser.status, 403, "Expected 403 on retry after race exceeded 5 MiB");
console.log("PASS T12: Concurrent near-limit uploads serialized safely; excess rejected (403)");

// ===========================================================================
// Regression tests for the review findings (repeat-operation bypass, decoded
// sizes, payload limits, counter reconciliation). Fresh accounts D and E.
// ===========================================================================
const fileWrite = (uid, fileId, data, sizeOverride) => ({
  update: { name: docPath(`users/${uid}/files/${fileId}`), fields: fileFields(uid, fileId, data, "savings", "parent_1", sizeOverride ?? decodedLen(data)) },
  updateTransforms: [{ fieldPath: "syncedAt", setToServerValue: "REQUEST_TIME" }],
});
const ledgerWrite = (uid, used, count, op, fileId) => ({
  update: { name: docPath(`users/${uid}/appData/storage`), fields: storageFields(uid, used, count, op, fileId) },
  updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
});
const fieldInt = async (uid, path, field) => Number(JSON.parse((await readDoc(uid, path)).text).fields[field].integerValue);

// ---------------------------------------------------------------------------
// T13: Repeat-replacement bypass. After a legitimate replace of d1, the counter still says
// replace/d1; rewriting d1 again (much bigger) without writing the counter must be refused.
// ---------------------------------------------------------------------------
assert.equal((await commitWrites("userD", [ledgerWrite("userD", 0, 0, "init", "")])).status, 200, "T13 init");
assert.equal((await commitWrites("userD", uploadBatch("userD", "d1", makeImageData(10_000), 10_000, 1, "create"))).status, 200, "T13 create");
assert.equal((await commitWrites("userD", uploadBatch("userD", "d1", makeImageData(10_002), 10_002, 1, "replace"))).status, 200, "T13 legit replace");
const t13 = await commitWrites("userD", [fileWrite("userD", "d1", makeImageData(750_000))]);
assert.equal(t13.status, 403, `T13 repeat replace without counter write must be refused, got ${t13.status}`);
assert.equal(await fieldInt("userD", "users/userD/files/d1", "sizeBytes"), 10_002, "T13 file unchanged");
assert.equal(await fieldInt("userD", "users/userD/appData/storage", "usedBytes"), 10_002, "T13 counter unchanged");
// The counter written in an EARLIER request can't authorise a create or delete either.
assert.equal((await commitWrites("userD", deleteBatch("userD", "d1", 0, 0))).status, 200, "T13 legit delete");
const t13Recreate = await commitWrites("userD", [fileWrite("userD", "d1", makeImageData(5_000))]);
assert.equal(t13Recreate.status, 403, "T13 re-create after delete without counter write must be refused");
assert.equal((await commitWrites("userD", uploadBatch("userD", "d2", makeImageData(4_000), 4_000, 1, "create"))).status, 200, "T13 create d2");
const t13Delete = await commitWrites("userD", [{ delete: docPath("users/userD/files/d2") }]);
assert.equal(t13Delete.status, 403, "T13 delete with a stale counter op must be refused");
// A counter-only "replace" (file unchanged, same total) is harmless: the total stays exact, and
// it can't authorise a later file write, which needs the counter written in its own request.
assert.equal((await commitWrites("userD", [ledgerWrite("userD", 4_000, 1, "replace", "d2")])).status, 200, "T13 counter-only replace (no change) is harmless");
const t13After = await commitWrites("userD", [fileWrite("userD", "d2", makeImageData(700_000))]);
assert.equal(t13After.status, 403, "T13 …and doesn't authorise rewriting d2 afterwards");
console.log("PASS T13: Repeat replace/create/delete without a counter write in the same request blocked (403)");

// ---------------------------------------------------------------------------
// T14: sizeBytes must be the exact DECODED size (not the base64 length, not off by one).
// ---------------------------------------------------------------------------
const p1 = makeImageData(1_000); // ends with "=" padding? 1000 % 3 = 1 -> "AA=="
const p2 = makeImageData(1_001); // 1001 % 3 = 2 -> "AAA="
const p0 = makeImageData(999); //   999 % 3 = 0 -> no padding
let usedD = 4_000, countD = 1;
for (const [label, payload, claim] of [
  ["base64 length (old counting)", p1, p1.length],
  ["one byte too few (2 pad)", p1, 999],
  ["one byte too few (1 pad)", p2, 1_000],
  ["one byte too few (no pad)", p0, 998],
  ["one byte too many", p0, 1_000],
]) {
  const r = await commitWrites("userD", uploadBatch("userD", "d_forge", payload, usedD + claim, countD + 1, "create", claim));
  assert.equal(r.status, 403, `T14 forged size (${label}) must be refused`);
}
for (const payload of [p1, p2, p0]) {
  const size = decodedLen(payload);
  const id = `d_ok_${size}`;
  const r = await commitWrites("userD", uploadBatch("userD", id, payload, usedD + size, countD + 1, "create"));
  assert.equal(r.status, 200, `T14 exact decoded size ${size} accepted: ${r.text}`);
  usedD += size;
  countD += 1;
}
console.log("PASS T14: Exact decoded size required for all three padding cases; base64-length and off-by-one claims blocked");

// ---------------------------------------------------------------------------
// T15: Payload format and limits: data-URL prefix, bad length, bad characters, and size caps.
// ---------------------------------------------------------------------------
const badFormats = [
  ["data URL prefix inside data", "data:image/jpeg;base64," + makeImageData(300), 300],
  ["length not a multiple of 4", makeImageData(300) + "A", 300],
  ["invalid characters", "AA*A".repeat(100), 300],
  ["padding in the middle", "AA==" + makeImageData(300), 302],
];
for (const [label, data, claim] of badFormats) {
  const r = await commitWrites("userD", uploadBatch("userD", "d_bad", data, usedD + claim, countD + 1, "create", claim));
  assert.equal(r.status, 403, `T15 ${label} must be refused`);
}
// 750,000 bytes exactly = 1,000,000 base64 characters: allowed (fresh account E).
assert.equal((await commitWrites("userE", uploadBatch("userE", "e_max", makeImageData(750_000), 750_000, 1, "create"))).status, 200, "T15 750,000-byte image (1,000,000 chars) accepted");
// One more group of 4 characters (750,003 bytes, 1,000,004 chars): refused.
const tooBig = makeImageData(750_003);
assert.equal(tooBig.length, 1_000_004);
const t15Big = await commitWrites("userE", uploadBatch("userE", "e_big", tooBig, 750_000 + 750_003, 2, "create"));
assert.equal(t15Big.status, 403, "T15 payload over 1,000,000 chars / image over 750,000 bytes refused");
console.log("PASS T15: Payload format enforced; 750,000-byte cap (1,000,000 chars) allowed exactly, larger refused");

// ---------------------------------------------------------------------------
// T16: Quota counts decoded bytes: 5,242,880 actual bytes fit exactly, one more byte doesn't.
// ---------------------------------------------------------------------------
let usedE = 750_000, countE = 1;
for (let i = 1; i <= 5; i += 1) {
  assert.equal((await commitWrites("userE", uploadBatch("userE", `e${i}`, makeImageData(750_000), usedE + 750_000, countE + 1, "create"))).status, 200, `T16 e${i}`);
  usedE += 750_000;
  countE += 1;
}
const restE = 5_242_880 - usedE; // 742,880
assert.equal((await commitWrites("userE", uploadBatch("userE", "e_rest", makeImageData(restE), 5_242_880, countE + 1, "create"))).status, 200, "T16 exact 5 MiB of decoded bytes");
countE += 1;
assert.equal((await commitWrites("userE", uploadBatch("userE", "e_one", makeImageData(1), 5_242_881, countE + 1, "create"))).status, 403, "T16 one byte over refused");
console.log("PASS T16: 5 MiB quota counted in actual image bytes (exact fit allowed, +1 byte refused)");

// ---------------------------------------------------------------------------
// T17: Counter reconciliation may only raise the counter, and authorises no file write.
// ---------------------------------------------------------------------------
const recon = (used, count, fileId = "") => ledgerWrite("userD", used, count, "reconcile", fileId);
assert.equal((await commitWrites("userD", [recon(usedD - 1, countD)])).status, 403, "T17 lowering usedBytes refused");
assert.equal((await commitWrites("userD", [recon(usedD, countD - 1)])).status, 403, "T17 lowering fileCount refused");
assert.equal((await commitWrites("userD", [recon(usedD + 1, countD, "d2")])).status, 403, "T17 reconcile naming a file refused");
assert.equal((await commitWrites("userD", [recon(5_242_881, countD)])).status, 403, "T17 above the limit refused");
assert.equal((await commitWrites("userD", [recon(usedD + 500, countD + 1)])).status, 200, "T17 raising allowed");
usedD += 500;
countD += 1;
const t17File = await commitWrites("userD", [fileWrite("userD", "d_sneak", makeImageData(2_000)), recon(usedD + 10, countD)]);
assert.equal(t17File.status, 403, "T17 a file write alongside a reconcile is refused");
console.log("PASS T17: Reconcile only raises the counter and can't authorise file writes");

// ---------------------------------------------------------------------------
// T18: Two writes of the same file in one request, paying once, and cross-file op names.
// ---------------------------------------------------------------------------
const t18 = await commitWrites("userD", [
  fileWrite("userD", "d_twice_a", makeImageData(1_000)),
  fileWrite("userD", "d_twice_b", makeImageData(1_000)),
  ledgerWrite("userD", usedD + 1_000, countD + 1, "create", "d_twice_a"),
]);
assert.equal(t18.status, 403, "T18 second file smuggled next to a paid one refused");
const t18Wrong = await commitWrites("userD", [fileWrite("userD", "d_x", makeImageData(1_000)), ledgerWrite("userD", usedD + 1_000, countD + 1, "create", "d_y")]);
assert.equal(t18Wrong.status, 403, "T18 counter naming a different file refused");
console.log("PASS T18: Smuggled and mislabelled file writes refused");

// ---------------------------------------------------------------------------
// T19: The content must really be an image of the declared type (its file signature).
// ---------------------------------------------------------------------------
let usedF = 0, countF = 0;
for (const mime of ["jpeg", "png", "gif", "webp"]) {
  const data = makeImageData(5_000, mime);
  const r = await commitWrites("userF", uploadBatch("userF", `f_${mime}`, data, usedF + 5_000, countF + 1, "create", undefined, "savings", `image/${mime}`));
  assert.equal(r.status, 200, `T19 valid ${mime} accepted: ${r.text}`);
  usedF += 5_000;
  countF += 1;
}
const textBytes = Buffer.alloc(300, ".");
textBytes.write("plain text, not an image at all");
const riffWave = Buffer.alloc(300, 0);
riffWave.write("RIFF\0\0\0\0WAVEfmt ", "latin1");
for (const [label, data, mime] of [
  ["text labelled PNG", textBytes.toString("base64"), "image/png"],
  ["text labelled JPEG", textBytes.toString("base64"), "image/jpeg"],
  ["PNG content labelled JPEG", makeImageData(300, "png"), "image/jpeg"],
  ["JPEG content labelled PNG", makeImageData(300, "jpeg"), "image/png"],
  ["GIF content labelled WebP", makeImageData(300, "gif"), "image/webp"],
  ["WebP content labelled GIF", makeImageData(300, "webp"), "image/gif"],
  ["RIFF audio (not WebP) labelled WebP", riffWave.toString("base64"), "image/webp"],
]) {
  const r = await commitWrites("userF", uploadBatch("userF", "f_bad", data, usedF + 300, countF + 1, "create", undefined, "savings", mime));
  assert.equal(r.status, 403, `T19 ${label} must be refused`);
}
// Replacing a valid image with mismatched content is refused too, and the limits still apply.
const t19Replace = await commitWrites("userF", uploadBatch("userF", "f_jpeg", makeImageData(5_000, "png"), usedF, countF, "replace", undefined, "savings", "image/jpeg"));
assert.equal(t19Replace.status, 403, "T19 replacing a JPEG with PNG content still labelled JPEG must be refused");
const t19Big = await commitWrites("userF", uploadBatch("userF", "f_big_png", makeImageData(750_003, "png"), usedF + 750_003, countF + 1, "create", undefined, "savings", "image/png"));
assert.equal(t19Big.status, 403, "T19 a valid PNG over 750,000 bytes is still refused");
console.log("PASS T19: Valid JPEG/PNG/GIF/WebP accepted; non-image content and MIME mismatches refused (403)");
