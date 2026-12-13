/**
 * Pending changes: edits this device made that the cloud hasn't confirmed yet. They are written to
 * the device (localStorage) the moment they are made, so closing MyLifeHub right after an edit, or
 * the browser ending the page before the upload finished, can't lose them.
 *
 * The open workspace is compared with the last copy the cloud confirmed. Each part that differs is
 * one pending change ("unit"):
 * - a record (a task, bill, note...), by its id;
 * - one entry of an account-wide map: one setting (`settings.currency`, `settings.alarms`...), one
 *   theme field, one read/cleared marker, one alarm state;
 * - one item of an account-wide list (a brain-dump note, a stored notification, an alarm-history
 *   entry), by its id;
 * - the workspace's `version` and `lastOpened`.
 *
 * Each unit keeps the value this device wants (or that it deleted it) and fingerprints of the cloud
 * versions the change was made on top of: the confirmed one, plus every version this device sent
 * that the cloud hasn't confirmed yet. When the account opens again, a unit is applied on top of
 * the cloud copy only if the cloud still holds one of those versions. Anything else means another
 * device changed (or deleted) it since, and the cloud's version is kept: a newer change made
 * elsewhere is never overwritten, and something deleted elsewhere is never brought back.
 */
import type { AppState } from "./types";

/** Record collections (one Firestore document per record). Same list as firestoreSync.DOMAIN_COLLECTIONS. */
export const RECORD_COLLECTIONS = ["tasks", "events", "reminders", "savings", "bills", "expenses", "wishlist", "goals", "notes"] as const;
/** Account-wide maps: each key is its own unit (field-level protection for settings). */
export const MAP_FIELDS = ["settings", "themes", "notifRead", "notifCleared", "notifToasted", "announcementRead", "alarmStates"] as const;
/** Account-wide lists of items with ids, newest first: each item is its own unit. */
export const LIST_FIELDS = ["captures", "storedNotifs", "alarmHistory"] as const;
/** Account-wide plain values. */
export const VALUE_FIELDS = ["version", "lastOpened"] as const;
/** Every workspace field stored in the cloud (users/{uid}/appData/workspace). */
export const WORKSPACE_FIELDS = [...MAP_FIELDS, ...LIST_FIELDS, ...VALUE_FIELDS] as const;

export const PENDING_PREFIX = "mylifehub:pending:";
/** Where one page's pending changes for one account are kept. */
export const pendingKey = (userId: string, pageId: string) => `${PENDING_PREFIX}${userId}:${pageId}`;
const accountPrefix = (userId: string) => `${PENDING_PREFIX}${userId}:`;

export type UnitKind = "record" | "entry" | "item" | "value";

export interface PendingUnit {
  kind: UnitKind;
  /** The record collection or workspace field. */
  field: string;
  /** Record id, map key or list item id (absent for plain values). */
  key?: string;
  /** Fingerprints of the cloud versions this change was made on top of. */
  ok: string[];
  /** The value this device wants. Absent when it was deleted. */
  value?: unknown;
  deleted?: true;
  /** Position in this device's list (list items: where a new item goes). */
  pos?: number;
  /** When this device last changed it (ms). */
  at: number;
}

export interface PendingJournal {
  v: 1;
  uid: string;
  page: string;
  saved: number;
  units: PendingUnit[];
}

export interface RecoveryReport {
  /** Changes applied on top of the cloud copy. */
  applied: number;
  /** Changes the cloud already had. */
  alreadyThere: number;
  /** Changes not applied because another device changed or deleted the same thing first. */
  conflicts: { kind: UnitKind; field: string; key?: string }[];
}

/* ------------------------------------------------------------------ fingerprints */

const ABSENT = "-";

