import {
  createUserWithEmailAndPassword,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  OAuthProvider,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type AuthCredential,
  type User,
} from "firebase/auth";
import { clearIndexedDbPersistence, terminate } from "firebase/firestore";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccountDeletionError,
  ACCOUNT_DELETED_PARAM,
  deleteAccountCompletely,
  reauthenticateForDeletion,
  type DeletionStep,
  type ReauthMethod,
} from "../data/accountDeletion";
import { saveUserOnboarding, syncUserProfile } from "../data/firestoreSync";
import { clearOnboardingDraft, saveOnboardingDraft } from "../data/onboarding";
import {
  AccountDeletionPendingError,
  applyOnboardingPreferences,
  bindAuthenticatedUser,
  clearAuthenticatedSession,
  describeLoadError,
  flushCloudSync,
  forgetAccountLocally,
  suspendForAccountDeletion,
  getStorageError,
  initializeNewWorkspace,
  isWorkspacePending,
  StaleSessionError,
  type SaveReport,
} from "../data/store";
import type { OnboardingProfile } from "../data/types";
import { auth, db, googleProvider, isFirebaseConfigured, missingFirebaseEnvKeys } from "../lib/firebase";
import { announceSignOut, forgetSavedSignIns, hasRememberedSignIn, hasTabOnlySignIn, onSignOutElsewhere, signInPersistence } from "./savedSignIn";

const REMEMBERED_EMAIL_KEY = "mylifehub:rememberedEmail";

export function formatAuthError(err: unknown): string {
  const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
  switch (code) {
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password. Please check your details and try again.";
    case "auth/user-disabled":
      return "This account has been disabled. Please contact support.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in or resetting your password.";
    case "auth/weak-password":
      return "Please choose a stronger password (at least 6 characters).";
    case "auth/too-many-requests":
      return "Too many attempts right now. Please wait a moment and try again.";
    case "auth/popup-closed-by-user":
      return "Google sign-in was cancelled before finishing.";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in popup. Please allow popups for this site and try again.";
    case "auth/unauthorized-domain":
      return "This domain isn't authorized in Firebase Console (Authentication → Settings → Authorized domains).";
    case "auth/account-exists-with-different-credential":
      return "An account already exists with this email using a password. Sign in with your email and password to link Google automatically.";
    case "auth/credential-already-in-use":
      return "This Google account is already linked to another MyLifeHub user.";
    case "auth/provider-already-linked":
      return "Google sign-in is already linked to your account.";
    case "auth/network-request-failed":
      return "Network error — please check your internet connection and try again.";
    case "auth/operation-not-allowed":
      return "This sign-in method isn't enabled yet in your Firebase Console (Authentication → Sign-in method).";
    default:
      return err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
  }
}

export function getRememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveRememberedEmail(email: string, remember: boolean) {
  try {
    if (remember && email.trim()) {
      localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim());
    } else {
      localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    }
  } catch {
    /* ignore */
  }
}

/**
 * Where the signed-in account's workspace is:
 * - idle: nobody is signed in
 * - loading: signing in / restoring / switching accounts (the account's data is being loaded)
 * - setup: a brand-new account; its workspace is created when onboarding finishes
 * - initializing: creating the workspace after onboarding
 * - ready: the account's own workspace is loaded
 * - error: loading or setup failed (see `workspaceError`); nothing is shown or saved until Retry
 * - deletion-pending: the account's deletion started but didn't finish; its data is locked until
 *   the user finishes deleting it
 */
