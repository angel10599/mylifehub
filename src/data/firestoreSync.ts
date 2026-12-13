import type { User } from "firebase/auth";
import {
  collection,
  doc,
  FieldPath,
  getDoc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type SnapshotMetadata,
  type WriteBatch,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { normalizeOnboardingProfile } from "./onboarding";
import { canonicalJson, diffWorkspace, LIST_FIELDS } from "./pendingChanges";
import {
  MAX_ENCODED_PAYLOAD_CHARS,
  MAX_SINGLE_FILE_BYTES,
  MAX_USER_STORAGE_BYTES,
  StorageQuotaError,
  decodedLengthOfPayload,
  extractMimeType,
  fileIdFromRef,
  formatFileSize,
  isStorableImage,
  joinDataUrl,
  splitDataUrl,
  storedDataFingerprint,
} from "./storageQuota";
import type { AppState, FileParentKind, OnboardingProfile, UserFileRecord } from "./types";

export const DOMAIN_COLLECTIONS = [
  "tasks",
  "events",
  "reminders",
  "savings",
  "bills",
  "expenses",
  "wishlist",
  "goals",
  "notes",
] as const;

export type DomainCollectionKey = (typeof DOMAIN_COLLECTIONS)[number];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Remove undefined values recursively so Firestore writes stay clean across SDK versions.
 * Only plain objects and arrays are copied. Firestore values such as serverTimestamp() are
 * class instances: copying one into a plain object would store a meaningless map instead
 * of the server time.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

function buildWorkspacePayload(uid: string, s: AppState, migratedFromLocal = false) {
  return stripUndefined({
    uid,
    version: s.version,
    settings: s.settings,
    themes: s.themes,
    captures: s.captures,
    storedNotifs: s.storedNotifs,
    notifRead: s.notifRead,
    notifCleared: s.notifCleared,
    notifToasted: s.notifToasted,
    announcementRead: s.announcementRead,
    alarmStates: s.alarmStates,
    alarmHistory: s.alarmHistory,
    lastOpened: s.lastOpened,
    migratedFromLocal,
    updatedAt: serverTimestamp(),
  });
}

async function commitOpsInChunks(
  ops: Array<(batch: WriteBatch) => void>,
): Promise<void> {
  if (!db || !ops.length) return;
  const CHUNK_SIZE = 420;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const apply of ops.slice(i, i + CHUNK_SIZE)) {
      apply(batch);
    }
    await batch.commit();
  }
}

function buildBaseProfile(user: User) {
  const providers = [...new Set(user.providerData.map((p) => p.providerId).filter(Boolean))];
  if (providers.length === 0) providers.push("password");

  return stripUndefined({
    uid: user.uid,
    email: user.email ?? "",
    displayName: user.displayName ?? user.email?.split("@")[0] ?? "MyLifeHub User",
    photoURL: user.photoURL ?? "",
    providers,
    updatedAt: serverTimestamp(),
  });
}

/** Creates or updates the user's private profile document under `users/{uid}` and returns saved onboarding state. */
export async function syncUserProfile(user: User): Promise<{ onboarding: OnboardingProfile | null }> {
  if (!db) return { onboarding: null };
  const ref = doc(db, "users", user.uid);
  const baseProfile = buildBaseProfile(user);
  // In a transaction: right after sign-up, the sign-up form and the account load both save the
  // profile at the same moment. Only one of them may create it (with createdAt); the other then
  // merges into it. Without this, both could try to create it and the second would be refused
  // (the rules don't allow createdAt to change), failing the first load of a new account.
  const existing = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) {
      tx.set(ref, { ...baseProfile, createdAt: serverTimestamp() });
      return null;
    }
    tx.set(ref, baseProfile, { merge: true });
    return snap.data() as Record<string, unknown>;
  });
  return { onboarding: existing ? normalizeOnboardingProfile(existing.onboarding) : null };
}

/** Persists the authenticated user's onboarding answers and completion status on `users/{uid}`. */
export async function saveUserOnboarding(user: User, onboarding: OnboardingProfile): Promise<void> {
  if (!db) return;
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  const baseProfile = buildBaseProfile(user);
  const payload = stripUndefined({ ...baseProfile, onboarding: stripUndefined(onboarding) });

  if (!snap.exists()) {
    await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
  } else {
    await setDoc(ref, payload, { merge: true });
  }
}

/* ------------------------------------------------------------------ */
/* Account deletion (run by the account's owner; see firestore.rules)  */
/* ------------------------------------------------------------------ */

/**
 * Everything an account stores, all under users/{uid} (the rules allow nothing else): the record
 * collections and image files (listed and deleted in batches), the two appData documents and the
 * profile (deleted by name; the rules allow exactly these two appData documents, so that
 * collection isn't listed).
 */
export const ACCOUNT_COLLECTIONS = [...DOMAIN_COLLECTIONS, "files"] as const;
const ACCOUNT_SINGLE_DOCS = (uid: string): string[][] => [
  ["users", uid, "appData", "workspace"],
  ["users", uid, "appData", "storage"],
  ["users", uid],
];

/**
 * The account's deletion record, read from the server: null when no deletion was started.
 * 'deleting-data' while documents are being deleted, 'data-deleted' once they all are.
 */
