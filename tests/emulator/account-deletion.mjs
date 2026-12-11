// Emulator tests for permanent account deletion on the Spark (free) plan: no server code. The app's
// own client module (src/data/accountDeletion.ts) deletes the account under the rules in
// firestore.rules ("Account deletion"). Auth and Firestore emulators only; no Functions emulator.
// Run: npm run test:emulator.
import { readFileSync } from "node:fs";
import { assertEmulatorOnly, TEST_PROJECT_ID, waitForEmulators, warmUp } from "../support/emulator.mjs";
import { appModule, installBrowserGlobals, registerAppHooks, SAMPLE_STATE_PATH } from "../support/hooks.mjs";

assertEmulatorOnly();
await waitForEmulators();
const EMU_FB_URL = new URL("../support/emu-firebase.mjs", import.meta.url).href;
registerAppHooks("./emu-firebase.mjs");

const { initializeApp } = await import("firebase/app");
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = await import("firebase/auth");
const { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, deleteDoc, updateDoc, collection, getDocs, serverTimestamp, terminate } = await import("firebase/firestore");
const emu = await import(EMU_FB_URL);
installBrowserGlobals();
const store = await appModule("data/store.ts");
const sync = await appModule("data/firestoreSync.ts");
const onboarding = await appModule("data/onboarding.ts");
const deletion = await appModule("data/accountDeletion.ts");

const sample = JSON.parse(readFileSync(SAMPLE_STATE_PATH, "utf8"));
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const FS = `http://${FS_HOST}/v1/projects/${TEST_PROJECT_ID}/databases/(default)/documents`;
const AUTH = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const owner = { Authorization: "Bearer owner", "Content-Type": "application/json" };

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
const jpeg = (bytes, seed) => {
  const b = Buffer.alloc(bytes, seed.charCodeAt(0));
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b);
  return "data:image/jpeg;base64," + b.toString("base64");
};
let n = 0;
function client(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId: TEST_PROJECT_ID, authDomain: `${TEST_PROJECT_ID}.firebaseapp.com` }, `${name}-${++n}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, AUTH, { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8085);
  return { app, auth, db };
}
const answers = () => ({ ...onboarding.createInitialOnboardingProfile("USD"), currentStep: 4, status: "completed", completed: true, completedAt: new Date().toISOString(), currency: "USD" });

/** A full account, created through the app's own code: profile, onboarding, workspace, every record type, images. */
async function fullAccount(name) {
  const c = client(name);
  await warmUp(c.db);
  const email = `${name}@example.com`, password = `pw-${name}-123`;
  const user = (await createUserWithEmailAndPassword(c.auth, email, password)).user;
  emu.setDb(c.db);
  const r = await store.bindAuthenticatedUser(user);
  if (!r.workspaceReady) await store.initializeNewWorkspace(user, answers());
  await store.clearAuthenticatedSession();
  // Written with the app closed: an open app turns reminders into tasks as they arrive, and these
  // reminder documents (as an older version of the app leaves them) must be deleted with the account too
  await sync.writeFullWorkspace(user.uid, { ...sample, settings: { ...sample.settings, name } }, false, { includeWorkspace: false });
  await sync.uploadUserFileTx(user.uid, { fileId: `${name}_img1`, name: "one", data: jpeg(20_000, "a"), parentKind: "savings", parentId: sample.savings[0].id });
  await sync.uploadUserFileTx(user.uid, { fileId: `${name}_img2`, name: "two", data: jpeg(10_000, "b"), parentKind: "wishlist", parentId: sample.wishlist[0].id });
  return { ...c, user, uid: user.uid, email, password };
}
/** Every document under users/{uid}, with its fields (emulator admin access). */
async function snapshot(uid) {
  const out = {};
  const self = await (await fetch(`${FS}/users/${uid}`, { headers: owner })).json();
  if (self.fields) out[`users/${uid}`] = JSON.stringify(self.fields);
  const walk = async (parent) => {
    const r = await (await fetch(`${FS}/${parent}:listCollectionIds`, { method: "POST", headers: owner, body: "{}" })).json();
    for (const col of r.collectionIds ?? []) {
      const d = await (await fetch(`${FS}/${parent}/${col}?pageSize=500&showMissing=true`, { headers: owner })).json();
      for (const document of d.documents ?? []) {
        const p = document.name.split("/documents/")[1];
        if (document.fields) out[p] = JSON.stringify(document.fields);
        await walk(p);
      }
    }
  };
  await walk(`users/${uid}`);
  return out;
}
const collectionsOf = (snap) => [...new Set(Object.keys(snap).map((k) => k.split("/")[2] ?? "(profile)"))].sort();
const marker = async (uid) => (await (await fetch(`${FS}/accountDeletions/${uid}`, { headers: owner })).json()).fields ?? null;
async function authUserExists(uid) {
  const res = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${TEST_PROJECT_ID}/accounts:lookup`, { method: "POST", headers: owner, body: JSON.stringify({ localId: [uid] }) });
  if (!res.ok) throw new Error(`auth lookup ${res.status}`);
  return ((await res.json()).users ?? []).some((u) => u.localId === uid);
}
const denied = async (fn) => {
  try {
    await fn();
    return false;
  } catch (e) {
    return e.code === "permission-denied";
  }
};

