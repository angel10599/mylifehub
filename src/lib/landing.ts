/**
 * MyLifeHub always opens on Home: opening the app or the installed app, refreshing, or typing a
 * page's address all start on Home (signed out, the sign-in screen shows instead, and signing in
 * then goes to Home too). It never brings back a page from an earlier visit.
 *
 * The one exception is the app's own "Reload" after an update: that reload was not the person
 * opening the app, so it comes back on the page they were using.
 */

const KEEP_PAGE_KEY = "mlh:keep-page-once";

/** Pages a fresh load stays on: the account screens, and the old links that open a Home panel. */
const STAYS = new Set(["/", "/login", "/signup", "/onboarding", "/inbox", "/notifications"]);

/** Called just before the app reloads itself for an update: the next load stays on this page. */
export function keepPageOnNextLoad(): void {
  try {
    sessionStorage.setItem(KEEP_PAGE_KEY, "1");
  } catch {
    /* storage blocked: the reload opens on Home, which is still fine */
  }
}

/** Runs once, before the app first renders. */
export function openOnHome(): void {
  let keep = false;
  try {
    keep = sessionStorage.getItem(KEEP_PAGE_KEY) === "1";
    sessionStorage.removeItem(KEEP_PAGE_KEY);
  } catch {
    /* storage blocked */
  }
  if (keep) return;
  const { pathname } = window.location;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (STAYS.has(path)) return;
  window.history.replaceState(null, "", "/");
}
