// Emulator tests for the image storage lifecycle, run against the app's real store
// (src/data/store.ts) and sync code: uploads, in-place replacement, removal, record deletion,
// Clear All, export/import (with and without room for both image sets), interrupted operations,
// offline recovery, orphan cleanup, counter reconciliation, migration resume and concurrency.
// Bad data that the rules would refuse is seeded through the emulator's admin access
// ("Authorization: Bearer owner"), which exists only on the local emulator.
// Run: npm run test:emulator (inside `firebase emulators:exec`).
import { readFileSync } from "node:fs";
import { assertEmulatorOnly, TEST_PROJECT_ID, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, installBrowserGlobals, registerAppHooks, SAMPLE_STATE_PATH } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
registerAppHooks("./emu-firebase.mjs");

const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, updateProfile } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, collection, terminate, disableNetwork, enableNetwork } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
const storage = installBrowserGlobals();
const store = await appModule("data/store.ts");
const sync = await appModule("data/firestoreSync.ts");
const onboarding = await appModule("data/onboarding.ts");
const quota = await appModule("data/storageQuota.ts");

const sample = JSON.parse(readFileSync(SAMPLE_STATE_PATH, "utf8"));
const FS = process.env.FIRESTORE_EMULATOR_HOST;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
async function check(label, fn) {
  try {
    const r = await fn();
    if (r === false) throw new Error("check returned false");
    pass++; console.log(`  PASS  ${label}${typeof r === "string" ? ` (${r})` : ""}`);
  } catch (e) {
    fail++; failures.push(label); console.log(`  FAIL  ${label} → ${(e.code || "") + " " + (e.message || "").split("\n")[0].slice(0, 240)}`);
  }
}

// ---- helpers --------------------------------------------------------
/** A data URL whose image is exactly `bytes` bytes; `seed` makes the content distinct. */
function img(bytes, seed = "A") {
  const r = bytes % 3;
  return "data:image/jpeg;base64," + seed.repeat(Math.floor(bytes / 3) * 4) + (r === 1 ? "AA==" : r === 2 ? "AAA=" : "");
}
let n = 0;
async function account(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, `${name}-${++n}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  await warmUp(db);
  const user = (await createUserWithEmailAndPassword(auth, `${name}@example.com`, `pw-${name}-123`)).user;
  await updateProfile(user, { displayName: name });
  return { name, app, auth, db, user, uid: user.uid };
}
const answers = () => ({
  ...onboarding.createInitialOnboardingProfile("USD"),
  primaryGoal: "savings", monthlyIncome: 3000, incomeStatus: "entered", monthlyBudget: 1200, budgetStatus: "entered",
  currency: "USD", trackedActivities: ["savings-goals"], reminderPrefs: [], currentStep: 4, status: "completed", completed: true, completedAt: new Date().toISOString(),
});
async function signIn(acc) {
  emu.setDb(acc.db);
  const r = await store.bindAuthenticatedUser(acc.user);
  if (!r.workspaceReady) await store.initializeNewWorkspace(acc.user, answers());
}
async function reSignIn(acc) {
  await store.clearAuthenticatedSession();
  emu.setDb(acc.db);
  await store.bindAuthenticatedUser(acc.user);
}
async function cloudFiles(acc) {
  const snap = await getDocs(collection(acc.db, "users", acc.uid, "files"));
  return Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
}
async function ledger(acc) {
  const s = await getDoc(doc(acc.db, "users", acc.uid, "appData", "storage"));
  return s.exists() ? s.data() : null;
}
async function cloudRecords(acc, col) {
  return (await getDocs(collection(acc.db, "users", acc.uid, col))).docs.map((d) => d.data());
}
/** Cloud invariant: the counter equals the files' total, and no record points at a missing file. */
async function consistent(acc) {
  const files = await cloudFiles(acc);
  const l = await ledger(acc);
  const total = Object.values(files).reduce((k, f) => k + f.sizeBytes, 0);
  if ((l?.usedBytes ?? 0) !== total || (l?.fileCount ?? 0) !== Object.keys(files).length) {
    throw new Error(`counter ${l?.usedBytes}/${l?.fileCount} ≠ files ${total}/${Object.keys(files).length}`);
  }
  for (const col of ["savings", "wishlist", "goals"]) {
    for (const r of await cloudRecords(acc, col)) {
      const id = quota.fileIdFromRef(r.image);
      if (id && !files[id]) throw new Error(`${col}/${r.id} points at missing file ${id}`);
    }
  }
  return `${Object.keys(files).length} files, ${total} B`;
}
const goal = (id, extra = {}) => ({ ...sample.savings[0], id, name: `Goal ${id}`, history: [], achieved: false, createdAt: new Date().toISOString(), image: undefined, ...extra });
/** Saves an item with an image the way the editors do: upload on submit, then save the record. */
async function saveGoalWithImage(id, data, prev) {
  const ref = await store.saveItemImage({ parentKind: "savings", parentId: id, prevImage: prev?.image, nextImage: data, label: `Goal ${id}` });
  const item = goal(id, { ...(prev ?? {}), image: ref });
  store.upsert("savings", item);
  return item;
}
const findGoal = (id) => store.getState().savings.find((g) => g.id === id);
const settle = async () => {
  await store.flushCloudSync();
  return store.processCleanupQueue();
};
const admin = { Authorization: "Bearer owner", "Content-Type": "application/json" };
async function adminPatch(path, fields) {
  const mask = Object.keys(fields).map((f) => `updateMask.fieldPaths=${f}`).join("&");
  const res = await fetch(`http://${FS}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents/${path}?${mask}`, { method: "PATCH", headers: admin, body: JSON.stringify({ fields }) });
  if (!res.ok) throw new Error(`admin patch ${path}: ${res.status} ${await res.text()}`);
}
const queueOf = (acc) => JSON.parse(storage.getItem(`mylifehub:file-cleanup:${acc.uid}`) ?? "[]");