export async function fetchDeletionStatus(uid: string): Promise<{ status: string } | null> {
  if (!db) return null;
  const snap = await getDocFromServer(doc(db, "accountDeletions", uid));
  if (!snap.exists()) return null;
  const status = (snap.data() as { status?: unknown }).status;
  return { status: typeof status === "string" ? status : "deleting-data" };
}

/**
 * Starts deleting the signed-in account by creating its deletion record. The rules allow this only
 * within 5 minutes of signing in, and from then on the account is locked (nothing can be created
 * or changed) and can never be unlocked. An existing record means a deletion is being resumed.
 */
export async function startAccountDeletion(uid: string): Promise<"started" | "resumed"> {
  if (!db) throw new Error("Firebase isn't configured.");
  const ref = doc(db, "accountDeletions", uid);
  if ((await getDocFromServer(ref)).exists()) return "resumed";
  await setDoc(ref, { uid, status: "deleting-data", startedAt: serverTimestamp(), updatedAt: serverTimestamp() });
  return "started";
}

/**
 * Deletes every document of the account: each collection in batches, then the profile. Safe to
 * run again after an interruption (it deletes whatever is left). `afterBatch` is a test hook.
 * Returns how many documents were deleted.
 */
export async function deleteAccountDocuments(uid: string, afterBatch?: (collection: string) => void | Promise<void>): Promise<number> {
  if (!db) throw new Error("Firebase isn't configured.");
  const database = db;
  let deleted = 0;
  for (const col of ACCOUNT_COLLECTIONS) {
    for (;;) {
      const snap = await getDocsFromServer(query(collection(database, "users", uid, col), limit(200)));
      if (snap.empty) break;
      const batch = writeBatch(database);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      deleted += snap.size;
      await afterBatch?.(col);
    }
  }
  // The workspace, the storage counter, and last the profile.
  for (const path of ACCOUNT_SINGLE_DOCS(uid)) {
    const ref = doc(database, path[0], ...path.slice(1));
    if ((await getDocFromServer(ref)).exists()) {
      const batch = writeBatch(database);
      batch.delete(ref);
      await batch.commit();
      deleted += 1;
    }
  }
  return deleted;
}

/** What's still stored for the account (collection names, appData documents, "profile"), read from the server. */
export async function remainingAccountData(uid: string): Promise<string[]> {
  if (!db) return [];
  const database = db;
  const left: string[] = [];
  for (const col of ACCOUNT_COLLECTIONS) {
    if (!(await getDocsFromServer(query(collection(database, "users", uid, col), limit(1)))).empty) left.push(col);
  }
  for (const path of ACCOUNT_SINGLE_DOCS(uid)) {
    if ((await getDocFromServer(doc(database, path[0], ...path.slice(1)))).exists()) left.push(path.length === 2 ? "profile" : path.slice(2).join("/"));
  }
  return left;
}

/** Records on the deletion record that all of the account's data is gone (only moves forward). */
export async function markAccountDataDeleted(uid: string): Promise<void> {
  if (!db) return;
  const ref = doc(db, "accountDeletions", uid);
  if ((await fetchDeletionStatus(uid))?.status === "data-deleted") return;
  await updateDoc(ref, { status: "data-deleted", updatedAt: serverTimestamp() });
}

export interface RemoteLoadResult {
  exists: boolean;
  /** Whether the workspace document itself exists (an account may have records without it). */
  workspaceExists?: boolean;
  rawState?: Partial<AppState>;
}

/** The workspace document's fields the app keeps (sync bookkeeping such as `uid` and `updatedAt` left out). */
function workspaceFieldsFromDoc(wsData: Record<string, unknown>): Record<string, unknown> {
  return {
    version: wsData.version,
    settings: wsData.settings,
    themes: wsData.themes,
    captures: wsData.captures,
    storedNotifs: wsData.storedNotifs,
    notifRead: wsData.notifRead,
    notifCleared: wsData.notifCleared,
    notifToasted: wsData.notifToasted,
    announcementRead: wsData.announcementRead,
    alarmStates: wsData.alarmStates,
    alarmHistory: wsData.alarmHistory,
    lastOpened: wsData.lastOpened,
  };
}

/** One record document as the app's record: sync bookkeeping removed, its id kept. */
function recordFromDoc(col: DomainCollectionKey, docId: string, raw: Record<string, unknown>): Record<string, unknown> {
  const data = { ...raw };
  // Sync bookkeeping, not part of the record itself
  delete data.uid;
  delete data.syncedAt;
  // `updatedAt` belongs to the record (notes keep their own edit time as an ISO string).
  // An older upload may have stored the server time there instead: keep it as a string
  // for notes, and drop it from other records, which have no such field.
  const stamp = data.updatedAt as { toDate?: () => Date } | string | undefined;
  if (stamp !== undefined && typeof stamp !== "string") {
    if (col === "notes" && typeof stamp?.toDate === "function") data.updatedAt = stamp.toDate().toISOString();
    else delete data.updatedAt;
  }
  return { ...data, id: typeof data.id === "string" ? data.id : docId };
}

/**
 * Reads the user's private workspace document and domain subcollections from the Firestore
 * server. Reads never fall back to the offline cache: an unreachable server or a denied read
 * throws, so a failed load can't be mistaken for an empty (brand-new) workspace.
 */
