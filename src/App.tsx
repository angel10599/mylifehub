import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AuthProvider, useAuth, type LoadingReason } from "./auth/AuthContext";
import { useConfirmedLogout } from "./auth/useConfirmedLogout";
import { AccountDeletionPendingScreen } from "./components/account/DeleteAccount";
import { EditorProvider } from "./components/forms/EditorContext";
import { AppShell, OPEN_NOTIFICATIONS } from "./components/shell/AppShell";
import { useCapture } from "./components/shell/QuickCapture";
import { UpdateNotice } from "./components/shell/UpdateNotice";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { ConfirmProvider, ToastProvider } from "./components/ui/Feedback";
import { LoadingScreen, WorkspaceErrorScreen } from "./components/ui/LoadingScreen";
import { AppShellSkeleton } from "./components/ui/Skeleton";
import { AppSplash } from "./components/ui/Splash";
import { useOnline } from "./lib/network";
import { ThemeRuntime } from "./theme/runtime";

// Each page is its own chunk; the themed loader shows while one downloads.
const LoginPage = lazy(() => import("./pages/LoginPage"));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const CalendarPage = lazy(() => import("./pages/CalendarPage"));
const Tasks = lazy(() => import("./pages/Tasks"));
const MoneyPage = lazy(() => import("./pages/MoneyPage"));
const PlansPage = lazy(() => import("./pages/PlansPage"));
const GoalDetail = lazy(() => import("./pages/GoalDetail"));
const Journal = lazy(() => import("./pages/Journal"));
const Settings = lazy(() => import("./pages/Settings"));
const NotFound = lazy(() => import("./pages/NotFound"));

/* Old addresses from before the navigation was consolidated keep working. */
function Redirect({ to }: { to: string }) {
  const [params] = useSearchParams();
  const extra = new URLSearchParams(params);
  const [path, query = ""] = to.split("?");
  new URLSearchParams(query).forEach((v, k) => extra.set(k, v));
  const qs = extra.toString();
  return <Navigate to={qs ? `${path}?${qs}` : path} replace />;
}
function OldGoal() {
  const { id } = useParams();
  return <Navigate to={`/plans/goals/${id}`} replace />;
}
function OpenOnHome({ panel }: { panel: "capture" | "notifications" }) {
  const nav = useNavigate();
  const capture = useCapture();
  useEffect(() => {
    nav("/", { replace: true });
    window.setTimeout(() => (panel === "capture" ? capture.open() : window.dispatchEvent(new Event(OPEN_NOTIFICATIONS))), 300);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const LOADING_LABEL: Record<LoadingReason, string> = {
  "sign-in": "Opening your little space...",
  restore: "Restoring your little space...",
  switch: "Switching accounts...",
};

/**
 * The cat screen for account-level loading (signing in, restoring, switching, first setup).
 * It stays until the work is actually done. If it takes unusually long, a note with
 * Try again / Sign out appears under it; the loading itself continues.
 */
function AccountLoading({ label }: { label: string }) {
  const { retryWorkspace } = useAuth();
  const confirmedLogout = useConfirmedLogout();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 20_000);
    return () => window.clearTimeout(t);
  }, [label]);
  return (
    <LoadingScreen fullScreen underDialogs label={label}>
      {slow && (
        <div className="grid justify-items-center gap-2.5">
          <p className="text-soft max-w-xs text-[0.82rem]">This is taking longer than usual. Check your connection, or try again.</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm btn-tint" onClick={retryWorkspace}>
              Try again
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void confirmedLogout()}>
              Sign out
            </button>
          </div>
        </div>
      )}
    </LoadingScreen>
  );
}

/**
 * The app opened with a saved session and the account's data is still loading after the splash:
 * the app's frame with page skeletons (nothing of the account yet), replaced by the page as soon as
 * the data arrives. If it takes unusually long, the same Try again / Sign out note as the cat screen.
 */
function LaunchSkeleton() {
  const { retryWorkspace } = useAuth();
  const confirmedLogout = useConfirmedLogout();
  const loc = useLocation();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 20_000);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <AppShellSkeleton
      path={loc.pathname}
      notice={
        slow && (
          <div role="status" className="glass mb-5 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className="text-soft text-[0.85rem]">This is taking longer than usual. Check your connection, or try again.</p>
            <div className="flex gap-2">
              <button type="button" className="btn btn-sm btn-tint" onClick={retryWorkspace}>
                Try again
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void confirmedLogout()}>
                Sign out
              </button>
            </div>
          </div>
        )
      }
    />
  );
}