// =====================================================================
console.log("\n[L1] Upload: actual image bytes counted, payload stored without the data: prefix");
const A = await account("lena");
await signIn(A);
let g1;
await check("upload a 100,000-byte image with a new savings goal", async () => {
  g1 = await saveGoalWithImage("g1", img(100_000));
  return quota.isFileRef(g1.image);
});
await check("cloud file: sizeBytes = 100,000 actual bytes; data is the bare base64 payload", async () => {
  await settle();
  const f = (await cloudFiles(A))[quota.fileIdFromRef(g1.image)];
  return f.sizeBytes === 100_000 && !f.data.startsWith("data:") && f.data.length === 133_336 && f.mimeType === "image/jpeg";
});
await check("counter: 100,000 B, 1 file; the UI shows the same actual usage", async () => {
  const l = await ledger(A);
  const q = store.getStorageState().quota;
  return l.usedBytes === 100_000 && l.fileCount === 1 && q.actualBytes === 100_000 && q.usedBytes === 100_000;
});
await check("the image displays exactly as uploaded", () => store.resolveImageSrc(findGoal("g1").image) === img(100_000));
await check("cloud consistent", () => consistent(A));

console.log("\n[L2] Replacement in place, and a failed replacement");
await check("replacing with a 50,000-byte image keeps the same file and frees the difference", async () => {
  const before = findGoal("g1").image;
  const after = await saveGoalWithImage("g1", img(50_000, "B"), findGoal("g1"));
  await settle();
  const l = await ledger(A);
  return after.image === before && l.usedBytes === 50_000 && l.fileCount === 1 && l.lastOp === "replace";
});
await check("a replacement that doesn't fit is refused and changes nothing", async () => {
  await saveGoalWithImage("g_big1", img(750_000, "C"));
  await saveGoalWithImage("g_big2", img(750_000, "D"));
  await saveGoalWithImage("g_big3", img(750_000, "E"));
  await saveGoalWithImage("g_big4", img(750_000, "F"));
  await saveGoalWithImage("g_big5", img(750_000, "G"));
  await saveGoalWithImage("g_big6", img(750_000, "H")); // 4,550,000 B used
  let refused = false;
  try {
    await store.saveItemImage({ parentKind: "savings", parentId: "g1", prevImage: findGoal("g1").image, nextImage: img(750_000, "I"), label: "x" });
  } catch (e) {
    refused = e instanceof quota.StorageQuotaError && e.code === "quota-exceeded";
  }
  await settle();
  const f = (await cloudFiles(A))[quota.fileIdFromRef(findGoal("g1").image)];
  return refused && f.sizeBytes === 50_000 && store.resolveImageSrc(findGoal("g1").image) === img(50_000, "B");
});
await check("cloud consistent", () => consistent(A));