export async function fetchUserWorkspace(uid: string): Promise<RemoteLoadResult> {
  if (!db) return { exists: false };

  const wsRef = doc(db, "users", uid, "appData", "workspace");
  const [wsSnap, ...subSnapshots] = await Promise.all([
    getDocFromServer(wsRef),
    ...DOMAIN_COLLECTIONS.map((col) => getDocsFromServer(collection(db!, "users", uid, col))),
  ]);

  const hasAnySubDocs = subSnapshots.some((snap) => !snap.empty);
  if (!wsSnap.exists() && !hasAnySubDocs) {
    return { exists: false };
  }

  const wsData = wsSnap.exists() ? (wsSnap.data() as Record<string, unknown>) : {};
  const rawState = workspaceFieldsFromDoc(wsData);
  DOMAIN_COLLECTIONS.forEach((col, index) => {
    rawState[col] = subSnapshots[index].docs.map((d) => recordFromDoc(col, d.id, d.data() as Record<string, unknown>));
  });

  return { exists: true, workspaceExists: wsSnap.exists(), rawState: rawState as Partial<AppState> };
}

/** What a live listener reports: the workspace document, or one record collection, as the server holds it now. */
export type CloudPart =
  | { kind: "workspace"; exists: boolean; fields?: Record<string, unknown> }
  | { kind: "records"; col: DomainCollectionKey; records: Array<Record<string, unknown>> };

/**
 * Listens to the account's workspace document and record collections, and reports each one every
 * time the server's version of it changes (another browser, tab or device saved something).
 *
 * Only snapshots that come from the server and hold no unconfirmed local writes are reported. One
 * from the offline cache may be incomplete or outdated (a record missing from it isn't deleted),
 * and one with pending writes shows this device's own unconfirmed changes, not the cloud's.
 * Metadata changes are listened to as well, so the server's version still arrives when only that
 * changes (this device's write confirmed, or the connection back).
 *
 * Uses the Firestore instance current at the call: switching accounts must stop the listener
 * (the returned function) and start one for the new account. `onError` is called at most once per
 * listener that fails (it is ended then).
 */
export function listenToUserWorkspace(uid: string, onPart: (part: CloudPart) => void, onError: (err: unknown) => void): () => void {
  if (!db) return () => {};
  const database = db;
  const fromServer = (m: SnapshotMetadata) => !m.fromCache && !m.hasPendingWrites;
  const options = { includeMetadataChanges: true };
  const stops = [
    onSnapshot(
      doc(database, "users", uid, "appData", "workspace"),
      options,
      (snap) => {
        if (!fromServer(snap.metadata)) return;
        onPart(snap.exists() ? { kind: "workspace", exists: true, fields: workspaceFieldsFromDoc(snap.data() as Record<string, unknown>) } : { kind: "workspace", exists: false });
      },
      onError,
    ),
    ...DOMAIN_COLLECTIONS.map((col) =>
      onSnapshot(
        collection(database, "users", uid, col),
        options,
        (snap) => {
          if (!fromServer(snap.metadata)) return;
          onPart({ kind: "records", col, records: snap.docs.map((d) => recordFromDoc(col, d.id, d.data() as Record<string, unknown>)) });
        },
        onError,
      ),
    ),
  ];
  return () => stops.forEach((stop) => stop());
}

/**
 * Creates `users/{uid}/appData/workspace` only if it doesn't exist yet, in a transaction, so a
 * new account's setup can never overwrite a workspace created meanwhile (another tab or device).
 * Returns false when a workspace already exists (nothing is written then).
 */
export async function createWorkspaceIfMissing(uid: string, state: AppState, migratedFromLocal = false): Promise<boolean> {
  if (!db) return true;
  const wsRef = doc(db, "users", uid, "appData", "workspace");
  const payload = buildWorkspacePayload(uid, state, migratedFromLocal);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(wsRef);
    if (snap.exists()) return false;
    tx.set(wsRef, payload);
    return true;
  });
}

/**
 * Uploads an entire AppState snapshot into `users/{uid}/appData/workspace` and domain
 * subcollections. With `includeWorkspace: false`, only the records are written (used after
 * `createWorkspaceIfMissing` created the workspace document).
 */
export async function writeFullWorkspace(
  uid: string,
  state: AppState,
  migratedFromLocal = false,
  options: { includeWorkspace?: boolean } = {},
): Promise<void> {
  if (!db) return;
  const ops: Array<(batch: WriteBatch) => void> = [];

  if (options.includeWorkspace !== false) {
    const wsRef = doc(db, "users", uid, "appData", "workspace");
    const wsPayload = buildWorkspacePayload(uid, state, migratedFromLocal);
    ops.push((b) => b.set(wsRef, wsPayload));
  }

  for (const col of DOMAIN_COLLECTIONS) {
    const items = state[col] as Array<{ id: string }>;
    for (const item of items) {
      const ref = doc(db, "users", uid, col, item.id);
      const payload = stripUndefined({ ...item, uid, syncedAt: serverTimestamp() });
      ops.push((b) => b.set(ref, payload));
    }
  }

  await commitOpsInChunks(ops);
}

/** One part of the workspace (see pendingChanges.ts): a record, a setting/flag/state, a list item or a value. */
export interface PartRef {
  kind: "record" | "entry" | "item" | "value";
  field: string;
  key?: string;
}

/** A part the cloud refused (its security rules, or Firestore's own limits); `code` is the Firestore error code. */
export interface RefusedPart extends PartRef {
  code: string;
}

