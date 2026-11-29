import {
  browserLocalPersistence,
  browserSessionPersistence,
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
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { syncUserProfile } from "../data/firestoreSync";
import { bindAuthenticatedUser, clearAuthenticatedSession } from "../data/store";
import { auth, googleProvider, isFirebaseConfigured, missingFirebaseEnvKeys } from "../lib/firebase";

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

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  hydrating: boolean;
  syncError: string | null;
  isConfigured: boolean;
  missingEnvKeys: string[];
  hasPendingGoogleLink: boolean;
  loginWithEmail: (email: string, password: string, rememberMe: boolean) => Promise<void>;
  signupWithEmail: (name: string, email: string, password: string, rememberMe: boolean) => Promise<void>;
  loginWithGoogle: (rememberMe: boolean) => Promise<void>;
  linkGoogleAccount: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [hydrating, setHydrating] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [hasPendingGoogleLink, setHasPendingGoogleLink] = useState(false);
  const pendingCredentialRef = useRef<AuthCredential | null>(null);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return;
    }

    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setSyncError(null);

      if (!nextUser) {
        setUser(null);
        setHydrating(false);
        setLoading(false);
        await clearAuthenticatedSession();
        return;
      }

      setUser(nextUser);
      setHydrating(true);
      try {
        await bindAuthenticatedUser(nextUser);
      } catch (err) {
        if (active) {
          setSyncError(err instanceof Error ? err.message : "Could not load your Cloud Firestore data.");
        }
      } finally {
        if (active) {
          setHydrating(false);
          setLoading(false);
        }
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const ensureConfigured = useCallback(() => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error("Firebase is not configured yet. Add your VITE_FIREBASE_* keys to .env.local.");
    }
    return auth;
  }, []);

  const applyPersistence = useCallback(async (rememberMe: boolean) => {
    const firebaseAuth = ensureConfigured();
    await setPersistence(firebaseAuth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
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

  const logout = useCallback(async () => {
    const firebaseAuth = ensureConfigured();
    await clearAuthenticatedSession();
    await signOut(firebaseAuth);
  }, [ensureConfigured]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      hydrating,
      syncError,
      isConfigured: isFirebaseConfigured,
      missingEnvKeys: missingFirebaseEnvKeys,
      hasPendingGoogleLink,
      loginWithEmail,
      signupWithEmail,
      loginWithGoogle,
      linkGoogleAccount,
      sendPasswordReset,
      logout,
    }),
    [
      user,
      loading,
      hydrating,
      syncError,
      hasPendingGoogleLink,
      loginWithEmail,
      signupWithEmail,
      loginWithGoogle,
      linkGoogleAccount,
      sendPasswordReset,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
