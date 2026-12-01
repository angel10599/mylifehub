// Exercises src/data/firestoreSync.ts quota transactions (uploadUserFileTx,
// fetchUserFilesAndQuota, deleteUserFileTx) directly against the Auth + Firestore emulators.
import assert from "node:assert/strict";
import { AUTH_PORT, FIRESTORE_PORT, TEST_PROJECT_ID, assertEmulatorOnly, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, registerAppHooks } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();

const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
const { SYNC_URL } = registerAppHooks("./emu-firebase.mjs");

const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, terminate, doc, getDoc, runTransaction, serverTimestamp } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const sync = await import(SYNC_URL);
const { MAX_USER_STORAGE_BYTES, StorageQuotaError, storedDataFingerprint } = await appModule("data/storageQuota.ts");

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
/** A data URL whose image is exactly `bytes` bytes (sizes are counted in actual image bytes). */
function makeBase64(bytes, mime = "jpeg") {
  return `data:image/${mime};base64,` + imagePayload(bytes, mime);
}

function makeClient(name) {
  const app = initializeApp(
    { apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` },
    name,
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://127.0.0.1:${AUTH_PORT}`, { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", FIRESTORE_PORT);
  return { app, auth, db };
}

const A1 = makeClient("quota-A1");
const A2 = makeClient("quota-A2");
const B = makeClient("quota-B");
for (const c of [A1, A2, B]) await warmUp(c.db);

const ua = (await createUserWithEmailAndPassword(A1.auth, "quota-alice@example.com", "password-a")).user;
await signInWithEmailAndPassword(A2.auth, "quota-alice@example.com", "password-a");
await createUserWithEmailAndPassword(B.auth, "quota-bob@example.com", "password-b");

let pass = 0;
let fail = 0;
const failures = [];

async function runTest(label, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    fail += 1;
    failures.push(`${label}: ${err?.message || err}`);
    console.log(`  FAIL  ${label} -> ${err?.code || ""} ${err?.message || err}`);
  }
}

await runTest("uploadUserFileTx seeds 4.5 MB across 7 files and fetchUserFilesAndQuota matches", async () => {
  emu.setDb(A1.db);
  for (let i = 1; i <= 6; i += 1) {
    const res = await sync.uploadUserFileTx(ua.uid, {
      fileId: `img_${i}`,
      name: `Savings ${i}`,
      data: makeBase64(700_000),
      parentKind: "savings",
      parentId: `sav_${i}`,
    });
    assert.equal(res.usedBytes, i * 700_000);
    assert.equal(res.fileCount, i);
  }
  const r7 = await sync.uploadUserFileTx(ua.uid, {
    fileId: "img_7",
    name: "Wish 7",
    data: makeBase64(300_000),
    parentKind: "wishlist",
    parentId: "wish_7",
  });
  assert.equal(r7.usedBytes, 4_500_000);
  assert.equal(r7.fileCount, 7);

  const loaded = await sync.fetchUserFilesAndQuota(ua.uid);
  assert.equal(loaded.usedBytes, 4_500_000);
  assert.equal(loaded.fileCount, 7);
  assert.equal(loaded.limitBytes, MAX_USER_STORAGE_BYTES);
  assert.equal(Object.keys(loaded.files).length, 7);
});

await runTest("concurrent uploadUserFileTx calls near 5 MiB allow one and reject the second", async () => {
  emu.setDb(A1.db);
  const p1 = sync.uploadUserFileTx(ua.uid, {
    fileId: "race_a",
    name: "Race A",
    data: makeBase64(600_000),
    parentKind: "goals",
    parentId: "g_race_a",
  });
  emu.setDb(A2.db);
  const p2 = sync.uploadUserFileTx(ua.uid, {
    fileId: "race_b",
    name: "Race B",
    data: makeBase64(600_000),
    parentKind: "goals",
    parentId: "g_race_b",
  });

  const settled = await Promise.allSettled([p1, p2]);
  const fulfilled = settled.filter((r) => r.status === "fulfilled");
  const rejected = settled.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1, `Expected 1 winner, got ${fulfilled.length}`);
  assert.equal(rejected.length, 1, `Expected 1 loser, got ${rejected.length}`);
  const reason = rejected[0].reason;
  const rejectedCorrectly =
    (reason instanceof StorageQuotaError && reason.code === "quota-exceeded") ||
    reason?.code === "permission-denied";
  assert.ok(rejectedCorrectly, `Unexpected concurrent rejection reason: ${reason?.code || reason}`);

  // Retrying the loser after the winner committed deterministically hits client-side StorageQuotaError
  emu.setDb(A2.db);
  await assert.rejects(
    () =>
      sync.uploadUserFileTx(ua.uid, {
        fileId: "race_retry",
        name: "Race retry",
        data: makeBase64(600_000),
        parentKind: "goals",
        parentId: "g_race_retry",
      }),
    (err) => err instanceof StorageQuotaError && err.code === "quota-exceeded",
  );

  emu.setDb(A1.db);
  const after = await sync.fetchUserFilesAndQuota(ua.uid);
  assert.equal(after.usedBytes, 5_100_000);
  assert.equal(after.fileCount, 8);
});

await runTest("in-place replacement updates delta near 5 MiB and blocks over-quota replace", async () => {
  emu.setDb(A1.db);
  // img_1 is 700,000; current used is 5,100,000 -> replacing img_1 with 500,000 brings used to 4,900,000
  const shrunk = await sync.uploadUserFileTx(ua.uid, {
    fileId: "img_1",
    name: "Savings 1 updated",
    data: makeBase64(500_000, "png"),
    parentKind: "savings",
    parentId: "sav_1",
  });
  assert.equal(shrunk.usedBytes, 4_900_000);
  assert.equal(shrunk.fileCount, 8);

  // Replacing img_7 (300,000) with 750,000 would need 5,350,000 > 5,242,880 -> quota-exceeded
  await assert.rejects(
    async () =>
      sync.uploadUserFileTx(ua.uid, {
        fileId: "img_7",
        name: "Too big replace",
        data: makeBase64(750_000),
        parentKind: "wishlist",
        parentId: "wish_7",
      }),
    (err) => err instanceof StorageQuotaError && err.code === "quota-exceeded",
  );
});

await runTest("deleteUserFileTx frees exact space and subsequent upload succeeds", async () => {
  emu.setDb(A1.db);
  const del = await sync.deleteUserFileTx(ua.uid, "img_2");
  assert.equal(del.deleted, true);
  assert.equal(del.usedBytes, 4_200_000);
  assert.equal(del.fileCount, 7);

  const up = await sync.uploadUserFileTx(ua.uid, {
    fileId: "img_reused",
    name: "After delete",
    data: makeBase64(600_000),
    parentKind: "goals",
    parentId: "g_after",
  });
  assert.equal(up.usedBytes, 4_800_000);
  assert.equal(up.fileCount, 8);
});

await runTest("two devices uploading at the same moment with room to spare both succeed", async () => {
  emu.setDb(A1.db);
  const before = await sync.fetchUserFilesAndQuota(ua.uid);
  // Free some room first so both fit.
  await sync.deleteUserFileTx(ua.uid, "img_3");
  await sync.deleteUserFileTx(ua.uid, "img_4");
  const base = await sync.fetchUserFilesAndQuota(ua.uid);
  const runs = [];
  for (let round = 0; round < 3; round += 1) {
    emu.setDb(A1.db);
    const a = sync.uploadUserFileTx(ua.uid, { fileId: `par_a_${round}`, name: "A", data: makeBase64(100_000 + round), parentKind: "goals", parentId: "pa" });
    emu.setDb(A2.db);
    const b = sync.uploadUserFileTx(ua.uid, { fileId: `par_b_${round}`, name: "B", data: makeBase64(120_000 + round), parentKind: "goals", parentId: "pb" });
    runs.push(...(await Promise.allSettled([a, b])));
  }
  const rejected = runs.filter((r) => r.status === "rejected");
  assert.equal(rejected.length, 0, `simultaneous uploads failed: ${rejected.map((r) => r.reason?.code || r.reason?.message).join(", ")}`);
  emu.setDb(A1.db);
  const after = await sync.fetchUserFilesAndQuota(ua.uid);
  const added = [0, 1, 2].reduce((k, r) => k + 100_000 + r + 120_000 + r, 0);
  assert.equal(after.usedBytes, base.usedBytes + added);
  assert.equal(after.usedBytes, after.actualBytes);
  assert.equal(after.fileCount, after.actualCount);
  void before;
});

await runTest("cross-user isolation blocks Bob from reading, uploading, or deleting Alice files", async () => {
  emu.setDb(B.db);
  await assert.rejects(
    () => sync.fetchUserFilesAndQuota(ua.uid),
    (err) => err?.code === "permission-denied",
  );
  await assert.rejects(
    () =>
      sync.uploadUserFileTx(ua.uid, {
        fileId: "img_intruder",
        name: "Intruder",
        data: makeBase64(10_000),
        parentKind: "savings",
        parentId: "sav_x",
      }),
    (err) => err?.code === "permission-denied",
  );
  await assert.rejects(
    () => sync.deleteUserFileTx(ua.uid, "img_1"),
    (err) => err?.code === "permission-denied",
  );
});

await runTest("image content must match its type: the app refuses mismatches, and so do the rules", async () => {
  emu.setDb(A1.db);
  const before = await sync.fetchUserFilesAndQuota(ua.uid);
  const pngAsJpeg = makeBase64(5_000, "png").replace("data:image/png;", "data:image/jpeg;");
  const textAsPng = "data:image/png;base64," + Buffer.from("plain text, not an image".padEnd(300, ".")).toString("base64");
  for (const data of [pngAsJpeg, textAsPng]) {
    await assert.rejects(
      () => sync.uploadUserFileTx(ua.uid, { fileId: "img_mismatch", name: "Bad", data, parentKind: "goals", parentId: "g_bad" }),
      (err) => err instanceof StorageQuotaError && err.code === "invalid-file",
    );
  }
  // A client that skips the app's check (same transaction shape, correct counter) is refused by the rules.
  const payload = makeBase64(5_000, "png").split(",")[1];
  await assert.rejects(
    () =>
      runTransaction(A1.db, async (tx) => {
        const storageRef = doc(A1.db, "users", ua.uid, "appData", "storage");
        const cur = (await tx.get(storageRef)).data();
        tx.set(doc(A1.db, "users", ua.uid, "files", "img_mismatch"), {
          id: "img_mismatch", uid: ua.uid, name: "Bad", mimeType: "image/jpeg", data: payload, sizeBytes: 5_000,
          parentKind: "goals", parentId: "g_bad", createdAt: new Date().toISOString(), syncedAt: serverTimestamp(),
        });
        tx.set(storageRef, {
          uid: ua.uid, usedBytes: cur.usedBytes + 5_000, limitBytes: MAX_USER_STORAGE_BYTES, fileCount: cur.fileCount + 1,
          lastOp: "create", lastFileId: "img_mismatch", updatedAt: serverTimestamp(),
        });
      }),
    (err) => err?.code === "permission-denied",
  );
  // Every valid type is accepted.
  for (const mime of ["jpeg", "png", "gif", "webp"]) {
    const res = await sync.uploadUserFileTx(ua.uid, { fileId: `img_type_${mime}`, name: mime, data: makeBase64(2_000, mime), parentKind: "goals", parentId: `g_${mime}` });
    assert.equal(res.file.mimeType, `image/${mime}`);
  }
  const after = await sync.fetchUserFilesAndQuota(ua.uid);
  assert.equal((await getDoc(doc(A1.db, "users", ua.uid, "files", "img_mismatch"))).exists(), false);
  assert.equal(after.usedBytes, before.usedBytes + 8_000);
  assert.equal(after.usedBytes, after.actualBytes);
});

await runTest("deleteUserFileTx with a fingerprint deletes only the content it was asked to delete", async () => {
  emu.setDb(A1.db);
  const first = makeBase64(4_000, "png");
  await sync.uploadUserFileTx(ua.uid, { fileId: "img_fp", name: "fp", data: first, parentKind: "goals", parentId: "g_fp" });
  const before = await sync.fetchUserFilesAndQuota(ua.uid);
  const fpFirst = storedDataFingerprint(before.files.img_fp.data);
  // Another device replaces it in place with different content.
  emu.setDb(A2.db);
  await sync.uploadUserFileTx(ua.uid, { fileId: "img_fp", name: "fp2", data: makeBase64(4_500, "gif"), parentKind: "goals", parentId: "g_fp" });
  emu.setDb(A1.db);
  const mid = await sync.fetchUserFilesAndQuota(ua.uid);
  const stale = await sync.deleteUserFileTx(ua.uid, "img_fp", fpFirst);
  assert.equal(stale.deleted, false);
  assert.equal(stale.changed, true);
  const after = await sync.fetchUserFilesAndQuota(ua.uid);
  assert.ok(after.files.img_fp, "replaced file must be kept");
  assert.equal(after.usedBytes, mid.usedBytes);
  const current = await sync.deleteUserFileTx(ua.uid, "img_fp", storedDataFingerprint(after.files.img_fp.data));
  assert.equal(current.deleted, true);
  const end = await sync.fetchUserFilesAndQuota(ua.uid);
  assert.equal(end.usedBytes, mid.usedBytes - 4_500);
  assert.equal(end.usedBytes, end.actualBytes);
  assert.ok(typeof before.latestWriteMs === "number" && end.latestWriteMs >= before.latestWriteMs, "latest server write time reported");
});

for (const c of [A1, A2, B]) await terminate(c.db);
console.log(`\nSDK Storage Quota Emulator Results: ${pass} passed, ${fail} failed`);
if (failures.length) console.error(failures.join("\n"));
process.exit(fail ? 1 : 0);
