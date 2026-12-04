/* MyLifeHub service worker. Generated for each production build by tools/vite-app-version.ts, which
 * replaces the BUILD line below with this build's ID and file list. Development has no worker.
 *
 * What it does:
 * - Keeps this build's app files (the page, code, styles, manifest, favicons) on the device, so
 *   MyLifeHub opens without a connection. Pictures are kept the first time they're shown.
 * - Opening MyLifeHub always asks the server first, so an online device gets the deployed version;
 *   only without a connection is the kept page used (with its matching kept files).
 * - It only ever touches MyLifeHub's own public files. Sign-in, Firebase/Firestore, Google and font
 *   requests, and /version.json, pass straight through: account data, tokens and passwords are never
 *   stored by this worker. Everything it keeps is identical for every user.
 * - A new version downloads in the background but only takes over once MyLifeHub is closed (no
 *   window uses the current version anymore), so an open window is never switched mid-use. Until
 *   then the current version keeps serving: pages still come from the server when online (so
 *   "Reload MyLifeHub" shows the new version), and offline the complete current version opens.
 *   When the new version takes over, it keeps the previous version's files and removes older ones.
 * - Alarm notifications shown through it bring MyLifeHub to the front when tapped.
 */
const BUILD = /*__MLH_BUILD__*/ { version: "dev", shell: [], media: [] };

const APP_PREFIX = "mylifehub-app-";
const APP_CACHE = APP_PREFIX + BUILD.version;
const MEDIA_CACHE = "mylifehub-media";
const SHELL_URL = "/index.html";
const INSTALLED_AT = "/__mylifehub/installed-at";
/** App versions kept: this one and the one before it. */
const KEEP_VERSIONS = 2;
const SHELL = new Set(BUILD.shell);
const MEDIA = new Set(BUILD.media);
/** Never handled here (always the network, as if there were no worker). */
const BYPASS = /^\/(version\.json|sw\.js|__\/)/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      for (const url of BUILD.shell) {
        const res = await fetch(url, { cache: "no-cache", credentials: "same-origin" });
        if (!res.ok || res.redirected) throw new Error(`MyLifeHub: ${url} couldn't be downloaded (${res.status})`);
        // A file that's gone answers with the app page: a newer version is already deployed, so this
        // one must not install (the newer worker will).
        if (url !== SHELL_URL && /text\/html/.test(res.headers.get("content-type") || "")) {
          throw new Error(`MyLifeHub: ${url} is no longer deployed`);
        }
        await cache.put(url, res);
      }
      const page = await cache.match(SHELL_URL);
      if (!page || !(await page.text()).includes(`content="${BUILD.version}"`)) {
        throw new Error("MyLifeHub: the deployed page belongs to another version");
      }
      await cache.put(INSTALLED_AT, new Response(String(Date.now())));
      // No skipWaiting(): taking over while a window is open made the browser hold that window's
      // requests until the handover finished (sometimes for half a minute). The browser activates
      // this version by itself once no window uses the current one.
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = (await caches.keys()).filter((n) => n.startsWith(APP_PREFIX));
      const dated = await Promise.all(
        names.map(async (name) => {
          const stamp = await (await caches.open(name)).match(INSTALLED_AT);
          return { name, at: stamp ? Number(await stamp.text()) || 0 : 0 };
        }),
      );
      const previous = dated
        .filter((d) => d.name !== APP_CACHE)
        .sort((a, b) => b.at - a.at)
        .slice(0, KEEP_VERSIONS - 1)
        .map((d) => d.name);
      const keep = new Set([APP_CACHE, ...previous]);
      await Promise.all(names.filter((n) => !keep.has(n)).map((n) => caches.delete(n)));
      // Pictures that this version doesn't use anymore. Icons keep their names between versions,
      // so they're fetched again once per version (in case they changed).
      const media = await caches.open(MEDIA_CACHE);
      for (const req of await media.keys()) {
        const path = new URL(req.url).pathname;
        if (!MEDIA.has(path) || path.startsWith("/icons/")) await media.delete(req);
      }
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {});
      // On the first visit, the page that registered the worker comes under its control right away.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Other sites (Firebase, Google sign-in, fonts) are never touched.
  if (url.origin !== self.location.origin || BYPASS.test(url.pathname)) return;
  if (req.mode === "navigate") {
    event.respondWith(openPage(event));
    return;
  }
  if (url.search) return;
  if (SHELL.has(url.pathname) || url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(appFile(req, url.pathname));
  }
});

/** Opening a page: the server's current page; the kept one only when the server can't be reached. */
async function openPage(event) {
  try {
    const preloaded = await event.preloadResponse;
    if (preloaded) return preloaded;
    return await fetch(event.request);
  } catch {
    const kept = (await caches.match(SHELL_URL, { cacheName: APP_CACHE })) || (await matchKept(SHELL_URL));
    return kept || Response.error();
  }
}

/** App files have unique names per content, so a kept copy is always right; others come from the server. */
async function appFile(req, path) {
  const kept = (await caches.match(path, { cacheName: APP_CACHE })) || (await matchKept(path)) || (await caches.match(path, { cacheName: MEDIA_CACHE }));
  if (kept) return kept;
  const res = await fetch(req);
  const type = res.headers.get("content-type") || "";
  // Keep pictures this version uses; never the app page that answers for a file that's gone.
  if (res.ok && res.type === "basic" && MEDIA.has(path) && !/text\/html/.test(type)) {
    const copy = res.clone();
    caches.open(MEDIA_CACHE).then((c) => c.put(path, copy)).catch(() => {});
  }
  return res;
}

/**
 * A file kept for another version: a window still running the previous version may need its code,
 * and a window already showing a newer version (reloaded before that version's worker took over)
 * finds the files that worker downloaded.
 */
async function matchKept(path) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(APP_PREFIX) || name === APP_CACHE) continue;
    const hit = await caches.match(path, { cacheName: name });
    if (hit) return hit;
  }
  return undefined;
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) return open.focus();
      return self.clients.openWindow("/");
    })(),
  );
});