/** JSON with object keys sorted and undefined values left out (Firestore never stores them). */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/** 64-bit hash (two 32-bit halves, cyrb53 mixing) of a string. */
function hash(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(36)}.${(h1 >>> 0).toString(36)}`;
}

/** Fingerprint of one version of a unit; "-" when it doesn't exist. */
export function fingerprint(value: unknown): string {
  return value === undefined ? ABSENT : hash(canonicalJson(value));
}

/* ------------------------------------------------------------------ differences */

interface Difference {
  kind: UnitKind;
  field: string;
  key?: string;
  base: unknown;
  value?: unknown;
  deleted?: true;
  pos?: number;
}

/** The id of a unit: which record, setting, flag, list item or value it is. */
export const unitId = (u: { kind: UnitKind; field: string; key?: string }) => `${u.kind}\u0000${u.field}\u0000${u.key ?? ""}`;

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false; // missing is not the same as null
  return canonicalJson(a) === canonicalJson(b);
}

function diffIdList(out: Difference[], kind: UnitKind, field: string, a: unknown, b: unknown) {
  if (a === b) return;
  const before = new Map<string, unknown>();
  for (const item of Array.isArray(a) ? a : []) if (item && typeof item.id === "string") before.set(item.id, item);
  (Array.isArray(b) ? b : []).forEach((item, pos) => {
    if (!item || typeof item.id !== "string") return;
    const old = before.get(item.id);
    before.delete(item.id);
    if (old !== undefined && same(old, item)) return;
    out.push({ kind, field, key: item.id, base: old, value: item, ...(kind === "item" ? { pos } : {}) });
  });
  for (const [id, old] of before) out.push({ kind, field, key: id, base: old, deleted: true });
}

function diffMap(out: Difference[], field: string, a: unknown, b: unknown) {
  if (a === b) return;
  const x = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
  const y = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const before = x[key];
    const after = y[key];
    if (same(before, after)) continue;
    if (after === undefined) out.push({ kind: "entry", field, key, base: before, deleted: true });
    else out.push({ kind: "entry", field, key, base: before, value: after });
  }
}

/** Everything that differs between the cloud-confirmed copy `base` and the workspace `next`. */
export function diffWorkspace(base: AppState, next: AppState): Difference[] {
  const out: Difference[] = [];
  const b = base as unknown as Record<string, unknown>;
  const n = next as unknown as Record<string, unknown>;
  for (const col of RECORD_COLLECTIONS) diffIdList(out, "record", col, b[col], n[col]);
  for (const f of LIST_FIELDS) diffIdList(out, "item", f, b[f], n[f]);
  for (const f of MAP_FIELDS) diffMap(out, f, b[f], n[f]);
  for (const f of VALUE_FIELDS) if (!same(b[f], n[f])) out.push({ kind: "value", field: f, base: b[f], value: n[f] });
  return out;
}

/** Fingerprints of the versions an upload of `next` (made on top of `prev`) sends, per unit. */
export function sentFingerprints(prev: AppState, next: AppState): Map<string, string> {
  const sent = new Map<string, string>();
  for (const d of diffWorkspace(prev, next)) sent.set(unitId(d), d.deleted ? ABSENT : fingerprint(d.value));
  return sent;
}

/**
 * The pending changes of `next` against the cloud-confirmed `base`. `unconfirmed` holds, per unit,
 * the fingerprints of versions sent but not confirmed yet; `previous` keeps each unit's time while
 * its value doesn't change.
 */
export function buildPendingUnits(
  base: AppState,
  next: AppState,
  unconfirmed: ReadonlyArray<Map<string, string>>,
  previous: ReadonlyArray<PendingUnit>,
  now: number,
): PendingUnit[] {
  const before = new Map(previous.map((u) => [unitId(u), u]));
  return diffWorkspace(base, next).map((d) => {
    const id = unitId(d);
    const ok = new Set([d.base === undefined ? ABSENT : fingerprint(d.base)]);
    for (const sent of unconfirmed) {
      const fp = sent.get(id);
      if (fp) ok.add(fp);
    }
    const old = before.get(id);
    const unchanged = old && !!old.deleted === !!d.deleted && (d.deleted || same(old.value, d.value));
    const unit: PendingUnit = { kind: d.kind, field: d.field, ok: [...ok], at: unchanged ? old.at : now };
    if (d.key !== undefined) unit.key = d.key;
    if (d.deleted) unit.deleted = true;
    else unit.value = d.value;
    if (d.pos !== undefined) unit.pos = d.pos;
    return unit;
  });
}

/* ------------------------------------------------------------------ recovery */

function currentValue(s: AppState, u: PendingUnit): unknown {
  const field = (s as unknown as Record<string, unknown>)[u.field];
  if (u.kind === "value") return field;
  if (u.kind === "entry") return field && typeof field === "object" ? (field as Record<string, unknown>)[u.key ?? ""] : undefined;
  return Array.isArray(field) ? field.find((item) => item && item.id === u.key) : undefined;
}

/**
 * Applies pending changes (from any number of pages) on top of the cloud copy `cloud`, which is
 * left untouched. For each unit the most recent change counts; it is applied only if the cloud
 * still holds a version it was made on top of.
 */
export function applyPendingChanges(cloud: AppState, journals: ReadonlyArray<PendingJournal>): { state: AppState; report: RecoveryReport } {
  const latest = new Map<string, PendingUnit>();
  for (const j of journals) {
    for (const u of j.units) {
      const id = unitId(u);
      const seen = latest.get(id);
      if (!seen || u.at > seen.at) latest.set(id, u);
    }
  }
  const report: RecoveryReport = { applied: 0, alreadyThere: 0, conflicts: [] };
  const out = { ...cloud } as unknown as Record<string, unknown>;
  const touched = new Set<string>();
  const own = (field: string, kind: UnitKind) => {
    if (!touched.has(field)) {
      touched.add(field);
      const v = out[field];
      out[field] = kind === "entry" ? { ...((v && typeof v === "object" ? v : {}) as object) } : Array.isArray(v) ? [...v] : [];
    }
    return out[field];
  };
  const newItems = new Map<string, PendingUnit[]>();

  for (const u of latest.values()) {
    const now = currentValue(cloud, u);
    const nowFp = fingerprint(now);
    const wantFp = u.deleted ? ABSENT : fingerprint(u.value);
    if (nowFp === wantFp) {
      report.alreadyThere++;
      continue;
    }
    if (!u.ok.includes(nowFp)) {
      report.conflicts.push({ kind: u.kind, field: u.field, ...(u.key !== undefined ? { key: u.key } : {}) });
      continue;
    }
    report.applied++;
    if (u.kind === "value") {
      out[u.field] = u.value;
    } else if (u.kind === "entry") {
      const map = own(u.field, "entry") as Record<string, unknown>;
      if (u.deleted) delete map[u.key ?? ""];
      else map[u.key ?? ""] = u.value;
    } else {
      const list = own(u.field, u.kind) as Array<{ id: string }>;
      const at = list.findIndex((item) => item && item.id === u.key);
      if (u.deleted) {
        if (at >= 0) list.splice(at, 1);
      } else if (at >= 0) {
        list[at] = u.value as { id: string };
      } else {
        newItems.set(u.field, [...(newItems.get(u.field) ?? []), u]);
      }
    }
  }
  // New records go at the end; new list items (newest first) go at the front, in this device's order.
  for (const [field, units] of newItems) {
    const list = own(field, "item") as unknown[];
    const values = [...units].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)).map((u) => u.value);
    if ((LIST_FIELDS as readonly string[]).includes(field)) list.unshift(...values);
    else list.push(...values);
  }
  return { state: out as unknown as AppState, report };
}

/* ------------------------------------------------------------------ device storage */

function isJournal(value: unknown, userId: string): value is PendingJournal {
  const j = value as PendingJournal;
  return !!j && j.v === 1 && j.uid === userId && typeof j.page === "string" && Array.isArray(j.units);
}

function accountKeys(userId: string): string[] {
  const keys: string[] = [];
  try {
    const prefix = accountPrefix(userId);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
  } catch {
    /* storage unavailable */
  }
  return keys;
}

/** Every page's pending changes for this account kept on this device (unreadable ones skipped). */
export function readPendingJournals(userId: string): PendingJournal[] {
  const out: PendingJournal[] = [];
  for (const key of accountKeys(userId)) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) ?? "null");
      if (isJournal(parsed, userId)) out.push(parsed);
    } catch {
      /* damaged entry: ignored */
    }
  }
  return out;
}

/** Removes the account's pending changes kept by the given pages (all pages when omitted). */
export function removePendingJournals(userId: string, pages?: ReadonlyArray<string>): void {
  for (const key of accountKeys(userId)) {
    if (pages && !pages.some((p) => key === pendingKey(userId, p))) continue;
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}