console.log("\n[L3] Image replaced by a link, image removed, record deleted");
await check("switching an image to a web link deletes its file once the record is saved", async () => {
  const fileId = quota.fileIdFromRef(findGoal("g_big1").image);
  const v = await store.saveItemImage({ parentKind: "savings", parentId: "g_big1", prevImage: findGoal("g_big1").image, nextImage: "https://example.com/p.jpg", label: "x" });
  store.upsert("savings", { ...findGoal("g_big1"), image: v });
  await settle();
  return !(await cloudFiles(A))[fileId] && findGoal("g_big1").image === "https://example.com/p.jpg";
});
await check("removing an image deletes its file", async () => {
  const fileId = quota.fileIdFromRef(findGoal("g_big2").image);
  const v = await store.saveItemImage({ parentKind: "savings", parentId: "g_big2", prevImage: findGoal("g_big2").image, nextImage: undefined, label: "x" });
  store.upsert("savings", { ...findGoal("g_big2"), image: v });
  await settle();
  return !(await cloudFiles(A))[fileId];
});
await check("an editor that stops before saving the record keeps the old image (nothing deleted)", async () => {
  const fileId = quota.fileIdFromRef(findGoal("g_big3").image);
  await store.saveItemImage({ parentKind: "savings", parentId: "g_big3", prevImage: findGoal("g_big3").image, nextImage: undefined, label: "x" });
  // (no upsert: e.g. validation failed after the image step)
  await settle();
  return Boolean((await cloudFiles(A))[fileId]) && queueOf(A).length === 0;
});
await check("deleting a record deletes its image after the deletion reached the cloud", async () => {
  const fileId = quota.fileIdFromRef(findGoal("g_big3").image);
  store.remove("savings", "g_big3");
  await settle();
  return !(await cloudFiles(A))[fileId] && !(await cloudRecords(A, "savings")).some((r) => r.id === "g_big3");
});
await check("cloud consistent", () => consistent(A));

console.log("\n[L4] Record deletion while offline, then recovery");
await check("offline: the record is deleted locally, its file is kept and queued", async () => {
  const fileId = quota.fileIdFromRef(findGoal("g_big4").image);
  await disableNetwork(A.db);
  store.remove("savings", "g_big4");
  const r = await store.processCleanupQueue(); // waits up to 20 s for the cloud, then gives up
  return r.remaining === 1 && queueOf(A).some((e) => e.id === fileId) && !findGoal("g_big4");
});
await check("the queue survives a reload (kept in localStorage)", () => queueOf(A).length === 1);
await check("back online: the deletion syncs first, then the file is deleted", async () => {
  await enableNetwork(A.db);
  const r = await settle();
  return r.remaining === 0 && queueOf(A).length === 0;
});
await check("cloud consistent", () => consistent(A));

console.log("\n[L5] Uploads whose record never got saved");
await check("upload succeeded but the record was never saved (crash): cleaned after the grace period", async () => {
  const ref = await store.saveItemImage({ parentKind: "savings", parentId: "g_crash", nextImage: img(20_000, "J"), label: "crash" });
  const fileId = quota.fileIdFromRef(ref);
  await reSignIn(A); // the next session: the in-memory protection is gone, the queue entry remains
  const fresh = await store.processCleanupQueue();
  const keptDuringGrace = Boolean((await cloudFiles(A))[fileId]) && fresh.remaining >= 1;
  // 11 minutes later:
  const q = queueOf(A).map((e) => (e.id === fileId ? { ...e, at: e.at - 11 * 60 * 1000 } : e));
  storage.setItem(`mylifehub:file-cleanup:${A.uid}`, JSON.stringify(q));
  await store.processCleanupQueue();
  return keptDuringGrace && !(await cloudFiles(A))[fileId];
});
await check("upload attempted while offline: refused, nothing stored, nothing left queued once online", async () => {
  // disableNetwork() doesn't stop transactions (they bypass the paused streams), so the upload is
  // pointed at a client whose server can't be reached at all.
  const before = await ledger(A);
  const deadApp = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID }, `dead-${++n}`);
  const dead = getFirestore(deadApp);
  connectFirestoreEmulator(dead, "127.0.0.1", 9); // nothing listens on port 9
  emu.setDb(dead);
  let failed = false;
  try {
    await store.saveItemImage({ parentKind: "savings", parentId: "g_off", nextImage: img(10_000, "K"), label: "offline" });
  } catch {
    failed = true;
  }
  emu.setDb(A.db);
  await terminate(dead);
  await settle();
  const after = await ledger(A);
  return failed && after.usedBytes === before.usedBytes && queueOf(A).length === 0;
});
await check("cloud consistent", () => consistent(A));

console.log("\n[L6] Cleanup racing a new upload (concurrent operations)");
await check("a cleanup running during an upload never deletes the new file", async () => {
  const p = store.saveItemImage({ parentKind: "savings", parentId: "g_race", nextImage: img(30_000, "L"), label: "race" });
  const sweeping = store.sweepUnlinkedFiles(0); // most aggressive sweep, concurrently
  const ref = await p;
  await sweeping;
  await store.sweepUnlinkedFiles(0); // again, before the record is saved
  store.upsert("savings", goal("g_race", { image: ref }));
  await settle();
  return Boolean((await cloudFiles(A))[quota.fileIdFromRef(ref)]);
});
await check("cloud consistent", () => consistent(A));

