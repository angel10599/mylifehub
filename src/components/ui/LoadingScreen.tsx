import { CloudOff, LogOut, RotateCcw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import openingDark from "../../../IMAGE/STICKER BACKGROUND/SYSTEM/MyLifeHub-opening-dark.png";
import openingTransparent from "../../../IMAGE/STICKER BACKGROUND/SYSTEM/MyLifeHub-opening-transparent.png";
import { useAppState } from "../../data/store";
import { cx } from "../../lib/format";
import { resolveMode } from "../../theme/applyTheme";

/** Lightweight inline SVG kawaii cat paw print (1 cushion pad + 4 toe beans). */
export function PawPrint({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="currentColor" className={className} aria-hidden>
      <path d="M18 16.5c-4.6 0-8.2 3.3-8.2 7.2 0 2.7 2 4.3 4.5 4.3 1.5 0 2.6-.6 3.7-.6s2.2.6 3.7.6c2.5 0 4.5-1.6 4.5-4.3 0-3.9-3.6-7.2-8.2-7.2Z" />
      <ellipse cx="8.6" cy="14.2" rx="2.6" ry="3.3" transform="rotate(-18 8.6 14.2)" />
      <ellipse cx="14.4" cy="9.7" rx="2.5" ry="3.4" transform="rotate(-6 14.4 9.7)" />
      <ellipse cx="21.6" cy="9.7" rx="2.5" ry="3.4" transform="rotate(6 21.6 9.7)" />
      <ellipse cx="27.4" cy="14.2" rx="2.6" ry="3.3" transform="rotate(18 27.4 14.2)" />
    </svg>
  );
}

const PAW_STEPS = [
  { delay: "0s", yOffset: 5, tilt: -12, restOpacity: 0.42, tone: "var(--c-primary)" },
  { delay: "0.28s", yOffset: -5, tilt: 12, restOpacity: 0.62, tone: "var(--c-secondary)" },
  { delay: "0.56s", yOffset: 5, tilt: -10, restOpacity: 0.82, tone: "var(--c-primary)" },
  { delay: "0.84s", yOffset: -5, tilt: 10, restOpacity: 1, tone: "var(--c-secondary)" },
] as const;

/** Alternating left/right walking paw-print loading animation. */
export function PawWalk({ size = 24 }: { size?: number }) {
  return (
    <div className="flex items-center justify-center gap-4 py-2" aria-hidden>
      {PAW_STEPS.map((step, i) => (
        <span
          key={i}
          className="inline-flex items-center justify-center"
          style={{ transform: `translateY(${step.yOffset}px) rotate(${step.tilt}deg)` }}
        >
          <span
            className="paw-step-inner inline-flex"
            style={
              {
                color: `color-mix(in srgb, ${step.tone} 78%, var(--c-text))`,
                animationDelay: step.delay,
                ["--paw-rest-opacity" as string]: String(step.restOpacity),
              } as React.CSSProperties
            }
          >
            <PawPrint size={size} />
          </span>
        </span>
      ))}
    </div>
  );
}

/** Full-screen backdrop shared by the opening (cat) screen and the account error screen. */
export function screenBackground(mode: "light" | "dark") {
  return mode === "dark"
    ? "radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--c-primary, #9c7ff0) 16%, #1c162b), #120e1e 72%)"
    : "radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--c-secondary, #f2a9dc) 18%, #f8f3fd), var(--c-bg1, #f4eff9) 70%)";
}

/**
 * Centered MyLifeHub opening screen using the exact light/dark opening logo assets
 * (framing the 366x366 cat emblem at x=417..783, y=145..511 without redrawing or distorting)
 * paired with animated walking paw prints and short status text.
 *
 * Reserved for account-level moments: app start, signing in, restoring or switching accounts,
 * and setting up a new account's workspace. Pages use skeletons; actions use inline spinners.
 * `children` adds an optional note under the label (e.g. "taking longer than usual").
 */
export function LoadingScreen({
  label = "Preparing your little space...",
  fullScreen = true,
  closing = false,
  underDialogs = false,
  children,
}: {
  label?: string;
  fullScreen?: boolean;
  closing?: boolean;
  /**
   * Shown instead of the app (not on top of it) with buttons that may ask for confirmation, e.g.
   * "Sign out": sits just below dialogs (z 60/61) so those questions appear on top of it.
   */
  underDialogs?: boolean;
  children?: ReactNode;
}) {
  const s = useAppState();
  const mode = resolveMode(s.settings.mode);
  const logoSrc = mode === "dark" ? openingDark : openingTransparent;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className={cx(
        "flex flex-col items-center justify-center px-6 text-center select-none",
        fullScreen
          ? cx("fixed inset-0 transition-opacity duration-300 ease-out", underDialogs ? "z-[59]" : "z-[120]")
          : "min-h-[52vh] w-full py-10",
        fullScreen && closing && "pointer-events-none opacity-0",
      )}
      style={fullScreen ? { background: screenBackground(mode) } : undefined}
    >
      <div className="relative flex flex-col items-center gap-4">
        {/* Soft ambient lavender glow behind the opening logo */}
        <div
          aria-hidden
          className="opening-glow pointer-events-none absolute top-2 size-44 rounded-full blur-2xl"
          style={{
            background:
              mode === "dark"
                ? "radial-gradient(circle, color-mix(in srgb, var(--c-primary, #a98ff0) 34%, transparent), transparent 70%)"
                : "radial-gradient(circle, color-mix(in srgb, var(--c-primary, #a98ff0) 28%, transparent), transparent 70%)",
          }}
        />

        {/* Exact existing opening logo asset framed cleanly around the cat emblem (1200x1040 -> 366x366 circle) */}
        <div
          className="opening-logo-float relative overflow-hidden rounded-full"
          style={{
            width: "clamp(112px, 24vw, 136px)",
            height: "clamp(112px, 24vw, 136px)",
            boxShadow:
              mode === "dark"
                ? "0 18px 42px -14px rgb(0 0 0 / 0.65), 0 0 0 1px color-mix(in srgb, var(--c-primary, #a98ff0) 25%, transparent)"
                : "0 18px 38px -14px color-mix(in srgb, var(--c-primary, #9c7ff0) 35%, transparent)",
          }}
        >
          <img
            src={logoSrc}
            alt="MyLifeHub"
            draggable={false}
            style={{
              position: "absolute",
              left: "50%",
              top: `${-(145 / 366) * 100}%`,
              width: `${(1200 / 366) * 100}%`,
              height: `${(1040 / 366) * 100}%`,
              maxWidth: "none",
              transform: "translateX(-50%)",
              pointerEvents: "none",
            }}
          />
        </div>

        {/* Animated walking paw prints */}
        <PawWalk size={23} />

        {/* Short dreamy loading label */}
        <p className="font-display text-soft text-[0.98rem] font-medium tracking-wide">
          {label}
        </p>
        {children}
      </div>
    </div>
  );
}