export type WorkspacePhase = "idle" | "loading" | "setup" | "initializing" | "ready" | "error" | "deletion-pending";
export type LoadingReason = "sign-in" | "switch" | "restore";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  /** Loading or initializing the workspace (kept for older callers; prefer `phase`). */
  hydrating: boolean;
  /** The workspace load/setup error, if any (kept for older callers; prefer `workspaceError`). */
  syncError: string | null;
  phase: WorkspacePhase;
  loadingReason: LoadingReason;
  /**
   * The app opened with a saved session (this page load started signed in, and the account hasn't
   * changed since). Its workspace then loads behind page skeletons instead of the cat screen.
   */
  openedWithSession: boolean;
  workspaceError: string | null;
  /** Loads the signed-in account's workspace again after an error. */
  retryWorkspace: () => void;
  /** Creates the workspace of an account that finished onboarding but has none yet. */
  initializePendingWorkspace: () => Promise<void>;
  onboarding: OnboardingProfile | null;
  hadExistingWorkspace: boolean;
  isConfigured: boolean;
  missingEnvKeys: string[];
  hasPendingGoogleLink: boolean;
  loginWithEmail: (email: string, password: string, rememberMe: boolean) => Promise<void>;
  signupWithEmail: (name: string, email: string, password: string, rememberMe: boolean) => Promise<void>;
  loginWithGoogle: (rememberMe: boolean) => Promise<void>;
  linkGoogleAccount: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  saveOnboardingProgress: (profile: OnboardingProfile) => void;
  completeOnboarding: (profile: OnboardingProfile, options?: { preserveExistingFinancial?: boolean }) => Promise<void>;
  /**
   * Uploads what's waiting, signs out and removes every saved sign-in of the account from this
   * browser (its other open tabs log out too). Resolves with what the cloud confirmed before signing out.
   */
  logout: () => Promise<SaveReport>;
  /** Confirms it's really the signed-in owner (password or Google) right before deleting the account. */
  reauthenticate: (method: ReauthMethod, password?: string) => Promise<void>;
  /**
   * Permanently deletes the signed-in account: all its data (verified gone), then this device's
   * copy, then the sign-in account; then opens the sign-in page. Throws AccountDeletionError if
   * any step didn't complete (never reports success otherwise). Resumes an unfinished deletion.
   */
  deleteAccount: (onProgress?: (step: DeletionStep) => void) => Promise<void>;
  /** Why the last account deletion didn't finish (shown on the "finish deleting" screen). */
  deletionError: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [phase, setPhase] = useState<WorkspacePhase>(isFirebaseConfigured ? "loading" : "idle");
  const [loadingReason, setLoadingReason] = useState<LoadingReason>("restore");
  const [openedWithSession, setOpenedWithSession] = useState(false);
  const firstAuthEventRef = useRef(true);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingProfile | null>(null);
  const [hadExistingWorkspace, setHadExistingWorkspace] = useState<boolean>(false);
  const [hasPendingGoogleLink, setHasPendingGoogleLink] = useState(false);
  const [deletionError, setDeletionError] = useState<string | null>(null);
  const pendingCredentialRef = useRef<AuthCredential | null>(null);
  /**
   * Bumped on every sign-in, sign-out and account switch. A load or setup applies its result
   * only if no newer one started meanwhile, so a slow response can't show another account's data.
   */
  const generationRef = useRef(0);
  const lastUidRef = useRef<string | null>(null);

  const loadWorkspace = useCallback(async (nextUser: User, reason: LoadingReason) => {
    const generation = ++generationRef.current;
    setLoadingReason(reason);
    setWorkspaceError(null);
    setPhase("loading");
    try {
      const res = await bindAuthenticatedUser(nextUser);
      if (generation !== generationRef.current) return;
      setOnboarding(res.onboarding);
      setHadExistingWorkspace(res.hadExistingWorkspace);
      setPhase(res.workspaceReady ? "ready" : "setup");
    } catch (err) {
      if (generation !== generationRef.current || err instanceof StaleSessionError) return;
      if (err instanceof AccountDeletionPendingError) {
        setWorkspaceError(null);
        setPhase("deletion-pending");
        return;
      }
      setWorkspaceError(describeLoadError(err));
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      setPhase("idle");
      return;
    }

    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      const firstEvent = firstAuthEventRef.current;
      firstAuthEventRef.current = false;

      if (!nextUser) {
        setOpenedWithSession(false);
        generationRef.current += 1;
        lastUidRef.current = null;
        setUser(null);
        setOnboarding(null);
        setHadExistingWorkspace(false);
        setWorkspaceError(null);
        setPhase("idle");
        setLoading(false);
        await clearAuthenticatedSession();
        return;
      }

      const reason: LoadingReason = !lastUidRef.current ? "sign-in" : lastUidRef.current !== nextUser.uid ? "switch" : "restore";
      // Signed in when the app opened: a restored session. Signing in or switching later isn't one.
      if (firstEvent) setOpenedWithSession(true);
      else if (reason !== "restore") setOpenedWithSession(false);
      lastUidRef.current = nextUser.uid;
      // Forget the previous account's onboarding right away; nothing of it may carry over.
      setOnboarding(null);
      setHadExistingWorkspace(false);
      setUser(nextUser);
      setLoading(false);
      await loadWorkspace(nextUser, reason);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadWorkspace]);

  // The account logged out in another tab. A sign-in kept for all tabs ("Remember me") was removed
  // there, and Firebase signs this tab out by itself. One kept for this tab only would stay open:
  // it logs out here too, after uploading this tab's waiting changes. Not if the account has been
  // signed in again (for all tabs) meanwhile.
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;
    const firebaseAuth = auth;
    const stillOpenHereOnly = async (uid: string) =>
      firebaseAuth.currentUser?.uid === uid && hasTabOnlySignIn(uid) && !(await hasRememberedSignIn(uid));
    return onSignOutElsewhere((uid) => {
      void (async () => {
        if (!(await stillOpenHereOnly(uid))) return;
        await clearAuthenticatedSession();
        if (await stillOpenHereOnly(uid)) await signOut(firebaseAuth);
      })().catch(() => {});
    });
  }, []);

  const retryWorkspace = useCallback(() => {
    const currentUser = auth?.currentUser;
    if (currentUser) void loadWorkspace(currentUser, "restore");
  }, [loadWorkspace]);

  /** Creates the new account's workspace with the given onboarding answers; throws on failure. */
  const runInitialization = useCallback(async (profile: OnboardingProfile) => {
    const currentUser = auth?.currentUser;
    if (!currentUser) throw new Error("You're signed out. Please sign in again to finish setting up.");
    const generation = generationRef.current;
    await initializeNewWorkspace(currentUser, profile);
    if (generation !== generationRef.current) throw new StaleSessionError();
    setOnboarding(profile);
    setHadExistingWorkspace(false);
    setPhase("ready");
  }, []);

  const initializePendingWorkspace = useCallback(async () => {
    if (!onboarding) return;
    const generation = generationRef.current;
    setWorkspaceError(null);
    setPhase("initializing");
    try {
      await runInitialization(onboarding);
    } catch (err) {
      if (generation !== generationRef.current || err instanceof StaleSessionError) return;
      setWorkspaceError(describeLoadError(err, "save"));
      setPhase("error");
    }
  }, [onboarding, runInitialization]);

  const ensureConfigured = useCallback(() => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error("Firebase is not configured yet. Add your VITE_FIREBASE_* keys to .env.local.");
    }
    return auth;
  }, []);

  /** Where the sign-in is kept: for all of this site's tabs with "Remember me", for this tab only without it (see savedSignIn.ts). */
  const applyPersistence = useCallback(async (rememberMe: boolean) => {
    const firebaseAuth = ensureConfigured();
    await setPersistence(firebaseAuth, await signInPersistence(rememberMe));
  }, [ensureConfigured]);

  const tryLinkPendingGoogle = useCallback(async (signedInUser: User) => {
    const pending = pendingCredentialRef.current;
    if (!pending) return;
    try {
      await linkWithCredential(signedInUser, pending);
      await syncUserProfile(signedInUser);
      setUser({ ...signedInUser } as User);
    } finally {
      pendingCredentialRef.current = null;
      setHasPendingGoogleLink(false);
    }
  }, []);

  const loginWithEmail = useCallback(
    async (email: string, password: string, rememberMe: boolean) => {
      const firebaseAuth = ensureConfigured();
      await applyPersistence(rememberMe);
      const cred = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
      saveRememberedEmail(email, rememberMe);
      await tryLinkPendingGoogle(cred.user);
    },
    [ensureConfigured, applyPersistence, tryLinkPendingGoogle],
  );

  const signupWithEmail = useCallback(
    async (name: string, email: string, password: string, rememberMe: boolean) => {
      const firebaseAuth = ensureConfigured();
      await applyPersistence(rememberMe);
      const cred = await createUserWithEmailAndPassword(firebaseAuth, email.trim(), password);
      const trimmedName = name.trim();
      if (trimmedName) {
        await updateProfile(cred.user, { displayName: trimmedName });
        // The profile may have been saved before the name was set; store the name too.
        void syncUserProfile(cred.user).catch(() => {});
      }
      saveRememberedEmail(email, rememberMe);
    },
    [ensureConfigured, applyPersistence],
  );

  const loginWithGoogle = useCallback(
    async (rememberMe: boolean) => {
      const firebaseAuth = ensureConfigured();
      if (!googleProvider) throw new Error("Google provider is not initialized.");
      await applyPersistence(rememberMe);
      try {
        await signInWithPopup(firebaseAuth, googleProvider);
      } catch (err) {
        const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
        if (code === "auth/account-exists-with-different-credential") {
          const pending = OAuthProvider.credentialFromError(err as never);
          if (pending) {
            pendingCredentialRef.current = pending;
            setHasPendingGoogleLink(true);
          }
        }
        throw err;
      }
    },
    [ensureConfigured, applyPersistence],
  );

  const linkGoogleAccount = useCallback(async () => {
    const firebaseAuth = ensureConfigured();
    if (!firebaseAuth.currentUser || !googleProvider) {
      throw new Error("You must be signed in to link Google.");
    }
    const result = await linkWithPopup(firebaseAuth.currentUser, googleProvider);
    await syncUserProfile(result.user);
    setUser(firebaseAuth.currentUser);
  }, [ensureConfigured]);

  const sendPasswordReset = useCallback(
    async (email: string) => {
      const firebaseAuth = ensureConfigured();
      await sendPasswordResetEmail(firebaseAuth, email.trim());
    },
    [ensureConfigured],
  );

  const saveOnboardingProgress = useCallback(
    (profile: OnboardingProfile) => {
      const currentUser = auth?.currentUser ?? user;
      if (!currentUser) return;
      const stamped: OnboardingProfile = {
        ...profile,
        updatedAt: new Date().toISOString(),
      };
      setOnboarding(stamped);
      saveOnboardingDraft(currentUser.uid, stamped);
      void saveUserOnboarding(currentUser, stamped).catch(() => {});
    },
    [user],
  );

  /**
   * Finishes onboarding. For a new account this creates its workspace (clean, with these answers)
   * and resolves only when the workspace and answers are stored in the cloud. For an existing
   * workspace it applies the answers and waits until they're synced. Throws on failure, so the
   * caller can show an error with Retry instead of opening an incomplete Dashboard.
   */
  const completeOnboarding = useCallback(
    async (profile: OnboardingProfile, options?: { preserveExistingFinancial?: boolean }) => {
      const currentUser = auth?.currentUser ?? user;
      if (!currentUser) throw new Error("You're signed out. Please sign in again to finish setting up.");
      const now = new Date().toISOString();
      const finalized: OnboardingProfile = {
        ...profile,
        completed: true,
        status: profile.status === "skipped" ? "skipped" : "completed",
        completedAt: profile.completedAt ?? now,
        updatedAt: now,
      };
      if (isWorkspacePending()) {
        await runInitialization(finalized);
        return;
      }
      const generation = generationRef.current;
      applyOnboardingPreferences(finalized, {
        preserveExistingFinancial: options?.preserveExistingFinancial ?? hadExistingWorkspace,
      });
      const [, synced] = await Promise.all([saveUserOnboarding(currentUser, finalized), flushCloudSync()]);
      if (generation !== generationRef.current) throw new StaleSessionError();
      if (!synced) throw new Error(getStorageError() ?? "Couldn't save your preferences to the cloud. Please try again.");
      saveOnboardingDraft(currentUser.uid, finalized);
      setOnboarding(finalized);
    },
    [user, hadExistingWorkspace, runInitialization],
  );

  const logout = useCallback(async () => {
    const firebaseAuth = ensureConfigured();
    const uid = firebaseAuth.currentUser?.uid ?? null;
    const report = await clearAuthenticatedSession();
    await signOut(firebaseAuth);
    // Firebase removes the sign-in only where it currently keeps it; a copy anywhere else (moved
    // there by Firebase, or left by an earlier version of the app) would open the account again.
    if (uid) {
      await forgetSavedSignIns(uid);
      announceSignOut(uid);
    }
    return report;
  }, [ensureConfigured]);

  const reauthenticate = useCallback(
    async (method: ReauthMethod, password?: string) => {
      const firebaseAuth = ensureConfigured();
      const current = firebaseAuth.currentUser;
      if (!current) throw new AccountDeletionError("signed-out", "You're signed out. Sign in again to delete your account.");
      await reauthenticateForDeletion(current, method, password);
    },
    [ensureConfigured],
  );

  const deleteAccount = useCallback(
    async (onProgress?: (step: DeletionStep) => void) => {
      const firebaseAuth = ensureConfigured();
      const current = firebaseAuth.currentUser;
      if (!current) throw new AccountDeletionError("signed-out", "You're signed out. Sign in again to delete your account.");
      const { uid, email } = current;
      let locked = false;
      setDeletionError(null);
      try {
        await deleteAccountCompletely(current, {
          onProgress,
          // From here the account can't be changed: stop syncing and ignore any load in flight.
          onLocked: () => {
            locked = true;
            generationRef.current += 1;
            suspendForAccountDeletion();
          },
          // All data is verified gone: forget the account on this device before its sign-in goes.
          beforeSignInDeletion: () => {
            forgetAccountLocally(uid);
            clearOnboardingDraft(uid);
            try {
              if (email && localStorage.getItem(REMEMBERED_EMAIL_KEY)?.toLowerCase() === email.toLowerCase()) {
                localStorage.removeItem(REMEMBERED_EMAIL_KEY);
              }
            } catch {
              /* ignore storage errors */
            }
          },
        });
      } catch (err) {
        // Started but unfinished: the account is locked; the app offers to finish it.
        if (locked && firebaseAuth.currentUser?.uid === uid) {
          setDeletionError(err instanceof Error ? err.message : "The deletion didn't finish.");
          setPhase("deletion-pending");
        }
        throw err;
      }
      // Deleted (deleting the sign-in account also signed it out). Clear the offline Firestore
      // cache and start over from the sign-in page, with nothing of the account in memory.
      try {
        await signOut(firebaseAuth);
      } catch {
        /* already signed out */
      }
      await forgetSavedSignIns(uid);
      if (db) {
        try {
          await terminate(db);
          await clearIndexedDbPersistence(db);
        } catch {
          /* another open tab still uses the cache; it's cleared when that tab is closed and reopened */
        }
      }
      window.location.replace(`/login?${ACCOUNT_DELETED_PARAM}=1`);
    },
    [ensureConfigured],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      hydrating: phase === "loading" || phase === "initializing",
      syncError: workspaceError,
      phase,
      loadingReason,
      openedWithSession,
      workspaceError,
      retryWorkspace,
      initializePendingWorkspace,
      onboarding,
      hadExistingWorkspace,
      isConfigured: isFirebaseConfigured,
      missingEnvKeys: missingFirebaseEnvKeys,
      hasPendingGoogleLink,
      loginWithEmail,
      signupWithEmail,
      loginWithGoogle,
      linkGoogleAccount,
      sendPasswordReset,
      saveOnboardingProgress,
      completeOnboarding,
      logout,
      reauthenticate,
      deleteAccount,
      deletionError,
    }),
    [
      user,
      loading,
      phase,
      loadingReason,
      openedWithSession,
      workspaceError,
      retryWorkspace,
      initializePendingWorkspace,
      onboarding,
      hadExistingWorkspace,
      hasPendingGoogleLink,
      loginWithEmail,
      signupWithEmail,
      loginWithGoogle,
      linkGoogleAccount,
      sendPasswordReset,
      saveOnboardingProgress,
      completeOnboarding,
      logout,
      reauthenticate,
      deleteAccount,
      deletionError,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