console.log("\n[L7] Export and import");
let backup;
await check("export embeds every image as a data URL (no file: references)", () => {
  backup = store.exportData();
  const parsed = JSON.parse(backup);
  const images = parsed.savings.map((g) => g.image).filter(Boolean);
  return images.length > 0 && images.every((v) => !v.startsWith("file:")) && images.some((v) => v.startsWith("data:image/"));
});
await check("import with room for both image sets: new images uploaded first, old ones deleted after", async () => {
  const parsed = JSON.parse(backup);
  const expected = parsed.savings.filter((g) => quota.isBase64Image(g.image)).reduce((k, g) => k + quota.imageBytes(g.image), 0);
  const oldIds = Object.keys(await cloudFiles(A));
  const err = await store.importData(backup);
  if (err) throw new Error(err);
  await settle();
  const files = await cloudFiles(A);
  const l = await ledger(A);
  return l.usedBytes === expected && oldIds.every((id) => !files[id]) && Object.keys(files).length === parsed.savings.filter((g) => quota.isBase64Image(g.image)).length;
});
await check("…every imported image displays exactly as exported", () => {
  const parsed = JSON.parse(backup);
  return parsed.savings.filter((g) => quota.isBase64Image(g.image)).every((g) => store.resolveImageSrc(findGoal(g.id)?.image) === g.image);
});
await check("cloud consistent", () => consistent(A));

await check("import without room for both sets (4.4 MB in use, 3 MB backup): records first, then images", async () => {
  // Make the account hold ~4.4 MB, and a 3 MB backup from another state.
  const bk = JSON.parse(backup);
  bk.savings = [0, 1, 2, 3].map((i) => goal(`imp${i}`, { image: img(750_000, "MNOP"[i]) }));
  const bigBackup = JSON.stringify(bk);
  for (const i of [1, 2]) await saveGoalWithImage(`fill${i}`, img(750_000, "QR"[i - 1]));
  await settle();
  const usedBefore = (await ledger(A)).usedBytes;
  if (usedBefore + 3_000_000 <= quota.MAX_USER_STORAGE_BYTES) throw new Error(`setup: only ${usedBefore} B in use`);
  const err = await store.importData(bigBackup);
  if (err) throw new Error(err);
  await settle();
  const l = await ledger(A);
  return l.usedBytes === 3_000_000 && l.fileCount === 4 && bk.savings.every((g) => store.resolveImageSrc(findGoal(g.id)?.image) === g.image);
});
await check("cloud consistent", () => consistent(A));

await check("an import whose upload fails part-way changes nothing and leaves no files behind", async () => {
  // The second image belongs to a record whose id is too long for the cloud (parentId is limited to
  // 128 characters), so its upload is refused after the first image was already uploaded.
  const stateBefore = JSON.stringify(store.getState().savings);
  const filesBefore = Object.keys(await cloudFiles(A)).sort().join();
  const usedBefore = (await ledger(A)).usedBytes;
  const bk = JSON.parse(backup);
  bk.savings = [goal("x1", { image: img(300_000, "S") }), goal("x".repeat(150), { image: img(300_000, "T") }), goal("x3", { image: img(300_000, "j") })];
  const err = await store.importData(JSON.stringify(bk));
  await settle();
  if (typeof err !== "string" || !err.includes("nothing was changed")) throw new Error(`import result: ${err}`);
  const filesAfter = Object.keys(await cloudFiles(A)).sort().join();
  return JSON.stringify(store.getState().savings) === stateBefore && filesAfter === filesBefore && (await ledger(A)).usedBytes === usedBefore;
});
await check("cloud consistent after the failed import", () => consistent(A));

await check("a backup whose images exceed 5 MiB is refused before anything changes", async () => {
  const bk = JSON.parse(backup);
  bk.savings = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => goal(`over${i}`, { image: img(700_000, "VWXYZabc"[i]) }));
  const before = JSON.stringify(store.getState().savings);
  const err = await store.importData(JSON.stringify(bk));
  return typeof err === "string" && err.includes("exceeds") && JSON.stringify(store.getState().savings) === before;
});

