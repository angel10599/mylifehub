/**
 * "MyLifeHub has been updated!": notices when a newer version has been deployed while this tab runs
 * an older one.
 *
 * Every production build has an ID (tools/vite-app-version.ts). This page's ID is in
 * `<meta name="mylifehub-build">`; the deployed version's ID is in /version.json. When they differ,
 * an update is available. Checks run when the app opens, when the tab becomes visible again or comes
 * back online, on navigation (at most every 30 s), every 5 minutes while visible, and right away when
 * a page's code fails to load (the usual sign of a new deployment: the old files are gone).
 *
 * The app never reloads by itself: the user decides, after their changes are saved. A reload that
 * doesn't bring the new version (e.g. a cache in between) is offered again once, then the notice
 * stays away for that version, so it can never turn into a loop. Development builds have no ID, so
 * nothing runs there.
 */
import { useSyncExternalStore } from "react";
import { flushCloudSync } from "../data/store";
import { keepPageOnNextLoad } from "./landing";
import { refreshServiceWorker } from "./serviceWorker";

export const BUILD_META_NAME = "mylifehub-build";
const VERSION_URL = "/version.json";
const CHECK_INTERVAL_MS = 5 * 60_000;
const MIN_CHECK_GAP_MS = 30_000;
const SAVE_TIMEOUT_MS = 8_000;
const DISMISSED_KEY = "mylifehub:update-dismissed";
const RELOAD_KEY = "mylifehub:update-reload";
/** Reloads offered per new version before the notice stops (the second one is the retry). */
const MAX_RELOADS_PER_VERSION = 2;
/** How long an unsuccessful reload is remembered. */
const RELOAD_MEMORY_MS = 10 * 60_000;

export type LatestBuild = { status: "ok"; version: string } | { status: "offline" } | { status: "unknown" };

export interface UpdateState {
  /** A different (newer) version is deployed than the one this tab is running. */
  available: boolean;
  /** Whether the floating "MyLifeHub has been updated!" notice should show. */
  showNotice: boolean;
}

/** This page's build ID, or null in development (no checks then). */
export function currentBuild(): string | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLMetaElement>(`meta[name="${BUILD_META_NAME}"]`)?.content || null;
}

const current = currentBuild();
let latest: string | null = null;
let dismissed: string | null = readSession(DISMISSED_KEY);
let fullScreenHolds = 0;
let lastCheckAt = 0;
let inFlight: Promise<LatestBuild> | null = null;
let started = false;
let warnedStuck = false;

interface ReloadAttempt {
  target: string;
  attempts: number;
  at: number;
}
let reloadAttempt: ReloadAttempt | null = (() => {
  const saved = parse<ReloadAttempt>(readSession(RELOAD_KEY));
  if (!saved || typeof saved.target !== "string") return null;
  // The reload worked (this page is the version it was for), or it's old news: forget it.
  if (saved.target === current || Date.now() - saved.at > RELOAD_MEMORY_MS) {
    removeSession(RELOAD_KEY);
    return null;
  }
  return saved;
})();

/* ------------------------------------------------------------------ state for React */
const listeners = new Set<() => void>();
let snapshot: UpdateState = { available: false, showNotice: false };

function recompute() {
  const available = current !== null && latest !== null && latest !== current;
  const stuck = available && reloadAttempt?.target === latest && reloadAttempt.attempts >= MAX_RELOADS_PER_VERSION;
  if (stuck && !warnedStuck) {
    warnedStuck = true;
    console.warn(`MyLifeHub: reloading didn't load version ${latest}; the update notice is paused for this version.`);
  }
  const showNotice = available && !stuck && dismissed !== latest && fullScreenHolds === 0;
  if (available === snapshot.available && showNotice === snapshot.showNotice) return;
  snapshot = { available, showNotice };
  listeners.forEach((l) => l());
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
    () => snapshot,
  );
}

/* ------------------------------------------------------------------ checking */