/** Refusals caused by the change itself: the same version would be refused again. */
const REFUSED_CODES = new Set(["permission-denied", "invalid-argument"]);
/** Failures of a whole upload after which its changes are sent one by one (see isolateRefusals). */
const ISOLATE_CODES = new Set([...REFUSED_CODES, "not-found", "failed-precondition"]);

/** The Firestore error code of a failure ("" if it has none). */
export function errorCode(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
}

/** The changes of an upload that weren't saved (see isolateRefusals). */
export interface NotSaved {
  /** Refused by the cloud: sending the same version again would be refused again. */
  refused: RefusedPart[];
  /** Not saved for another reason (`error`, e.g. the workspace document is gone): tried again with the next upload. */
  unsaved: PartRef[];
  error?: unknown;
}

export interface SyncDiffResult extends NotSaved {
  createdWorkspace: boolean;
}

export interface SyncDiffOptions {
  /**
   * Whether the workspace document exists in the cloud (default true). When it doesn't (removed
   * elsewhere, or an account that only has records), a change to it writes the whole document, as
   * only a complete one is valid.
   */
  workspaceExists?: boolean;
  /**
   * Called once the records, settings, flags and plain values have reached the cloud, before the
   * changes to the account-wide lists are merged (`listsLeft`: whether there are any). `notSaved`:
   * those of them that weren't saved (only with isolateRefusals; otherwise nothing gets here then).
   */
  onBatchConfirmed?: (listsLeft: boolean, notSaved: NotSaved) => void;
  /**
   * When the cloud refuses the upload, its changes are sent again one by one, so a change it won't
   * take (too long, too large) can't hold back the others: they are saved, and the refused ones are
   * returned in `refused` instead of failing the upload. Without it, any refusal fails the whole
   * upload and nothing of it is saved (one atomic batch, as before).
   */
  isolateRefusals?: boolean;
}

/** A change to an account-wide list (brain-dump notes, stored notifications, alarm history) couldn't be merged into the cloud. */
export class ListMergeError extends Error {
  /** The Firestore error code of the failure ("unavailable" when there's no connection). */
  readonly code: string;
  constructor(failure: unknown) {
    super(failure instanceof Error ? failure.message : "Couldn't save the change to the cloud.");
    this.name = "ListMergeError";
    this.code = typeof failure === "object" && failure !== null && "code" in failure ? String((failure as { code: unknown }).code) : "";
  }
}

/** One write of an upload, with the parts it saves. */
interface UploadOp {
  apply: (batch: WriteBatch) => void;
  parts: PartRef[];
  /** The changed settings, flags and values written together (sent one each when isolating). */
  fields?: true;
  /** The whole workspace document: its parts can only be saved together. */
  whole?: true;
}

const partRef = (c: { kind: PartRef["kind"]; field: string; key?: string }): PartRef =>
  c.key === undefined ? { kind: c.kind, field: c.field } : { kind: c.kind, field: c.field, key: c.key };

/**
 * Uploads what changed between `prev` (what the cloud is known to hold) and `next`:
 * - records: each added, changed or deleted document (as before);
 * - the workspace document: only the settings, flags and alarm states that changed, each on its own
 *   (`settings.currency`, `notifRead.<id>`, …), and the plain values that changed. Nothing else in it
 *   is written, so a page whose copy of the rest is out of date can't overwrite another browser's
 *   newer changes. (An entry removed here is left in the cloud, as the full write used to do.)
 * - the account-wide lists: merged item by item into what the cloud holds at that moment, in a
 *   transaction, after the rest (see mergeWorkspaceLists).
 * The records and the workspace changes go in one batch. If the cloud refuses it (see
 * isolateRefusals), they are sent one by one, so everything it accepts is still saved.
 */