// Requests as a user with a chosen sign-in time (the emulator accepts unsigned tokens; demo project only).
const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const tokenFor = (uid, authTimeSec) => {
  const now = Math.floor(Date.now() / 1000);
  return `${b64u({ alg: "none", typ: "JWT" })}.${b64u({
    iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`, aud: TEST_PROJECT_ID, auth_time: authTimeSec, user_id: uid, sub: uid,
    iat: now, exp: now + 3600, firebase: { identities: {}, sign_in_provider: "password" },
  })}.`;
};
const docName = (rel) => `projects/${TEST_PROJECT_ID}/databases/(default)/documents/${rel}`;
async function commitAs(token, writes) {
  const res = await fetch(`${FS}:commit`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ writes }) });
  return res.status;
}
/** Creating the deletion record over REST, as the app does (server times), with optional changes. */
const createMarker = (uid, fields = {}, times = ["startedAt", "updatedAt"]) => [{
  update: { name: docName(`accountDeletions/${uid}`), fields: { uid: { stringValue: uid }, status: { stringValue: "deleting-data" }, ...fields } },
  updateTransforms: times.map((fieldPath) => ({ fieldPath, setToServerValue: "REQUEST_TIME" })),
  currentDocument: { exists: false },
}];
const nowSec = () => Math.floor(Date.now() / 1000);

// ---- accounts ---------------------------------------------------------
console.log("[D0] Three full accounts, created through the app's own code");
const A = await fullAccount("delia");
const B = await fullAccount("bruno");
const C = await fullAccount("carla");
const bBefore = await snapshot(B.uid);
await check("the sign-in accounts exist (control for the checks below)", async () =>
  (await authUserExists(A.uid)) && (await authUserExists(B.uid)) && !(await authUserExists("no-such-user-id")));
await check("account A has data in every place the app writes", async () => {
  const snap = await snapshot(A.uid);
  const cols = collectionsOf(snap);
  const need = ["(profile)", "appData", "files", "tasks", "events", "reminders", "savings", "bills", "expenses", "wishlist", "goals", "notes"];
  const missing = need.filter((c) => !cols.includes(c));
  if (missing.length) throw new Error(`missing ${missing.join(", ")}`);
  return `${Object.keys(snap).length} documents in ${cols.length} places`;
});

console.log("\n[D1] Who may start a deletion, and what's protected before one starts");
await check("signed out: can't start one", async () => (await commitAs(null, createMarker(A.uid))) === 403 && !(await marker(A.uid)));
await check("another user can't start one for A", async () =>
  (await denied(() => setDoc(doc(B.db, "accountDeletions", A.uid), { uid: A.uid, status: "deleting-data", startedAt: serverTimestamp(), updatedAt: serverTimestamp() }))) && !(await marker(A.uid)));
await check("A signed in an hour ago: refused (needs a sign-in within 5 minutes)", async () =>
  (await commitAs(tokenFor(A.uid, nowSec() - 3600), createMarker(A.uid))) === 403 && !(await marker(A.uid)));
await check("A signed in 6 minutes ago: refused", async () => (await commitAs(tokenFor(A.uid, nowSec() - 360), createMarker(A.uid))) === 403);
await check("A signed in 2 minutes ago, but a forged record (already 'data-deleted', extra field, or client-set time): refused", async () => {
  const t = tokenFor(A.uid, nowSec() - 120);
  const forgedStatus = await commitAs(t, createMarker(A.uid, { status: { stringValue: "data-deleted" } }));
  const extraField = await commitAs(t, createMarker(A.uid, { note: { stringValue: "x" } }));
  const clientTime = await commitAs(t, createMarker(A.uid, { startedAt: { timestampValue: new Date().toISOString() } }, ["updatedAt"]));
  return forgedStatus === 403 && extraField === 403 && clientTime === 403 && !(await marker(A.uid));
});
await check("before a deletion starts, A can't delete its profile, workspace or storage counter", async () =>
  (await denied(() => deleteDoc(doc(A.db, "users", A.uid)))) &&
  (await denied(() => deleteDoc(doc(A.db, "users", A.uid, "appData", "workspace")))) &&
  (await denied(() => deleteDoc(doc(A.db, "users", A.uid, "appData", "storage")))));
await check("…nor an image file without updating the storage counter (quota protection intact)", () =>
  denied(() => deleteDoc(doc(A.db, "users", A.uid, "files", "delia_img1"))));

console.log("\n[D2] An interrupted deletion (stopped after the first batch)");
const aBefore = await snapshot(A.uid);
emu.setDb(A.db);
await check("the deletion stops part-way: reported as incomplete (never as success)", async () => {
  let batches = 0;
  try {
    await deletion.deleteAccountCompletely(A.user, {
      testAfterBatch: () => {
        if (++batches === 1) throw new Error("simulated interruption");
      },
    });
    return false;
  } catch (e) {
    return e instanceof deletion.AccountDeletionError && e.kind === "incomplete";
  }
});
await check("…A's deletion record exists ('deleting-data'), some data is gone, some is left, the sign-in account remains", async () => {
  const left = Object.keys(await snapshot(A.uid)).length;
  return (await marker(A.uid))?.status?.stringValue === "deleting-data" && left > 0 && left < Object.keys(aBefore).length && (await authUserExists(A.uid))
    ? `${Object.keys(aBefore).length - left} deleted, ${left} left`
    : false;
});
await check("…the account is locked: A can't create or change anything", async () => {
  const create = await denied(() => setDoc(doc(A.db, "users", A.uid, "tasks", "t_again"), { ...sample.tasks[0], id: "t_again", uid: A.uid, syncedAt: serverTimestamp() }));
  const changeProfile = await denied(() => updateDoc(doc(A.db, "users", A.uid), { displayName: "changed" }));
  let upload = false;
  try {
    await sync.uploadUserFileTx(A.uid, { fileId: "after_lock", name: "x", data: jpeg(5_000, "c"), parentKind: "savings", parentId: "s1" });
  } catch (e) {
    upload = e.code === "permission-denied";
  }
  return create && changeProfile && upload;
});
await check("…A can't undo or reset the deletion (record can't be deleted or changed back)", async () =>
  (await denied(() => deleteDoc(doc(A.db, "accountDeletions", A.uid)))) &&
  (await denied(() => updateDoc(doc(A.db, "accountDeletions", A.uid), { status: "cancelled", updatedAt: serverTimestamp() }))) &&
  (await marker(A.uid))?.status?.stringValue === "deleting-data");
await check("…B can't read A's record, nor delete A's data, even while A is being deleted", async () => {
  const taskId = Object.keys(await snapshot(A.uid)).find((k) => k.includes("/goals/"))?.split("/").pop();
  const readMarker = await denied(() => getDoc(doc(B.db, "accountDeletions", A.uid)));
  const del = await denied(() => deleteDoc(doc(B.db, "users", A.uid, "goals", taskId)));
  return readMarker && del && (await snapshot(A.uid))[`users/${A.uid}/goals/${taskId}`] !== undefined;
});
await check("…signing in to A shows 'finish deleting' (AccountDeletionPendingError)", async () => {
  try {
    await store.bindAuthenticatedUser(A.user);
    return false;
  } catch (e) {
    return e instanceof store.AccountDeletionPendingError;
  } finally {
    await store.clearAuthenticatedSession();
  }
});
await check("…finishing the data part doesn't need a fresh sign-in (A, signed in an hour ago, may delete a leftover)", async () => {
  const leftover = Object.keys(await snapshot(A.uid)).find((k) => k.includes("/notes/"));
  const status = await commitAs(tokenFor(A.uid, nowSec() - 3600), [{ delete: docName(leftover) }]);
  return status === 200 && !(await snapshot(A.uid))[leftover];
});
await check("B is completely untouched so far", async () => JSON.stringify(await snapshot(B.uid)) === JSON.stringify(bBefore));

console.log("\n[D3] Resuming: data finished, then interrupted right before removing the sign-in account");
emu.setDb(A.db);
let cleanedUpLocally = false;
await check("resume deletes everything left, verifies it, marks 'data-deleted', runs the local clean-up; sign-in removal fails → incomplete", async () => {
  try {
    await deletion.deleteAccountCompletely(A.user, {
      beforeSignInDeletion: () => { cleanedUpLocally = true; },
      testBeforeSignInDeletion: () => { throw Object.assign(new Error("simulated"), { code: "auth/network-request-failed" }); },
    });
    return false;
  } catch (e) {
    return e instanceof deletion.AccountDeletionError && e.kind === "incomplete" && /data has been deleted/.test(e.message);
  }
});
await check("…no documents left, record says 'data-deleted', local clean-up ran, sign-in account still there", async () =>
  Object.keys(await snapshot(A.uid)).length === 0 && (await marker(A.uid))?.status?.stringValue === "data-deleted" && cleanedUpLocally && (await authUserExists(A.uid)));
await check("an expired sign-in when removing the sign-in account asks to confirm it's you, and says the data is already gone", async () => {
  try {
    await deletion.deleteAccountCompletely(A.user, { testBeforeSignInDeletion: () => { throw Object.assign(new Error("x"), { code: "auth/requires-recent-login" }); } });
    return false;
  } catch (e) {
    return e.kind === "recent-login-required" && /data has been deleted/.test(e.message);
  }
});
await check("resuming once more completes: the sign-in account is deleted", async () => {
  await deletion.deleteAccountCompletely(A.user);
  return !(await authUserExists(A.uid)) && Object.keys(await snapshot(A.uid)).length === 0;
});
await check("…the deletion record stays, without personal data (uid, status, times only)", async () => {
  const keys = Object.keys((await marker(A.uid)) ?? {}).sort();
  return keys.join(",") === "startedAt,status,uid,updatedAt" ? keys.join(", ") : false;
});
await check("…A's still-valid token can't create anything anymore (locked for good)", () =>
  denied(() => setDoc(doc(A.db, "users", A.uid), { uid: A.uid })));
await check("B is completely untouched", async () => JSON.stringify(await snapshot(B.uid)) === JSON.stringify(bBefore) && (await authUserExists(B.uid)));

console.log("\n[D4] A complete deletion in one go (re-authenticated first), with Spark-plan usage");
await check("a wrong password doesn't re-authenticate", async () => {
  try {
    await deletion.reauthenticateForDeletion(C.user, "password", "not-the-password");
    return false;
  } catch (e) {
    return ["auth/invalid-credential", "auth/wrong-password"].includes(e.code);
  }
});
const cBefore = Object.keys(await snapshot(C.uid)).length;
await check("re-authenticate, then delete: resolves only after data and sign-in account are gone", async () => {
  await deletion.reauthenticateForDeletion(C.user, "password", C.password);
  emu.setDb(C.db);
  const steps = [];
  await deletion.deleteAccountCompletely(C.user, { onProgress: (s) => steps.push(s) });
  return steps.join(">") === "starting>deleting-data>verifying>removing-sign-in" && Object.keys(await snapshot(C.uid)).length === 0 && !(await authUserExists(C.uid))
    ? `${cBefore} documents deleted; steps ${steps.join(" → ")}`
    : false;
});
await check("B is still untouched", async () => JSON.stringify(await snapshot(B.uid)) === JSON.stringify(bBefore));

console.log("\n[D5] Signing up again with a deleted account's email");
await check("same email → a new account (new uid) that works normally; the old record doesn't block it", async () => {
  const again = client("carla-again");
  await warmUp(again.db);
  const user = (await createUserWithEmailAndPassword(again.auth, C.email, "pw-new-123")).user;
  emu.setDb(again.db);
  const r = await store.bindAuthenticatedUser(user);
  if (!r.workspaceReady) await store.initializeNewWorkspace(user, answers());
  const ok = user.uid !== C.uid && (await getDoc(doc(again.db, "users", user.uid, "appData", "workspace"))).exists();
  await store.clearAuthenticatedSession();
  await terminate(again.db).catch(() => {});
  return ok;
});

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (failures.length) console.log("Failed:\n - " + failures.join("\n - "));
for (const c of [A, B, C]) await terminate(c.db).catch(() => {});
process.exit(fail ? 1 : 0);
