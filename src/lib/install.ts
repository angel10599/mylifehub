/**
 * Installing MyLifeHub as an app (it's a Progressive Web App: no app store needed).
 *
 * - Chrome and Edge (Android, desktop) and Samsung Internet offer a native install prompt: their
 *   `beforeinstallprompt` event is kept so the app's own "Install MyLifeHub" button can open it.
 * - iPhone and iPad have no prompt: the user adds MyLifeHub with Share › Add to Home Screen.
 * - Other browsers get short instructions for their menu, or are told they can't install apps.
 *
 * Nothing is offered while MyLifeHub already runs as an installed app, or after it was installed
 * from this browser. The one-time suggestion (InstallNotice) is shown at most once per browser.
 */
import { useSyncExternalStore } from "react";

/** How this device installs web apps (decides which instructions are shown). */
export type InstallPlatform =
  | "ios" // iPhone / iPad: Share › Add to Home Screen
  | "android" // Android: browser menu › Install app / Add to Home screen
  | "mac-safari" // Safari on a Mac: File › Add to Dock
  | "desktop" // Chrome / Edge on a computer: the install icon in the address bar
  | "unsupported"; // e.g. Firefox on a computer

export interface InstallState {
  platform: InstallPlatform;
  /** Running as the installed app (no browser address bar). */
  standalone: boolean;
  /** Installed from this browser (remembered, since a browser tab can't see its installed apps). */
  installedHere: boolean;
  /** The browser's own install prompt is available now. */
  canPrompt: boolean;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform?: string }>;
}

const INSTALLED_KEY = "mylifehub:app-installed";
const SUGGESTION_KEY = "mylifehub:install-suggested";

/** Which install instructions apply, from the browser's user agent (pure, for tests). */
export function detectInstallPlatform(userAgent: string, maxTouchPoints = 0): InstallPlatform {
  const ua = userAgent;
  // iPadOS presents itself as a Mac; touch support gives it away.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Macintosh/i.test(ua) && /Safari\//i.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS|OPR/i.test(ua)) return "mac-safari";
  if (/Firefox\//i.test(ua)) return "unsupported";
  if (/Chrome\/|Chromium|Edg\//i.test(ua)) return "desktop";
  return "unsupported";
}

/** Whether MyLifeHub runs as an installed app rather than in a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"].some((m) => window.matchMedia?.(`(display-mode: ${m})`).matches)
  );
}

/**
 * Whether the one-time "Install MyLifeHub" suggestion may show (pure, for tests): never inside the
 * installed app, never after an install from this browser, never twice, and only where installing
 * is actually possible (a native prompt, or the iPhone/iPad instructions).
 */
export function shouldSuggestInstall(s: InstallState, alreadySuggested: boolean): boolean {
  if (s.standalone || s.installedHere || alreadySuggested) return false;
  return s.canPrompt || s.platform === "ios";
}

/**
 * Whether "Install MyLifeHub" is offered in the account menu (pure, for tests): where the browser
 * has a prompt, or where the steps work (iPhone/iPad, Android menus, Safari on a Mac).
 */
export function installOffered(s: InstallState): boolean {
  if (s.standalone || s.installedHere) return false;
  return s.canPrompt || s.platform === "ios" || s.platform === "android" || s.platform === "mac-safari";
}

/* ------------------------------------------------------------------ state */
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let state: InstallState = {
  platform: typeof navigator === "undefined" ? "unsupported" : detectInstallPlatform(navigator.userAgent, navigator.maxTouchPoints),
  standalone: isStandalone(),
  installedHere: readLocal(INSTALLED_KEY) === "1",
  canPrompt: false,
};
const listeners = new Set<() => void>();
function update(next: Partial<InstallState>) {
  const merged = { ...state, ...next };
  if ((Object.keys(merged) as (keyof InstallState)[]).every((k) => merged[k] === state[k])) return;
  state = merged;
  listeners.forEach((l) => l());
}

let tracking = false;
/** Starts listening for the browser's install events. Call once, as early as possible (main.tsx). */
export function startInstallTracking(): void {
  if (tracking || typeof window === "undefined") return;
  tracking = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    // Keep it for the "Install MyLifeHub" button instead of the browser's own mini-bar.
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    // The browser offers to install, so MyLifeHub isn't installed (anymore) here.
    writeLocal(INSTALLED_KEY, null);
    update({ canPrompt: true, installedHere: false });
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    writeLocal(INSTALLED_KEY, "1");
    update({ canPrompt: false, installedHere: true });
  });
  window.matchMedia?.("(display-mode: standalone)").addEventListener?.("change", () => update({ standalone: isStandalone() }));
}

export function getInstallState(): InstallState {
  return state;
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

/**
 * Opens the browser's install prompt (only from a button the user pressed). "unavailable" means the
 * browser has no prompt to offer right now: show the instructions instead.
 */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const e = deferredPrompt;
  if (!e) return "unavailable";
  // A prompt can be used once; the browser offers a new one later if it's still installable.
  deferredPrompt = null;
  update({ canPrompt: false });
  try {
    await e.prompt();
    const { outcome } = await e.userChoice;
    if (outcome === "accepted") {
      writeLocal(INSTALLED_KEY, "1");
      update({ installedHere: true });
    }
    return outcome;
  } catch {
    return "unavailable";
  }
}

/** Whether the one-time suggestion was already shown in this browser. */
export function installSuggested(): boolean {
  return readLocal(SUGGESTION_KEY) === "1";
}
/** Remembers that the one-time suggestion was shown (it never comes back by itself). */
export function markInstallSuggested(): void {
  writeLocal(SUGGESTION_KEY, "1");
}

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode or full storage: at worst the suggestion shows once more */
  }
}
