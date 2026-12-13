/*
 * The most each kind of field may hold. These are the limits of the Firestore security rules
 * (firestore.rules), which refuse anything larger, and Firestore's own 1 MiB limit per document.
 * Forms and the backup import check them before saving and say what's wrong, so the app never
 * sends something the cloud would refuse. (If something gets through anyway, the upload keeps
 * the rest saving and names what was refused; see syncWorkspaceDiff.)
 *
 * Text is counted the way the rules count it: in UTF-16 code units, which is JavaScript's
 * `length`. Most letters count 1; an emoji counts 2.
 */

/** Titles, names and places (the rules' isShortText). */
export const MAX_SHORT_TEXT = 2000;
/** Descriptions and notes on records (isLongText). */
export const MAX_LONG_TEXT = 100_000;
/** The text of a note or journal entry. */
export const MAX_NOTE_BODY = 500_000;
/** Web links (isUrl). */
export const MAX_URL = 8192;
/** Amounts of money (isMoney). */
export const MAX_MONEY = 1_000_000_000_000_000;
/** The income and budget answered during onboarding. */
export const MAX_ONBOARDING_MONEY = 1_000_000_000;
export const MAX_NOTE_TAGS = 500;
export const MAX_MILESTONES = 1000;
/** Savings contributions of one jar, payments of one bill. */
export const MAX_HISTORY = 10_000;
export const MAX_REMINDER_OFFSETS = 100;
export const MAX_CUSTOM_DATES = 1000;
/** Brain-dump notes kept at once. */
export const MAX_CAPTURES = 10_000;
/**
 * A record's size as the cloud stores it may be at most 1 MiB (1,048,576 bytes). It's measured as
 * its JSON in UTF-8: for the app's records that's a little more than Firestore counts (quotes,
 * commas and braces outweigh Firestore's 8 bytes per number), and the ~48 KB left below 1 MiB
 * covers the rest (its id, owner and upload time).
 */
export const MAX_RECORD_BYTES = 1_000_000;

const count = (n: number) => n.toLocaleString("en-US");

/** Whether `text` is longer than `max`. */
export function tooLong(text: string | null | undefined, max: number): boolean {
  return typeof text === "string" && text.length > max;
}

/** Labels that are plural ("The notes are too long"). */
const PLURAL_LABEL = /\b(details|notes)$/i;

/** E.g. "The title is too long (2,345 characters). The most allowed is 2,000." */
export function tooLongMessage(label: string, text: string, max: number): string {
  const verb = PLURAL_LABEL.test(label) ? "are" : "is";
  return `${label} ${verb} too long (${count(text.length)} characters). The most allowed is ${count(max)}.`;
}

/** Whether an amount is larger than the cloud accepts. */
export function tooMuchMoney(amount: number | null | undefined, max = MAX_MONEY): boolean {
  return typeof amount === "number" && amount > max;
}

export function tooMuchMoneyMessage(label: string, max = MAX_MONEY): string {
  return `${label} is too large. The most allowed is ${count(max)}.`;
}

/** Whether a web link is longer than the cloud accepts. */
export const linkTooLong = (link: string | null | undefined) => tooLong(link, MAX_URL);

/** A link the cloud accepts as one: "http://" or "https://" (lowercase, as the rules match it), then one line. */
export const isWebLink = (link: string) => /^https?:\/\/[^\n]+$/.test(link);