/**
 * Shown instead of the app when the signed-in account's workspace couldn't be loaded or set up.
 * Nothing of the account is displayed or saved until it loads; Retry loads it again.
 */
export function WorkspaceErrorScreen({
  title,
  message,
  onRetry,
  onSignOut,
  onBack,
  backLabel = "Go back",
}: {
  title: string;
  message: string;
  onRetry: () => void;
  onSignOut?: () => void;
  onBack?: () => void;
  backLabel?: string;
}) {
  const s = useAppState();
  const mode = resolveMode(s.settings.mode);
  return (
    // Shown instead of the app; just below dialogs (z 60/61) so "Sign out"'s question appears on top.
    <div className="fixed inset-0 z-[59] flex items-center justify-center px-6" style={{ background: screenBackground(mode) }}>
      <section role="alert" aria-live="assertive" className="glass panel-pad w-full max-w-md text-center">
        <span
          className="mx-auto mb-3 grid size-12 place-items-center rounded-full"
          style={{ background: "color-mix(in srgb, #e5687e 14%, transparent)", color: "#c0444b" }}
          aria-hidden
        >
          <CloudOff size={22} />
        </span>
        <h1 className="h-card">{title}</h1>
        <p className="text-soft mt-2 text-sm leading-relaxed">{message}</p>
        <p className="text-soft mt-1 text-xs">Nothing in your account was changed.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" className="btn btn-primary" onClick={onRetry} data-autofocus>
            <RotateCcw size={15} /> Try again
          </button>
          {onBack && (
            <button type="button" className="btn btn-ghost" onClick={onBack}>
              {backLabel}
            </button>
          )}
          {onSignOut && (
            <button type="button" className="btn btn-ghost" onClick={onSignOut}>
              <LogOut size={15} /> Sign out
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * Initial application boot overlay: stays visible only while fonts and initial render
 * settle (no artificial fixed delay), then fades out smoothly and unmounts.
 */
export function AppBootScreen() {
  const [phase, setPhase] = useState<"visible" | "fading" | "done">("visible");

  useEffect(() => {
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let fadeTimer: number | undefined;
    let fontTimeout: number | undefined;

    const finishInit = () => {
      if (cancelled) return;
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          if (cancelled) return;
          setPhase("fading");
          fadeTimer = window.setTimeout(() => {
            if (!cancelled) setPhase("done");
          }, 260);
        });
      });
    };

    const fontsReady =
      typeof document !== "undefined" && "fonts" in document
        ? Promise.race([
            document.fonts.ready,
            new Promise<void>((resolve) => {
              fontTimeout = window.setTimeout(resolve, 750);
            }),
          ])
        : Promise.resolve();

    void fontsReady.then(finishInit);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
      if (fontTimeout !== undefined) window.clearTimeout(fontTimeout);
    };
  }, []);

  if (phase === "done") return null;
  return <LoadingScreen fullScreen closing={phase === "fading"} label="Preparing your little space..." />;
}
