// MyLifeHub opens on Home on every load (src/lib/landing.ts): typing a page's address, refreshing,
// or opening the installed app all start on Home. Tests that need another page load the app and
// then go to the page inside it, the way a person tapping a link would.

/** Addresses a fresh load stays on (keep in step with STAYS in src/lib/landing.ts). */
const STAYS_ON_LOAD = new Set(["/", "/login", "/signup", "/onboarding", "/inbox", "/notifications"]);

/** Whether `path` needs an in-app step after loading (a fresh load would show Home instead). */
export function needsInAppNav(path) {
  const p = new URL(path, "http://x").pathname.replace(/\/+$/, "") || "/";
  return !STAYS_ON_LOAD.has(p);
}

/**
 * Expression for the page: goes to `path` inside the running app (React Router follows the
 * history change). False when the app isn't showing (signed out, still loading, an error screen).
 */
export const inAppNavExpr = (path) =>
  `(() => { if (!document.querySelector('main#main')) return false; history.pushState(null, "", ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent("popstate")); return true; })()`;

/** Expression for the page: the app shows `path` and its page has finished loading. */
export const arrivedExpr = (path) =>
  `location.pathname === ${JSON.stringify(new URL(path, "http://x").pathname)} && !document.querySelector('.page-skeleton')`;

/** Expression for the page: the opening splash (src/components/ui/Splash.tsx) has gone. */
export const SPLASH_GONE = `!document.querySelector('.app-splash')`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(ev, expr, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await ev(expr)) === true) return true;
    await sleep(100);
  }
  return false;
}

/**
 * After a full load of `path` (which shows Home), goes on to `path` inside the app. `ev`
 * evaluates an expression in the page. Returns whether the page was reached. When the app itself
 * isn't showing (the sign-in screen, an error screen) there is no page to go to: nothing is done
 * and true is returned, so the caller checks the screen that is showing, as before.
 */
export async function continueToPage(path, ev, ms = 20000) {
  // The opening splash covers the screen for a moment after every load and takes any tap meant
  // for the page under it; a person waits for it to fade, so the tests do too.
  await poll(ev, SPLASH_GONE, ms);
  if (!needsInAppNav(path)) return true;
  const SETTLED = `!!document.querySelector('main#main, #auth-email, [data-error-kind], [role=alert] h1')`;
  if (!(await poll(ev, SETTLED, ms))) return false;
  if ((await ev(`!!document.querySelector('main#main')`)) !== true) return true;
  if ((await ev(inAppNavExpr(path))) !== true) return false;
  return poll(ev, arrivedExpr(path), ms);
}
