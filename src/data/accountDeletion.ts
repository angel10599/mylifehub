import { deleteUser, EmailAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup, type User } from "firebase/auth";
import { googleProvider } from "../lib/firebase";
import { deleteAccountDocuments, markAccountDataDeleted, remainingAccountData, startAccountDeletion } from "./firestoreSync";

/**
 * Permanent account deletion on the Firebase Spark (free) plan: no server code. The signed-in owner's
 * app does the work, and the Firestore rules decide what it may do (firestore.rules, "Account
 * deletion"):
 *  1. Start: create accountDeletions/{uid}. The rules allow it only within 5 minutes of signing in;
 *     it can never be removed, and from then on nothing under users/{uid} can be created or changed.
 *  2. Delete every document under users/{uid} (each collection in batches, then the profile).
 *  3. Check on the server that nothing is left, and mark the record 'data-deleted'.
 *  4. Forget the account on this device (local cleanup, done by the caller).
 *  5. Delete the Firebase Authentication account (Firebase requires a recent sign-in for this too).
 * Success is reported only after step 5. Every step can run again: an interrupted deletion is
 * finished the next time the owner signs in. Images live in Firestore (users/{uid}/files), so
 * step 2 removes them; the project has no Cloud Storage bucket.
 */

export type ReauthMethod = "password" | "google";

/** How this account can prove it's really its owner (the sign-in methods it has). */
export function reauthMethodsFor(user: User): ReauthMethod[] {
  const ids = new Set(user.providerData.map((p) => p.providerId));
  const methods: ReauthMethod[] = [];
  if (ids.has("password") && user.email) methods.push("password");
  if (ids.has("google.com")) methods.push("google");
  return methods;
}

/** Re-authenticates the signed-in user right before deletion, then refreshes the ID token so it carries the new sign-in time. */
export async function reauthenticateForDeletion(user: User, method: ReauthMethod, password = ""): Promise<void> {
  if (method === "password") {
    if (!user.email) throw new Error("This account has no email address to verify.");
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
  } else {
    if (!googleProvider) throw new Error("Google sign-in isn't available.");
    await reauthenticateWithPopup(user, googleProvider);
  }
  await user.getIdToken(true);
}

/**
 * Why a deletion didn't complete:
 * - recent-login-required: confirm it's you again, then retry (the message says whether data was already deleted).
 * - incomplete: the deletion started; the account is locked and retrying finishes it.
 * - not-started: it couldn't be started (e.g. offline); nothing was deleted.
 * - signed-out: there's no signed-in account to delete.
 */
export type DeletionFailure = "recent-login-required" | "incomplete" | "not-started" | "signed-out";

export class AccountDeletionError extends Error {
  readonly kind: DeletionFailure;
  constructor(kind: DeletionFailure, message: string) {
    super(message);
    this.name = "AccountDeletionError";
    this.kind = kind;
  }
}

export type DeletionStep = "starting" | "deleting-data" | "verifying" | "removing-sign-in";

export interface DeletionHooks {
  /** The account is locked from here on (its deletion record exists). */
  onLocked?: () => void;
  onProgress?: (step: DeletionStep) => void;
  /** After all data is verified gone, right before the sign-in account is deleted: local cleanup. */
  beforeSignInDeletion?: () => void | Promise<void>;
  /** Tests only: runs after each deleted batch / before the sign-in account is deleted; throwing simulates an interruption. */
  testAfterBatch?: (collection: string) => void | Promise<void>;
  testBeforeSignInDeletion?: () => void | Promise<void>;
}

const codeOf = (err: unknown) => (typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "");

/**
 * Deletes the signed-in account and everything in it (steps above). Resolves only when the data is
 * verified gone and the sign-in account is deleted; otherwise throws an AccountDeletionError.
 */
export async function deleteAccountCompletely(user: User, hooks: DeletionHooks = {}): Promise<void> {
  const uid = user.uid;

  hooks.onProgress?.("starting");
  try {
    await startAccountDeletion(uid);
  } catch (err) {
    if (codeOf(err) === "permission-denied") {
      throw new AccountDeletionError("recent-login-required", "For your security, please confirm it's you again. Nothing was deleted.");
    }
    throw new AccountDeletionError("not-started", "Your account couldn't be deleted because the server couldn't be reached. Nothing was deleted. Please try again.");
  }
  hooks.onLocked?.();

  try {
    hooks.onProgress?.("deleting-data");
    await deleteAccountDocuments(uid, hooks.testAfterBatch);
    hooks.onProgress?.("verifying");
    const left = await remainingAccountData(uid);
    if (left.length) throw new Error(`Still stored: ${left.join(", ")}`);
    await markAccountDataDeleted(uid);
  } catch {
    throw new AccountDeletionError(
      "incomplete",
      "Your account was only partly deleted. It's locked, so nothing can be added to it. Try again to finish deleting it.",
    );
  }

  await hooks.beforeSignInDeletion?.();
  hooks.onProgress?.("removing-sign-in");
  try {
    await hooks.testBeforeSignInDeletion?.();
    await deleteUser(user);
  } catch (err) {
    if (codeOf(err) === "auth/requires-recent-login") {
      throw new AccountDeletionError(
        "recent-login-required",
        "All of your data has been deleted. To finish removing your sign-in account, please confirm it's you again.",
      );
    }
    throw new AccountDeletionError("incomplete", "All of your data has been deleted, but your sign-in account couldn't be removed yet. Try again to finish.");
  }
}

/** Added to the sign-in page's address when the app opens it right after deleting the account. */
export const ACCOUNT_DELETED_PARAM = "accountDeleted";
let deletedNotice: string | null | undefined;

/**
 * The "account deleted" message for the sign-in page, when it was opened right after a deletion
 * (its address carries ?accountDeleted=1). The marker is removed from the address at once, so a
 * reload or a bookmark doesn't show the message again. Read once per page load.
 */
export function takeAccountDeletedNotice(): string | null {
  if (deletedNotice !== undefined) return deletedNotice;
  deletedNotice = null;
  if (typeof window === "undefined") return deletedNotice;
  const url = new URL(window.location.href);
  if (url.searchParams.get(ACCOUNT_DELETED_PARAM) === "1") {
    url.searchParams.delete(ACCOUNT_DELETED_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    deletedNotice = "Your account has been permanently deleted, together with all of its data. You've been signed out.";
  }
  return deletedNotice;
}