export async function syncWorkspaceDiff(
  uid: string,
  prev: AppState,
  next: AppState,
  options: SyncDiffOptions = {},
): Promise<SyncDiffResult> {
  const result: SyncDiffResult = { createdWorkspace: false, refused: [], unsaved: [] };
  if (!db) return result;
  const ops: UploadOp[] = [];
  const wsRef = doc(db, "users", uid, "appData", "workspace");
  const workspaceChanges = diffWorkspace(prev, next).filter((c) => c.kind !== "record");
  const fields: Array<{ part: PartRef; path: FieldPath; value: unknown }> = [];
  let lists: ListField[] = [];

  if (workspaceChanges.length && options.workspaceExists === false) {
    // No document to update: write it whole, as before (lists included).
    const wsPayload = buildWorkspacePayload(uid, next, false);
    ops.push({ apply: (b) => b.set(wsRef, wsPayload, { merge: true }), parts: workspaceChanges.map(partRef), whole: true });
  } else if (workspaceChanges.length) {
    for (const c of workspaceChanges) {
      if (c.kind === "entry" && !c.deleted) fields.push({ part: partRef(c), path: new FieldPath(c.field, c.key ?? ""), value: stripUndefined(c.value) });
      else if (c.kind === "value" && c.value !== undefined) fields.push({ part: partRef(c), path: new FieldPath(c.field), value: stripUndefined(c.value) });
    }
    if (fields.length) {
      const all = fields.flatMap((f) => [f.path, f.value]);
      ops.push({ apply: (b) => b.update(wsRef, new FieldPath("updatedAt"), serverTimestamp(), ...all), parts: fields.map((f) => f.part), fields: true });
    }
    lists = [...new Set(workspaceChanges.filter((c) => c.kind === "item").map((c) => c.field as ListField))];
  }

  for (const col of DOMAIN_COLLECTIONS) {
    const prevList = prev[col] as Array<{ id: string }>;
    const nextList = next[col] as Array<{ id: string }>;
    const prevMap = new Map(prevList.map((item) => [item.id, JSON.stringify(item)]));
    const nextIds = new Set<string>();

    for (const item of nextList) {
      nextIds.add(item.id);
      const serialized = JSON.stringify(item);
      if (prevMap.get(item.id) !== serialized) {
        const ref = doc(db, "users", uid, col, item.id);
        const payload = stripUndefined({ ...item, uid, syncedAt: serverTimestamp() });
        ops.push({ apply: (b) => b.set(ref, payload), parts: [{ kind: "record", field: col, key: item.id }] });
      }
    }

    for (const item of prevList) {
      if (!nextIds.has(item.id)) {
        const ref = doc(db, "users", uid, col, item.id);
        ops.push({ apply: (b) => b.delete(ref), parts: [{ kind: "record", field: col, key: item.id }] });
      }
    }
  }

  try {
    await commitOpsInChunks(ops.map((op) => op.apply));
    result.createdWorkspace = ops.some((op) => op.whole);
  } catch (err) {
    if (!options.isolateRefusals || !ISOLATE_CODES.has(errorCode(err))) throw err;
    // Something in it was refused. Each change is sent on its own (each setting too), so a change
    // the cloud won't take doesn't hold back the rest: everything it accepts is saved.
    const single: UploadOp[] = ops.flatMap((op) =>
      op.fields
        ? fields.map((f) => ({ apply: (b: WriteBatch) => b.update(wsRef, new FieldPath("updatedAt"), serverTimestamp(), f.path, f.value), parts: [f.part] }))
        : [op],
    );
    const outcomes = await Promise.allSettled(single.map((op) => commitOpsInChunks([op.apply])));
    outcomes.forEach((outcome, i) => {
      const op = single[i];
      if (outcome.status === "fulfilled") {
        if (op.whole) result.createdWorkspace = true;
        return;
      }
      const code = errorCode(outcome.reason);
      // A whole workspace document can't say which of its changes was refused: it's tried again later.
      if (REFUSED_CODES.has(code) && !op.whole) {
        for (const part of op.parts) result.refused.push({ ...part, code });
      } else {
        result.unsaved.push(...op.parts);
        result.error ??= outcome.reason;
      }
    });
  }

  options.onBatchConfirmed?.(lists.length > 0, { refused: [...result.refused], unsaved: [...result.unsaved], error: result.error });
  if (lists.length) {
    try {
      if (await mergeWorkspaceLists(uid, prev, next, lists)) result.createdWorkspace = true;
    } catch (err) {
      throw new ListMergeError(err);
    }
  }
  return result;
}

type ListField = (typeof LIST_FIELDS)[number];

const itemId = (item: unknown): string | undefined =>
  item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string" ? (item as { id: string }).id : undefined;

/**
 * `cloud` (a list as the cloud holds it now) with this device's item changes from `prev` to `next`
 * applied: changed items replaced, removed ones removed, new ones put first (newest first, in this
 * device's order). Items this device didn't touch stay as the cloud has them, so items other
 * browsers added, changed or removed meanwhile are kept that way. A changed item that's gone from
 * the cloud is put back, like a changed record. Matched by id, so nothing is ever doubled.
 */
function mergeListItems(cloud: unknown, prev: unknown, next: unknown): unknown[] {
  const out = Array.isArray(cloud) ? [...cloud] : [];
  const before = new Map<string, unknown>();
  for (const item of Array.isArray(prev) ? prev : []) {
    const id = itemId(item);
    if (id) before.set(id, item);
  }
  const added: unknown[] = [];
  for (const item of Array.isArray(next) ? next : []) {
    const id = itemId(item);
    if (!id) continue;
    const old = before.get(id);
    before.delete(id);
    if (old !== undefined && canonicalJson(old) === canonicalJson(item)) continue;
    const at = out.findIndex((x) => itemId(x) === id);
    if (at >= 0) out[at] = item;
    else added.push(item);
  }
  const removed = new Set(before.keys());
  return [...added, ...out.filter((x) => !removed.has(itemId(x) ?? ""))];
}

/** List merges run one after another, in the order their uploads were made, so an older one never lands last. */
let listMerges: Promise<unknown> = Promise.resolve();

/**
 * Applies this device's changes to the account-wide lists (from `prev` to `next`) to the lists the
 * cloud holds right now, in a transaction (retried by Firestore when another device writes them at
 * the same moment). Needs a connection: offline it fails, and the change stays pending. Returns
 * true when the workspace document had to be created (it was gone: written whole, as before).
 */
