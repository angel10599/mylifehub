/**
 * Registers MyLifeHub's service worker (/sw.js, generated per build by tools/vite-app-version.ts).
 * It keeps the app's own public files on the device so MyLifeHub can be installed and can open
 * without a connection; it never stores account data (see tools/service-worker.js).
 *
 * Only production builds register it (they have a build ID); development never does. Updates:
 * the browser checks /sw.js whenever MyLifeHub opens, and src/lib/appUpdate.ts asks for a check as
 * soon as it notices a newer deployment, so the new version's files download in the background.
 * The new worker takes over once MyLifeHub is closed; until then the current one keeps serving
 * (offline, the complete current version opens). The "MyLifeHub has been updated!" notice still
 * decides when the page itself reloads, and online that reload gets the new version from the server.
 */
let registration: ServiceWorkerRegistration | null = null;

/** Production builds carry an ID (the same <meta> that src/lib/appUpdate.ts reads). */
const isProductionBuild = () => !!document.querySelector('meta[name="mylifehub-build"]')?.getAttribute("content");

function supported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && window.isSecureContext;
}

/** Registers the worker once the page has loaded (so it never competes with the first screen). */
export function registerServiceWorker(): void {
  if (!supported() || !isProductionBuild()) return;
  const register = () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        registration = reg;
      })
      .catch((err) => console.warn("MyLifeHub: offline support isn't available in this browser session.", err));
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/** Asks the browser to look for a newer worker now (a newer version was deployed). Never throws. */
export function refreshServiceWorker(): void {
  if (!registration) return;
  registration.update().catch(() => {
    /* offline or the server is busy: the browser checks again on the next open */
  });
}

/**
 * Shows a system notification. Through the service worker when there is one (Android Chrome only
 * allows it that way, and tapping it brings MyLifeHub to the front); otherwise directly. Returns
 * whether it was shown. Permission must already be granted.
 */
export async function showSystemNotification(title: string, options: NotificationOptions): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return false;
  if (supported()) {
    try {
      const reg = registration ?? (await navigator.serviceWorker.getRegistration());
      if (reg?.active) {
        await reg.showNotification(title, options);
        return true;
      }
    } catch {
      /* fall back to a page notification below */
    }
  }
  try {
    new Notification(title, options);
    return true;
  } catch {
    return false; // restricted environment (e.g. Android without a service worker)
  }
}
