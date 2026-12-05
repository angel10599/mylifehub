import { useEffect, useState } from "react";
import { useAuth } from "../../auth/AuthContext";
import { useAppState } from "../../data/store";
import { cx } from "../../lib/format";
import { resolveMode } from "../../theme/applyTheme";
import { Logo } from "../illustrations/Shapes";
import { screenBackground } from "./LoadingScreen";

/** The logo's entrance (fade in, scale up) before the gentle floating starts. */
const MIN_VISIBLE_MS = 1100;
/** How long the splash waits for the account's data, so it can go straight to the page. */
const DATA_WAIT_MS = 2200;
/** Longest wait for the saved sign-in to be restored (normally a few hundred milliseconds). */
const AUTH_WAIT_MS = 6000;
/** The fade and scale out into the app. */
const LEAVE_MS = 380;
/** If the logo image is slow, the animation starts anyway. */
const LOGO_WAIT_MS = 450;

/**
 * The app's opening screen: the MyLifeHub logo fades in, scales up and floats gently, then the
 * splash fades into the app. No text, progress or spinner.
 *
 * It leaves once the logo has been seen and either the account's data is ready (the page shows
 * right away), the person is signed out (sign-in page), or a short wait has passed. In that case
 * the page shows skeletons until the data arrives (see AppShellSkeleton), or an error with Try
 * again. Everything loads underneath it as usual: it never delays, repeats or replaces any
 * loading, and nothing of an account is shown until that account has been verified and loaded.
 */
export function AppSplash() {
  const { loading, user, phase } = useAuth();
  const s = useAppState();
  const mode = resolveMode(s.settings.mode);
  const [stage, setStage] = useState<"in" | "leaving" | "done">("in");
  const [logoReady, setLogoReady] = useState(false);
  const [shown, setShown] = useState(false);
  const [dataWaitOver, setDataWaitOver] = useState(false);
  const [authWaitOver, setAuthWaitOver] = useState(false);

  // Timers: the logo seen in full (after fonts are ready, so the page underneath doesn't jump),
  // and the upper limits for waiting.
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(() => !cancelled && fn(), ms));
    const fontsReady =
      "fonts" in document ? Promise.race([document.fonts.ready, new Promise((r) => window.setTimeout(r, 750))]) : Promise.resolve();
    const minimum = new Promise((r) => window.setTimeout(r, MIN_VISIBLE_MS));
    void Promise.all([fontsReady, minimum]).then(() => !cancelled && setShown(true));
    at(LOGO_WAIT_MS, () => setLogoReady(true));
    at(DATA_WAIT_MS, () => setDataWaitOver(true));
    at(AUTH_WAIT_MS, () => setAuthWaitOver(true));
    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // Signed out, or the account's workspace finished loading (ready, setup, error...).
  const settled = !loading && (!user || (phase !== "loading" && phase !== "idle"));
  const canLeave = shown && (settled || (dataWaitOver && !loading) || authWaitOver);

  useEffect(() => {
    if (stage === "in" && canLeave) setStage("leaving");
  }, [stage, canLeave]);
  useEffect(() => {
    if (stage !== "leaving") return;
    const t = window.setTimeout(() => setStage("done"), LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [stage]);

  if (stage === "done") return null;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Opening MyLifeHub"
      className={cx("app-splash fixed inset-0 z-[120]", logoReady && "is-ready", stage === "leaving" && "is-leaving")}
      style={{ background: screenBackground(mode) }}
    >
      <div className="app-splash-mark">
        <span className="app-splash-glow" aria-hidden />
        <div className="app-splash-float">
          <Logo size={1204} alt="MyLifeHub" className="app-splash-logo" style={{ height: "auto", width: "100%" }} onLoad={() => setLogoReady(true)} />
        </div>
      </div>
    </div>
  );
}