async function mergeWorkspaceLists(uid: string, prev: AppState, next: AppState, fields: ListField[]): Promise<boolean> {
  if (!db) return false;
  const database = db;
  const wsRef = doc(database, "users", uid, "appData", "workspace");
  const run = listMerges.then(() =>
    runTransaction(database, async (tx) => {
      const snap = await tx.get(wsRef);
      if (!snap.exists()) {
        tx.set(wsRef, buildWorkspacePayload(uid, next, false));
        return true;
      }
      const cloud = snap.data() as Record<string, unknown>;
      const update: Record<string, unknown> = { updatedAt: serverTimestamp() };
      for (const f of fields) update[f] = stripUndefined(mergeListItems(cloud[f], prev[f], next[f]));
      tx.update(wsRef, update);
      return false;
    }),
  );
  listMerges = run.catch(() => {});
  return run;
}

/** One stored image, read from the server; null when it doesn't exist. */
export async function fetchUserFile(uid: string, fileId: string): Promise<UserFileRecord | null> {
  if (!db) return null;
  const snap = await getDocFromServer(doc(db, "users", uid, "files", fileId));
  return snap.exists() ? fileFromDoc(snap.id, snap.data() as Record<string, unknown>) : null;
}

/** The record collections whose items can show an uploaded image (`image: "file:{id}"`). */
const IMAGE_COLLECTIONS = ["savings", "wishlist", "goals"] as const;

/**
 * Ids of the uploaded files that the account's records in the cloud point at right now, read from
 * the server (never the offline cache). Used before deleting files, so an image that a record
 * saved from another device still uses is never deleted. Throws when the server can't be reached.
 */
export async function fetchCloudImageRefs(uid: string): Promise<Set<string>> {
  const ids = new Set<string>();
  if (!db) return ids;
  const snaps = await Promise.all(IMAGE_COLLECTIONS.map((col) => getDocsFromServer(collection(db!, "users", uid, col))));
  for (const snap of snaps) {
    for (const d of snap.docs) {
      const image = d.get("image");
      const id = fileIdFromRef(typeof image === "string" ? image : undefined);
      if (id) ids.add(id);
    }
  }
  return ids;
}

/* ------------------------------------------------------------------ */
/* Cloud storage for uploaded images                                   */
/*   users/{uid}/files/{fileId}     one image: base64 payload + its     */
/*                                  actual (decoded) size in bytes      */
/*   users/{uid}/appData/storage    the usage counter ("ledger"): total */
/*                                  bytes and file count, updated in    */
/*                                  the same transaction as each file   */
/* ------------------------------------------------------------------ */

/** The counter can't be updated without first correcting it (see reconcileStorageLedger). */
export class StorageLedgerDriftError extends Error {
  constructor() {
    super("The storage usage counter is out of step with your files.");
    this.name = "StorageLedgerDriftError";
  }
}

type TimestampLike = { toMillis(): number; isEqual?(other: unknown): boolean };

/**
 * Two devices writing the usage counter at the same moment: Firestore can evaluate the slower
 * transaction's write against the newer counter and refuse it as permission-denied instead of
 * asking it to retry. A genuine refusal is refused again, so a couple of quick retries (each
 * re-reading the counter) tell the two apart.
 */
async function retryCounterRace<T>(op: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await op();
    } catch (err) {
      if ((err as { code?: string })?.code !== "permission-denied" || attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 120 * attempt + Math.random() * 200));
    }
  }
}

function timestampMs(v: unknown): number | undefined {
  return v && typeof (v as TimestampLike).toMillis === "function" ? (v as TimestampLike).toMillis() : undefined;
}

function sameTimestamp(a: unknown, b: unknown): boolean {
  if (!a || !b) return a === b;
  const ta = a as TimestampLike;
  return typeof ta.isEqual === "function" ? ta.isEqual(b) : timestampMs(a) === timestampMs(b);
}

/** Turns a stored file document into the in-memory record, whose `data` is a ready-to-show data URL. */
function fileFromDoc(docId: string, raw: Record<string, unknown>): UserFileRecord {
  const stored = typeof raw.data === "string" ? raw.data : "";
  const legacyUrl = stored.startsWith("data:");
  const mimeType =
    typeof raw.mimeType === "string" && raw.mimeType ? raw.mimeType : legacyUrl ? extractMimeType(stored) : "image/jpeg";
  const payload = legacyUrl ? splitDataUrl(stored).payload : stored;
  const sizeBytes =
    typeof raw.sizeBytes === "number" && Number.isInteger(raw.sizeBytes) && raw.sizeBytes > 0
      ? raw.sizeBytes
      : decodedLengthOfPayload(payload);
  const parentKind: FileParentKind = raw.parentKind === "wishlist" || raw.parentKind === "goals" ? raw.parentKind : "savings";
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : docId,
    name: typeof raw.name === "string" && raw.name ? raw.name : "Image",
    mimeType,
    data: legacyUrl ? stored : joinDataUrl(mimeType, payload),
    sizeBytes,
    parentKind,
    parentId: typeof raw.parentId === "string" ? raw.parentId : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    syncedAtMs: timestampMs(raw.syncedAt),
  };
}

export interface StorageSnapshot {
  files: Record<string, UserFileRecord>;
  /** What the usage counter says (this is what the security rules enforce). */
  usedBytes: number;
  fileCount: number;
  limitBytes: number;
  /** What the stored files actually add up to. */
  actualBytes: number;
  actualCount: number;
  ledgerExists: boolean;
  /**
   * Server time of the newest storage write (any file, or the counter, which every file change
   * rewrites), as far as this listing shows. Server time, so this device's clock doesn't matter.
   */
  latestWriteMs?: number;
}