/** The link with its "http(s)://" written in lowercase (the cloud only accepts it that way). */
export const normalizeLinkScheme = (link: string) => link.replace(/^https?:\/\//i, (scheme) => scheme.toLowerCase());

export function linkTooLongMessage(link: string): string {
  return `That link is too long (${count(link.length)} characters). The most allowed is ${count(MAX_URL)}.`;
}

/**
 * A newly chosen picture is uploaded on its own (as a file); the record then keeps only a "file:…"
 * reference to it, at most 70 characters long (the rules' limit). This stands in for it.
 */
const PICTURE_REF = `file:${"x".repeat(65)}`;

/**
 * The record as it will be stored once its new inline picture ("data:…") is uploaded as a file,
 * for measuring its size. Only for a picture that is new (chosen in a form, or in a backup being
 * restored): an older record may still keep its inline picture in the cloud, which counts in full.
 */
export function withPictureAsFile<T>(record: T): T {
  if (!record || typeof record !== "object" || Array.isArray(record)) return record;
  const r = record as Record<string, unknown>;
  return typeof r.image === "string" && r.image.startsWith("data:") ? ({ ...r, image: PICTURE_REF } as T) : record;
}

/** The size of a record as the cloud would store it, in bytes (an estimate; see MAX_RECORD_BYTES). */
export function recordBytes(record: unknown): number {
  return new TextEncoder().encode(JSON.stringify(record) ?? "").length;
}

export const recordTooLarge = (record: unknown) => recordBytes(record) > MAX_RECORD_BYTES;

/**
 * Whether the account-wide workspace document (settings, brain dump, notification and alarm
 * states: the given `fields` of `s`) would be larger than the cloud accepts.
 */
export function workspaceTooLarge(s: object, fields: readonly string[]): boolean {
  const all = s as Record<string, unknown>;
  return recordTooLarge(Object.fromEntries(fields.map((f) => [f, all[f]])));
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function recordTooLargeMessage(noun: string, record: unknown): string {
  return `This ${noun} is too large to save to your account (${megabytes(recordBytes(record))}). The most one ${noun} can hold is about 1 MB.`;
}

/* ------------------------------------------------------------------ */
/* Records: what's checked, and what to call them                      */
/* ------------------------------------------------------------------ */

export const LIMITED_COLLECTIONS = ["tasks", "events", "reminders", "savings", "bills", "expenses", "wishlist", "goals", "notes"] as const;
export type LimitedCollection = (typeof LIMITED_COLLECTIONS)[number];

type Check =
  | { kind: "text"; field: string; label: string; max: number }
  | { kind: "money"; field: string; label: string }
  | { kind: "list"; field: string; label: string; max: number }
  | { kind: "link"; field: string; label: string };

const text = (field: string, label: string, max: number): Check => ({ kind: "text", field, label, max });
const moneyField = (field: string, label: string): Check => ({ kind: "money", field, label });
const list = (field: string, label: string, max: number): Check => ({ kind: "list", field, label, max });
const link = (field: string, label: string): Check => ({ kind: "link", field, label });

/** The fields the rules limit, per kind of record. (Exported for the test comparing it with firestore.rules.) */
export const RECORD_CHECKS: Readonly<Record<LimitedCollection, readonly Check[]>> = {
  tasks: [text("title", "The title", MAX_SHORT_TEXT), text("description", "The details", MAX_LONG_TEXT)],
  events: [text("title", "The title", MAX_SHORT_TEXT), text("location", "The place", MAX_SHORT_TEXT), text("notes", "The notes", MAX_LONG_TEXT)],
  reminders: [
    text("title", "The title", MAX_SHORT_TEXT),
    text("notes", "The notes", MAX_LONG_TEXT),
    list("offsets", "Reminder times", MAX_REMINDER_OFFSETS),
    list("customDates", "Custom dates", MAX_CUSTOM_DATES),
  ],
  savings: [
    text("name", "The name", MAX_SHORT_TEXT),
    moneyField("target", "The target"),
    text("description", "The description", MAX_LONG_TEXT),
    list("history", "Contributions", MAX_HISTORY),
    link("image", "The picture link"),
  ],
  bills: [
    text("name", "The name", MAX_SHORT_TEXT),
    moneyField("amount", "The amount"),
    text("notes", "The notes", MAX_LONG_TEXT),
    list("offsets", "Reminder days", MAX_REMINDER_OFFSETS),
    list("history", "Payments", MAX_HISTORY),
  ],
  expenses: [text("title", "The title", MAX_SHORT_TEXT), moneyField("amount", "The amount"), text("note", "The note", MAX_LONG_TEXT)],
  wishlist: [
    text("name", "The name", MAX_SHORT_TEXT),
    moneyField("price", "The price"),
    moneyField("previousPrice", "The previous price"),
    link("link", "The product link"),
    text("notes", "The notes", MAX_LONG_TEXT),
    link("image", "The picture link"),
  ],
  goals: [
    text("title", "The title", MAX_SHORT_TEXT),
    text("description", "The description", MAX_LONG_TEXT),
    text("notes", "The notes", MAX_LONG_TEXT),
    list("milestones", "Milestones", MAX_MILESTONES),
    link("image", "The picture link"),
  ],
  notes: [text("title", "The title", MAX_SHORT_TEXT), text("body", "The text", MAX_NOTE_BODY), list("tags", "Tags", MAX_NOTE_TAGS)],
};

const RECORD_NOUNS: Record<LimitedCollection, string> = {
  tasks: "task",
  events: "event",
  reminders: "reminder",
  savings: "savings goal",
  bills: "bill",
  expenses: "expense",
  wishlist: "wishlist item",
  goals: "goal",
  notes: "note",
};

export function isLimitedCollection(name: string): name is LimitedCollection {
  return (LIMITED_COLLECTIONS as readonly string[]).includes(name);
}

/** What a record is called in messages: "task", "journal entry", … */
export function recordNoun(collection: LimitedCollection, record?: unknown): string {
  if (collection === "notes" && (record as { kind?: unknown } | undefined)?.kind === "journal") return "journal entry";
  return RECORD_NOUNS[collection];
}

/** A short quote of the record's title, name or first line, for naming it in messages ("" if none). */
export function recordTitle(record: unknown): string {
  const r = (record ?? {}) as Record<string, unknown>;
  const raw = [r.title, r.name, r.body].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  const first = (raw ?? "").trim().split("\n")[0].trim();
  return first.length > 40 ? `${first.slice(0, 40).trimEnd()}…` : first;
}

/** E.g. `the task "Buy milk"`. */
export function describeRecord(collection: LimitedCollection, record: unknown): string {
  const title = recordTitle(record);
  return `the ${recordNoun(collection, record)}${title ? ` “${title}”` : ""}`;
}

/**
 * Everything about a record that the cloud would refuse because it's too long or too large, as
 * sentences for the user (empty when it's fine).
 */
export function recordProblems(collection: LimitedCollection, record: unknown): string[] {
  const r = (record ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  for (const c of RECORD_CHECKS[collection]) {
    const v = r[c.field];
    if (c.kind === "text" && typeof v === "string" && tooLong(v, c.max)) problems.push(tooLongMessage(c.label, v, c.max));
    else if (c.kind === "money" && typeof v === "number" && tooMuchMoney(v)) problems.push(tooMuchMoneyMessage(c.label));
    else if (c.kind === "list" && Array.isArray(v) && v.length > c.max) problems.push(`${c.label}: ${count(v.length)}. The most allowed is ${count(c.max)}.`);
    else if (c.kind === "link" && typeof v === "string" && v !== "" && !/^(file|data):/.test(v)) {
      // Uploaded pictures are "file:…" references; anything else must be a web link.
      if (!isWebLink(v)) problems.push(`${c.label} must start with http:// or https://.`);
      else if (linkTooLong(v)) problems.push(`${c.label} is too long (${count(v.length)} characters). The most allowed is ${count(MAX_URL)}.`);
    }
  }
  if (!problems.length && recordTooLarge(record)) problems.push(recordTooLargeMessage(recordNoun(collection, record), record));
  return problems;
}