/** Asks the server which version is deployed. Never throws. */
async function fetchLatest(): Promise<LatestBuild> {
  try {
    const res = await fetch(`${VERSION_URL}?t=${Date.now()}`, { cache: "no-store", headers: { Accept: "application/json" } });
    // A deployment without version.json answers with the app page (HTML): nothing to compare.
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return { status: "unknown" };
    const body = (await res.json()) as { version?: unknown };
    return typeof body.version === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(body.version)
      ? { status: "ok", version: body.version }
      : { status: "unknown" };
  } catch {
    return { status: "offline" };
  }
}

/**
 * Checks for a newer version. Without `force`, checks closer together than 30 s are skipped and
 * report "unknown". Concurrent calls share one request.
 */
export function checkForUpdate(opts: { force?: boolean } = {}): Promise<LatestBuild> {
  if (!current) return Promise.resolve({ status: "unknown" });
  if (inFlight) return inFlight;
  if (!opts.force && Date.now() - lastCheckAt < MIN_CHECK_GAP_MS) return Promise.resolve({ status: "unknown" });
  lastCheckAt = Date.now();
  inFlight = fetchLatest().then((res) => {
    inFlight = null;
    if (res.status === "ok") {
      // A version not seen before: let the service worker download its files in the background
      // (it takes over for offline use once MyLifeHub is closed).
      if (res.version !== current && res.version !== latest) refreshServiceWorker();
      latest = res.version;
      recompute();
    }
    return res;
  });
  return inFlight;
}

/** Starts the background checks (once; later calls do nothing). */
export function startUpdateChecks(): void {
  if (started || !current || typeof window === "undefined") return;
  started = true;
  const check = () => void checkForUpdate();
  window.setTimeout(check, 1_000);
  window.setInterval(() => {
    if (document.visibilityState === "visible") void checkForUpdate();
  }, CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
  window.addEventListener("online", check);
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) void checkForUpdate({ force: true });
  });
  // A page's code or styles failed to load: most likely a new deployment removed them.
  window.addEventListener("vite:preloadError", () => void checkForUpdate({ force: true }));
  window.addEventListener("unhandledrejection", (e) => {
    if (isChunkLoadError(e.reason)) void checkForUpdate({ force: true });
  });
}

/** Hides the notice for the version it announced (until another version appears). */
export function dismissUpdateNotice(): void {
  if (!latest) return;
  dismissed = latest;
  writeSession(DISMISSED_KEY, latest);
  recompute();
}

/**
 * While a full-screen or full-page message with its own Reload button is showing, the floating
 * notice stays hidden so there's only one. Returns the release function.
 */
export function holdUpdateNotice(): () => void {
  fullScreenHolds++;
  recompute();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    fullScreenHolds--;
    recompute();
  };
}

/** Errors that mean "this page's code couldn't be downloaded", in Chrome, Firefox and Safari. */
export function isChunkLoadError(err: unknown): boolean {
  if (!err || (typeof err !== "object" && typeof err !== "string")) return false;
  const name = typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  const message = typeof err === "string" ? err : "message" in err ? String((err as { message: unknown }).message) : "";
  return (
    name === "ChunkLoadError" ||
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading (CSS )?chunk \S+ failed|Expected a JavaScript(-or-Wasm)? module script/i.test(
      message,
    )
  );
}

/* ------------------------------------------------------------------ reloading */

/**
 * Sends edits that haven't reached the cloud yet. Resolves true when everything is saved (or
 * there was nothing to send), false when it couldn't be confirmed within a few seconds.
 */
export async function saveBeforeReload(): Promise<boolean> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      flushCloudSync().catch(() => false),
      new Promise<boolean>((resolve) => {
        timer = window.setTimeout(() => resolve(false), SAVE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

/** Reloads MyLifeHub on the same address. Only ever called from a button the user pressed. */
export function reloadMyLifeHub(): void {
  if (latest && latest !== current) {
    const attempts = reloadAttempt?.target === latest ? reloadAttempt.attempts + 1 : 1;
    reloadAttempt = { target: latest, attempts, at: Date.now() };
    writeSession(RELOAD_KEY, JSON.stringify(reloadAttempt));
  }
  // The person pressed Reload while using a page: come back on that page, not Home
  keepPageOnNextLoad();
  window.location.reload();
}

/* ------------------------------------------------------------------ helpers */
function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode or full storage: the notice just may show again */
  }
}
function removeSession(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}
function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