/** Creates the workspace of an account that finished onboarding but has none yet, then continues. */
function FinishWorkspaceSetup() {
  const { phase, initializePendingWorkspace } = useAuth();
  useEffect(() => {
    if (phase === "setup") void initializePendingWorkspace();
  }, [phase, initializePendingWorkspace]);
  return <AccountLoading label="Setting up your little space..." />;
}

/**
 * Shows a page only when the signed-in account's own workspace is ready. While it loads, the
 * cat screen shows; if loading failed, an error with Try again (never an empty or stale app).
 * New accounts go through onboarding first; their workspace is created when it finishes.
 */
function RequireAuth({ children, allowOnboarding = false }: { children: ReactNode; allowOnboarding?: boolean }) {
  const { user, loading, phase, loadingReason, openedWithSession, workspaceError, onboarding, retryWorkspace } = useAuth();
  const confirmedLogout = useConfirmedLogout();
  const loc = useLocation();
  const online = useOnline();
  // Opened without a connection: load the account by itself as soon as the connection is back.
  useEffect(() => {
    if (phase !== "error") return;
    window.addEventListener("online", retryWorkspace);
    return () => window.removeEventListener("online", retryWorkspace);
  }, [phase, retryWorkspace]);
  if (loading) {
    return <AccountLoading label={LOADING_LABEL["sign-in"]} />;
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: loc }} replace />;
  }
  if (phase === "loading" || phase === "idle") {
    // Opening the app signed in: skeletons after the splash. Signing in or switching: the cat screen.
    return openedWithSession && loadingReason !== "switch" ? <LaunchSkeleton /> : <AccountLoading label={LOADING_LABEL[loadingReason]} />;
  }
  if (phase === "deletion-pending") {
    return <AccountDeletionPendingScreen />;
  }
  if (phase === "error" || !onboarding) {
    return (
      <WorkspaceErrorScreen
        title={online ? "We couldn't open your space" : "You're offline"}
        message={
          online
            ? workspaceError ?? "Your account's data couldn't be loaded."
            : "MyLifeHub needs an internet connection to open your space. It will open by itself as soon as you're back online."
        }
        onRetry={retryWorkspace}
        onSignOut={() => void confirmedLogout()}
      />
    );
  }
  if (!onboarding.completed) {
    return allowOnboarding ? <>{children}</> : <Navigate to="/onboarding" replace />;
  }
  if (phase === "setup" || phase === "initializing") {
    return <FinishWorkspaceSetup />;
  }
  return <>{children}</>;
}

/** Last line of defence: anything that breaks outside a page gets a full-screen message with Reload. */
function AppErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary variant="screen" resetKey={pathname}>
      {children}
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppErrorBoundary>
        <AuthProvider>
          <ThemeRuntime />
          <AppSplash />
          <ToastProvider>
            <ConfirmProvider>
              <EditorProvider>
                <Suspense fallback={<LoadingScreen fullScreen label="Opening MyLifeHub..." />}>
                  <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/signup" element={<Navigate to="/login" replace />} />
                    <Route
                      path="/onboarding"
                      element={
                        <RequireAuth allowOnboarding>
                          <OnboardingPage />
                        </RequireAuth>
                      }
                    />
                    <Route
                      element={
                        <RequireAuth>
                          <AppShell />
                        </RequireAuth>
                      }
                    >
                      <Route index element={<Dashboard />} />
                      <Route path="calendar" element={<CalendarPage />} />
                      <Route path="tasks" element={<Tasks />} />
                      <Route path="money" element={<MoneyPage />} />
                      <Route path="plans" element={<PlansPage />} />
                      <Route path="plans/goals/:id" element={<GoalDetail />} />
                      <Route path="journal" element={<Journal />} />
                      <Route path="settings" element={<Settings />} />

                      <Route path="reminders" element={<Redirect to="/calendar?view=reminders" />} />
                      <Route path="agenda" element={<Redirect to="/tasks" />} />
                      <Route path="bills" element={<Redirect to="/money?tab=bills" />} />
                      <Route path="savings" element={<Redirect to="/plans?tab=savings" />} />
                      <Route path="wishlist" element={<Redirect to="/plans?tab=wishlist" />} />
                      <Route path="goals" element={<Redirect to="/plans?tab=goals" />} />
                      <Route path="goals/:id" element={<OldGoal />} />
                      <Route path="theme" element={<Redirect to="/settings?section=appearance" />} />
                      <Route path="inbox" element={<OpenOnHome panel="capture" />} />
                      <Route path="notifications" element={<OpenOnHome panel="notifications" />} />

                      <Route path="*" element={<NotFound />} />
                    </Route>
                  </Routes>
                </Suspense>
                <UpdateNotice />
              </EditorProvider>
            </ConfirmProvider>
          </ToastProvider>
        </AuthProvider>
      </AppErrorBoundary>
    </BrowserRouter>
  );
}