console.log("\n[L8] Clear All");
await check("Clear All: records cleared in the cloud first, then every image deleted (also files from another device)", async () => {
  // A file uploaded from another device after this session loaded (the store doesn't know it).
  await sync.uploadUserFileTx(A.uid, { fileId: "other_device", name: "other", data: img(20_000, "U"), parentKind: "savings", parentId: "elsewhere" });
  if (store.getStorageState().files.other_device) throw new Error("setup: store already knows the file");
  const waiting = await store.clearAllData();
  const l = await ledger(A);
  return waiting === 0 && l.usedBytes === 0 && l.fileCount === 0 && (await cloudRecords(A, "savings")).length === 0;
});
await check("cloud consistent", () => consistent(A));
await check("Clear All while offline: records cleared, images wait in the queue, finished once online", async () => {
  await saveGoalWithImage("c1", img(40_000, "d"));
  await saveGoalWithImage("c2", img(40_000, "e"));
  await settle();
  await disableNetwork(A.db);
  const waiting = await store.clearAllData();
  const queuedWhileOffline = queueOf(A).length;
  await enableNetwork(A.db);
  const r = await settle();
  const l = await ledger(A);
  return waiting >= 2 && queuedWhileOffline >= 2 && r.remaining === 0 && l.usedBytes === 0 && l.fileCount === 0 && store.getState().savings.length === 0;
});
await check("cloud consistent", () => consistent(A));

console.log("\n[L9] Counter reconciliation (data written before the fix)");
const R = await account("rhea");
await signIn(R);
await check("a counter below the real total is raised to it at sign-in, and big files can be deleted again", async () => {
  const a = await saveGoalWithImage("r1", img(600_000, "f"));
  await saveGoalWithImage("r2", img(10_000, "g"));
  await settle();
  // Simulate the old bypass: counter says 20,000 B although 610,000 B are stored.
  await adminPatch(`users/${R.uid}/appData/storage`, { usedBytes: { integerValue: "20000" } });
  await reSignIn(R);
  const l = await ledger(R);
  const raised = l.usedBytes === 610_000 && l.lastOp === "reconcile";
  store.remove("savings", "r1");
  await settle();
  const after = await ledger(R);
  return raised && after.usedBytes === 10_000 && !(await cloudFiles(R))[quota.fileIdFromRef(a.image)];
});
await check("cloud consistent", () => consistent(R));

console.log("\n[L10] Unlinked files: kept for 24 hours, then removed automatically");
await check("an unlinked file uploaded just now is kept by the automatic and the manual cleanup", async () => {
  emu.setDb(R.db);
  await sync.uploadUserFileTx(R.uid, { fileId: "lonely", name: "lonely", data: img(5_000, "h"), parentKind: "savings", parentId: "nowhere" });
  await reSignIn(R);
  await sleep(2500); // the automatic sweep after sign-in
  await store.sweepUnlinkedFiles(quota.MANUAL_CLEANUP_GRACE_MS);
  return Boolean((await cloudFiles(R)).lonely);
});
await check("…the same file, last written 25 hours ago, is removed at the next sign-in", async () => {
  const old = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  await adminPatch(`users/${R.uid}/files/lonely`, { syncedAt: { timestampValue: old } });
  await reSignIn(R);
  await sleep(3000);
  await store.processCleanupQueue();
  return !(await cloudFiles(R)).lonely;
});
await check("cloud consistent", () => consistent(R));

console.log("\n[L11] Older inline images: moved into storage once, an interrupted move is resumed");
await check("an inline image on a record is moved into a file at sign-in", async () => {
  store.upsert("savings", goal("legacy1"));
  await settle();
  await adminPatch(`users/${R.uid}/savings/legacy1`, { image: { stringValue: img(8_000, "i") } });
  await reSignIn(R);
  await settle();
  const g = findGoal("legacy1");
  const id = quota.fileIdFromRef(g?.image);
  const rec = (await cloudRecords(R, "savings")).find((r) => r.id === "legacy1");
  return Boolean(id) && id.startsWith("mig_") && (await cloudFiles(R))[id]?.sizeBytes === 8_000 && rec.image === g.image;
});
await check("if the record update was lost, the next sign-in reuses that file (no duplicate)", async () => {
  const countBefore = (await ledger(R)).fileCount;
  await adminPatch(`users/${R.uid}/savings/legacy1`, { image: { stringValue: img(8_000, "i") } });
  await reSignIn(R);
  await settle();
  const l = await ledger(R);
  return l.fileCount === countBefore && quota.isFileRef(findGoal("legacy1")?.image);
});
await check("cloud consistent", () => consistent(R));

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
await store.clearAuthenticatedSession().catch(() => {});
for (const acc of [A, R]) await terminate(acc.db).catch(() => {});
process.exit(fail ? 1 : 0);
