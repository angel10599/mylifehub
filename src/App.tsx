import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { EditorProvider } from "./components/forms/EditorContext";
import { AppShell, OPEN_NOTIFICATIONS } from "./components/shell/AppShell";
import { useCapture } from "./components/shell/QuickCapture";
import { ConfirmProvider, ToastProvider } from "./components/ui/Feedback";
import { AppBootScreen, LoadingScreen } from "./components/ui/LoadingScreen";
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

function RequireAuth({ children, allowOnboarding = false }: { children: ReactNode; allowOnboarding?: boolean }) {
  const { user, loading, hydrating, onboarding } = useAuth();
  const loc = useLocation();
  if (loading || (user && hydrating)) {
    return <LoadingScreen fullScreen label="Preparing your little space..." />;
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: loc }} replace />;
  }
  if (!allowOnboarding && onboarding && !onboarding.completed) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ThemeRuntime />
        <AppBootScreen />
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
            </EditorProvider>
          </ConfirmProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