/** Loads every stored image and the usage counter, straight from the server. */
export async function fetchUserFilesAndQuota(uid: string): Promise<StorageSnapshot> {
  if (!db) {
    return { files: {}, usedBytes: 0, fileCount: 0, limitBytes: MAX_USER_STORAGE_BYTES, actualBytes: 0, actualCount: 0, ledgerExists: false };
  }
  const [storageSnap, filesSnap] = await Promise.all([
    getDocFromServer(doc(db, "users", uid, "appData", "storage")),
    getDocsFromServer(collection(db, "users", uid, "files")),
  ]);
  const files: Record<string, UserFileRecord> = {};
  let actualBytes = 0;
  let latestWriteMs: number | undefined;
  const seen = (ms: number | undefined) => {
    if (ms !== undefined && (latestWriteMs === undefined || ms > latestWriteMs)) latestWriteMs = ms;
  };
  for (const snap of filesSnap.docs) {
    const file = fileFromDoc(snap.id, snap.data() as Record<string, unknown>);
    files[file.id] = file;
    actualBytes += file.sizeBytes;
    seen(file.syncedAtMs);
  }
  const actualCount = filesSnap.size;
  const ledger = storageSnap.exists() ? (storageSnap.data() as Record<string, unknown>) : null;
  seen(timestampMs(ledger?.updatedAt));
  return {
    files,
    usedBytes: typeof ledger?.usedBytes === "number" ? ledger.usedBytes : actualBytes,
    fileCount: typeof ledger?.fileCount === "number" ? ledger.fileCount : actualCount,
    limitBytes: MAX_USER_STORAGE_BYTES,
    actualBytes,
    actualCount,
    ledgerExists: Boolean(ledger),
    latestWriteMs,
  };
}

/**
 * Stores one image (a new file, or an in-place replacement of an existing one) and updates the
 * usage counter in the same transaction. Sizes are actual image bytes. Throws StorageQuotaError
 * when the image is invalid, too large, or doesn't fit; nothing is written in that case.
 */
export async function uploadUserFileTx(
  uid: string,
  params: { fileId: string; name: string; data: string; parentKind: FileParentKind; parentId: string; createdAt?: string },
): Promise<{ file: UserFileRecord; usedBytes: number; fileCount: number; replaced: boolean }> {
  if (!isStorableImage(params.data)) {
    throw new StorageQuotaError("invalid-file", "That file isn't a valid JPEG, PNG, WebP, or GIF image.");
  }
  const { mimeType, payload } = splitDataUrl(params.data);
  const sizeBytes = decodedLengthOfPayload(payload);
  if (sizeBytes <= 0 || sizeBytes > MAX_SINGLE_FILE_BYTES || payload.length > MAX_ENCODED_PAYLOAD_CHARS) {
    throw new StorageQuotaError(
      "file-too-large",
      `This image (${formatFileSize(sizeBytes)}) is larger than the ${formatFileSize(MAX_SINGLE_FILE_BYTES)} per-image limit.`,
      sizeBytes,
    );
  }
  const safeName = (params.name || "Image").trim().slice(0, 200) || "Image";
  const record = (createdAt: string): UserFileRecord => ({
    id: params.fileId,
    name: safeName,
    mimeType,
    data: joinDataUrl(mimeType, payload),
    sizeBytes,
    parentKind: params.parentKind,
    parentId: params.parentId,
    createdAt,
  });

  if (!db) {
    return { file: record(params.createdAt ?? new Date().toISOString()), usedBytes: sizeBytes, fileCount: 1, replaced: false };
  }
  const database = db;
  return retryCounterRace(() => runTransaction(database, async (tx) => {
    const storageRef = doc(database, "users", uid, "appData", "storage");
    const fileRef = doc(database, "users", uid, "files", params.fileId);
    const [storageSnap, fileSnap] = await Promise.all([tx.get(storageRef), tx.get(fileRef)]);
    const prevUsed = storageSnap.exists() ? Number(storageSnap.data()?.usedBytes ?? 0) : 0;
    const prevCount = storageSnap.exists() ? Number(storageSnap.data()?.fileCount ?? 0) : 0;
    const existing = fileSnap.exists() ? (fileSnap.data() as Record<string, unknown>) : null;
    const oldSize = existing ? Number(existing.sizeBytes ?? 0) : 0;
    if (existing && prevUsed < oldSize) throw new StorageLedgerDriftError();
    const nextUsed = prevUsed - oldSize + sizeBytes;
    const nextCount = existing ? prevCount : prevCount + 1;

    if (nextUsed > MAX_USER_STORAGE_BYTES) {
      const available = Math.max(0, MAX_USER_STORAGE_BYTES - (prevUsed - oldSize));
      throw new StorageQuotaError(
        "quota-exceeded",
        `Not enough cloud storage. This image needs ${formatFileSize(sizeBytes)}, and you have ${formatFileSize(available)} available.`,
        sizeBytes,
        available,
      );
    }
    const createdAt = existing && typeof existing.createdAt === "string" ? existing.createdAt : (params.createdAt ?? new Date().toISOString());
    tx.set(fileRef, {
      id: params.fileId,
      uid,
      name: safeName,
      mimeType,
      data: payload,
      sizeBytes,
      parentKind: params.parentKind,
      parentId: params.parentId,
      createdAt,
      syncedAt: serverTimestamp(),
    });
    tx.set(storageRef, {
      uid,
      usedBytes: nextUsed,
      limitBytes: MAX_USER_STORAGE_BYTES,
      fileCount: nextCount,
      lastOp: existing ? "replace" : "create",
      lastFileId: params.fileId,
      updatedAt: serverTimestamp(),
    });
    return { file: record(createdAt), usedBytes: nextUsed, fileCount: nextCount, replaced: Boolean(existing) };
  }));
}

