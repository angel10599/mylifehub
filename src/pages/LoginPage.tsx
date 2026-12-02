import { AlertTriangle, ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Lock, Mail, Sparkles, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { takeAccountDeletedNotice } from "../data/accountDeletion";
import { Navigate, useLocation } from "react-router-dom";
import { formatAuthError, getRememberedEmail, useAuth } from "../auth/AuthContext";
import { Logo, Sparkle } from "../components/illustrations/Shapes";
import { Ambient } from "../components/shell/Ambient";
import { Checkbox } from "../components/ui/Controls";
import { cx } from "../lib/format";

type AuthMode = "login" | "signup" | "reset";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden className="flex-none">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.39 3.62v3.01h3.87c2.26-2.08 3.58-5.15 3.58-8.84Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.87-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.27V6.62H1.27a12 12 0 0 0 0 10.76l4-3.11Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4 3.11C6.22 6.88 8.87 4.77 12 4.77Z"
      />
    </svg>
  );
}

export default function LoginPage() {
  const {
    user,
    loading,
    hydrating,
    onboarding,
    isConfigured,
    missingEnvKeys,
    hasPendingGoogleLink,
    loginWithEmail,
    signupWithEmail,
    loginWithGoogle,
    sendPasswordReset,
  } = useAuth();

  const loc = useLocation();
  const redirectTarget = (loc.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const redirectTo = redirectTarget?.pathname && redirectTarget.pathname !== "/login"
    ? `${redirectTarget.pathname}${redirectTarget.search ?? ""}`
    : "/";

  const [mode, setMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(() => getRememberedEmail());
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(() => takeAccountDeletedNotice());

  // Signed in: the route guard shows the loading screen while this account's data loads,
  // then onboarding (new accounts) or the page they came for.
  if (!loading && user) {
    const destination = !hydrating && onboarding && !onboarding.completed ? "/onboarding" : redirectTo;
    return <Navigate to={destination} replace />;
  }

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
    setShowPassword(false);
    if (next !== "signup") setConfirmPassword("");
  };

  const validateFields = (): string | null => {
    if (mode === "signup" && !name.trim()) {
      return "Please enter your name so we know what to call you.";
    }
    if (!EMAIL_RE.test(email.trim())) {
      return "Please enter a valid email address.";
    }
    if (mode !== "reset") {
      if (password.length < 6) {
        return "Password must be at least 6 characters long.";
      }
      if (mode === "signup" && password !== confirmPassword) {
        return "Passwords do not match. Please check and try again.";
      }
    }
    return null;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!isConfigured) {
      setError("Firebase is not configured yet. Add your Firebase keys to .env.local first.");
      return;
    }

    const validationErr = validateFields();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setBusy("email");
    try {
      if (mode === "login") {
        await loginWithEmail(email, password, rememberMe);
      } else if (mode === "signup") {
        await signupWithEmail(name, email, password, rememberMe);
      } else {
        await sendPasswordReset(email);
        setNotice(`Password reset link sent to ${email.trim()}. Check your inbox (and spam folder).`);
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setNotice(null);
    if (!isConfigured) {
      setError("Firebase is not configured yet. Add your Firebase keys to .env.local first.");
      return;
    }
    setBusy("google");
    try {
      await loginWithGoogle(rememberMe);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(null);
    }
  };

  const heading =
    mode === "login"
      ? "Welcome Back! ♡"
      : mode === "signup"
        ? "Create Your Space ♡"
        : "Reset Password ♡";

  const subtitle =
    mode === "login"
      ? "Your little space for a more organized life."
      : mode === "signup"
        ? "Start organizing your tasks, plans, and dreams."
        : "Enter your email and we'll send a recovery link.";

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden px-4 py-10 sm:px-6">
      <Ambient />

      <main className="relative z-10 w-full max-w-[460px]">
        {/* Decorative floating kawaii sparkles around card */}
        <Sparkle size={18} className="bob pointer-events-none absolute -top-5 -left-3 opacity-80" color="var(--c-secondary)" />
        <Sparkle size={14} className="bob pointer-events-none absolute top-10 -right-4 opacity-75" color="var(--c-primary)" />

        <section className="glass-strong relative overflow-hidden rounded-[var(--r-lg)] p-6 sm:p-8">
          {/* Header & Official Brand Logo */}
          <div className="mb-6 flex flex-col items-center text-center">
            <div className="mb-3 flex items-center justify-center">
              <Logo size={74} alt="MyLifeHub" />
            </div>
            <h1 className="font-display text-[1.75rem] leading-tight font-semibold tracking-tight sm:text-[1.95rem]">
              {heading}
            </h1>
            <p className="text-soft mt-1.5 max-w-[34ch] text-sm leading-relaxed">
              {subtitle}
            </p>
          </div>

          {!isConfigured && (
            <div
              role="alert"
              className="mb-5 rounded-[var(--r-md)] border border-[color-mix(in_srgb,#e9a312_45%,transparent)] bg-[color-mix(in_srgb,#e9a312_12%,var(--c-glass))] p-3.5 text-left text-xs leading-relaxed"
            >
              <p className="flex items-center gap-1.5 font-semibold text-[color-mix(in_srgb,#9f6800_75%,var(--c-text))]">
                <AlertTriangle size={15} className="flex-none" /> Firebase configuration required
              </p>
              <p className="text-soft mt-1">
                Copy <code className="font-mono">.env.example</code> to <code className="font-mono">.env.local</code> and add your Firebase Web App credentials:{" "}
                <span className="font-mono text-[0.7rem]">{missingEnvKeys.join(", ")}</span>.
              </p>
            </div>
          )}

          {hasPendingGoogleLink && (
            <div
              role="status"
              className="mb-4 rounded-[var(--r-sm)] border border-[color-mix(in_srgb,var(--c-primary)_40%,transparent)] bg-[var(--tint)] p-3 text-xs leading-relaxed"
            >
              Sign in with your email and password below to automatically link your Google account.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-[var(--r-sm)] border border-[color-mix(in_srgb,#e5687e_45%,transparent)] bg-[color-mix(in_srgb,#f08a8a_14%,var(--c-glass))] px-3.5 py-2.5 text-xs leading-relaxed text-[#b9374c] dark:text-[#ffb4bf]"
            >
              <AlertTriangle size={15} className="mt-0.5 flex-none" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded-[var(--r-sm)] border border-[color-mix(in_srgb,#22a876_40%,transparent)] bg-[color-mix(in_srgb,#22a876_12%,var(--c-glass))] px-3.5 py-2.5 text-xs leading-relaxed text-[#187b56] dark:text-[#86ecc2]"
            >
              <CheckCircle2 size={15} className="mt-0.5 flex-none" />
              <span>{notice}</span>
            </div>
          )}

          {/* Option 1: Email Authentication Form */}
          <form onSubmit={handleSubmit} noValidate className="grid gap-4">
            {mode === "signup" && (
              <div>
                <label className="field-label" htmlFor="auth-name">
                  Display name
                </label>
                <div className="relative">
                  <UserRound size={16} className="text-soft pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2" />
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    className="input !pl-10"
                    placeholder="Your name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={busy !== null}
                    maxLength={50}
                  />
                </div>
              </div>
            )}

            <div>
              <label className="field-label" htmlFor="auth-email">
                Email address
              </label>
              <div className="relative">
                <Mail size={16} className="text-soft pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  className="input !pl-10"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={busy !== null}
                />
              </div>
            </div>

            {mode !== "reset" && (
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="field-label !mb-0" htmlFor="auth-password">
                    Password
                  </label>
                  {mode === "login" && (
                    <button
                      type="button"
                      onClick={() => switchMode("reset")}
                      className="text-xs font-medium text-primary underline-offset-2 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock size={16} className="text-soft pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2" />
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    className="input !pr-11 !pl-10"
                    placeholder={mode === "signup" ? "At least 6 characters" : "Enter your password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={busy !== null}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="btn btn-ghost btn-icon btn-sm absolute top-1/2 right-1.5 -translate-y-1/2"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            )}

            {mode === "signup" && (
              <div>
                <label className="field-label" htmlFor="auth-confirm">
                  Confirm password
                </label>
                <div className="relative">
                  <KeyRound size={16} className="text-soft pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2" />
                  <input
                    id="auth-confirm"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    className="input !pl-10"
                    placeholder="Re-enter your password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={busy !== null}
                  />
                </div>
              </div>
            )}

            {mode !== "reset" && (
              <div className="flex items-center justify-between gap-3 pt-0.5">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm select-none">
                  <Checkbox
                    checked={rememberMe}
                    onChange={() => setRememberMe((r) => !r)}
                    label="Remember me on this browser"
                    size={20}
                  />
                  <span className="text-soft text-[0.84rem]">Remember me</span>
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={busy !== null || !isConfigured}
              className="btn btn-primary mt-1 w-full !min-h-[46px] text-[0.95rem] font-semibold"
            >
              {busy === "email" ? (
                <>
                  <Loader2 size={17} className="animate-spin" />
                  {mode === "login"
                    ? "Signing in..."
                    : mode === "signup"
                      ? "Creating account..."
                      : "Sending link..."}
                </>
              ) : mode === "login" ? (
                <>
                  <Sparkles size={16} /> Log in
                </>
              ) : mode === "signup" ? (
                <>
                  <Sparkles size={16} /> Create account
                </>
              ) : (
                "Send password reset link"
              )}
            </button>
          </form>

          {/* Elegant OR divider & Option 2: Google Login */}
          {mode !== "reset" && (
            <>
              <div className="my-5 flex items-center gap-3" aria-hidden>
                <span className="h-px flex-1 bg-[var(--line)]" />
                <span className="text-soft text-[0.72rem] font-semibold tracking-widest uppercase">OR</span>
                <span className="h-px flex-1 bg-[var(--line)]" />
              </div>

              <button
                type="button"
                onClick={handleGoogle}
                disabled={busy !== null || !isConfigured}
                className={cx(
                  "btn w-full !min-h-[46px] justify-center gap-2.5 bg-[color-mix(in_srgb,var(--c-glass)_82%,transparent)] text-[0.94rem] font-medium hover:bg-[color-mix(in_srgb,var(--c-glass)_96%,transparent)]",
                )}
              >
                {busy === "google" ? (
                  <>
                    <Loader2 size={17} className="animate-spin" /> Connecting to Google...
                  </>
                ) : (
                  <>
                    <GoogleLogo /> Continue with Google
                  </>
                )}
              </button>
            </>
          )}

          {/* Bottom mode navigation */}
          <div className="mt-6 border-t border-[var(--line)] pt-4 text-center text-sm">
            {mode === "login" ? (
              <p className="text-soft">
                New to MyLifeHub?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signup")}
                  className="font-semibold text-primary underline-offset-2 hover:underline"
                >
                  Create an account
                </button>
              </p>
            ) : mode === "signup" ? (
              <p className="text-soft">
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className="font-semibold text-primary underline-offset-2 hover:underline"
                >
                  Log in
                </button>
              </p>
            ) : (
              <button
                type="button"
                onClick={() => switchMode("login")}
                className="inline-flex items-center gap-1.5 font-semibold text-primary underline-offset-2 hover:underline"
              >
                <ArrowLeft size={14} /> Back to login
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