/**
 * Deletes one image and updates the usage counter in the same transaction. A missing file is a
 * no-op. With `expectedFingerprint`, the file is deleted only if its content is still the one the
 * caller decided to delete (see payloadFingerprint); if another device has replaced it since,
 * nothing is written and `changed` is true.
 */
export async function deleteUserFileTx(
  uid: string,
  fileId: string,
  expectedFingerprint?: string,
): Promise<{ deleted: boolean; changed?: boolean; usedBytes: number; fileCount: number }> {
  if (!db) return { deleted: false, usedBytes: 0, fileCount: 0 };
  const database = db;
  return retryCounterRace(() => runTransaction(database, async (tx) => {
    const storageRef = doc(database, "users", uid, "appData", "storage");
    const fileRef = doc(database, "users", uid, "files", fileId);
    const [storageSnap, fileSnap] = await Promise.all([tx.get(storageRef), tx.get(fileRef)]);
    const prevUsed = storageSnap.exists() ? Number(storageSnap.data()?.usedBytes ?? 0) : 0;
    const prevCount = storageSnap.exists() ? Number(storageSnap.data()?.fileCount ?? 0) : 0;
    if (!fileSnap.exists()) return { deleted: false, usedBytes: prevUsed, fileCount: prevCount };
    if (expectedFingerprint) {
      const stored = fileSnap.data()?.data;
      if (typeof stored !== "string" || storedDataFingerprint(stored) !== expectedFingerprint) {
        return { deleted: false, changed: true, usedBytes: prevUsed, fileCount: prevCount };
      }
    }
    const fileSize = Number(fileSnap.data()?.sizeBytes ?? 0);
    if (!storageSnap.exists() || prevUsed < fileSize || prevCount < 1) throw new StorageLedgerDriftError();
    const nextUsed = prevUsed - fileSize;
    const nextCount = prevCount - 1;
    tx.delete(fileRef);
    tx.set(storageRef, {
      uid,
      usedBytes: nextUsed,
      limitBytes: MAX_USER_STORAGE_BYTES,
      fileCount: nextCount,
      lastOp: "delete",
      lastFileId: fileId,
      updatedAt: serverTimestamp(),
    });
    return { deleted: true, usedBytes: nextUsed, fileCount: nextCount };
  }));
}

/**
 * Brings the usage counter up to what the stored files actually add up to. The security rules only
 * let the counter go UP this way (raising it never grants extra space), so a counter that is too
 * high can't be lowered by a client. With the current rules neither can happen, because every file
 * change must move the counter by exactly its size; this repairs data written before that.
 * The files are listed first and the counter is only written if it hasn't changed since (every
 * file change rewrites it), so a concurrent upload or deletion can't be miscounted.
 */
export async function reconcileStorageLedger(uid: string): Promise<{
  changed: boolean;
  usedBytes: number;
  fileCount: number;
  actualBytes: number;
  actualCount: number;
}> {
  if (!db) return { changed: false, usedBytes: 0, fileCount: 0, actualBytes: 0, actualCount: 0 };
  const database = db;
  const storageRef = doc(database, "users", uid, "appData", "storage");
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await getDocFromServer(storageRef);
    const filesSnap = await getDocsFromServer(collection(database, "users", uid, "files"));
    let actualBytes = 0;
    for (const snap of filesSnap.docs) actualBytes += fileFromDoc(snap.id, snap.data() as Record<string, unknown>).sizeBytes;
    const actualCount = filesSnap.size;
    if (!before.exists()) {
      return { changed: false, usedBytes: actualBytes, fileCount: actualCount, actualBytes, actualCount };
    }
    const seenAt = before.data()?.updatedAt;
    const used = Number(before.data()?.usedBytes ?? 0);
    const count = Number(before.data()?.fileCount ?? 0);
    const targetUsed = Math.min(MAX_USER_STORAGE_BYTES, Math.max(used, actualBytes));
    const targetCount = Math.min(1000, Math.max(count, actualCount));
    if (targetUsed === used && targetCount === count) {
      return { changed: false, usedBytes: used, fileCount: count, actualBytes, actualCount };
    }
    const result = await retryCounterRace(() => runTransaction(database, async (tx) => {
      const now = await tx.get(storageRef);
      if (!now.exists() || !sameTimestamp(now.data()?.updatedAt, seenAt)) return null; // changed meanwhile: list again
      tx.set(storageRef, {
        uid,
        usedBytes: targetUsed,
        limitBytes: MAX_USER_STORAGE_BYTES,
        fileCount: targetCount,
        lastOp: "reconcile",
        lastFileId: "",
        updatedAt: serverTimestamp(),
      });
      return { changed: true, usedBytes: targetUsed, fileCount: targetCount, actualBytes, actualCount };
    }));
    if (result) return result;
  }
  throw new Error("Storage usage kept changing while it was being checked. Try again.");
}
