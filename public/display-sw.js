/*
 * Service worker for the event-day screens: the public /presentatie and /toernooi, and the
 * staff /beheer/wedstrijden and /beheer/planning (read-only offline, see host-view-resilience).
 *
 * It keeps an app shell so a reload works with no network at all:
 * - those four pages: network first, the cached copy when the network fails (the pages are the
 *   same static HTML for everyone; staff data comes from the API and is cached by the app);
 * - Next.js build files (/_next/static/, content-hashed): cache first;
 * - uploaded slide images and logos (api/uploads/): cache first, at most 80 kept.
 * API data is not touched: the pages keep their last feed in localStorage themselves.
 * Every other request (the staff screens, the API) goes straight to the network.
 */

const SHELL = "matchpoint-display-shell-v1";
const MEDIA = "matchpoint-display-media-v1";
const MEDIA_LIMIT = 80;
const DISPLAY_PAGES = ["presentatie/", "toernooi/", "beheer/wedstrijden/", "beheer/planning/"];

const scopePath = new URL(self.registration.scope).pathname; // e.g. "/tournament/"
const pageUrl = (page) => new URL(page, self.registration.scope).href;
const isDisplayPage = (url) =>
  DISPLAY_PAGES.some((page) => url.pathname === scopePath + page || url.pathname === scopePath + page.slice(0, -1));

/** Build files a display page needs: scripts, stylesheets and the fonts and images those stylesheets load. */
async function assetsOf(html, base) {
  const urls = new Set();
  for (const match of html.matchAll(/(?:src|href)="([^"]*\/_next\/static\/[^"]+)"/g)) {
    urls.add(new URL(match[1].replaceAll("&amp;", "&"), base).href);
  }
  for (const css of [...urls].filter((url) => url.endsWith(".css"))) {
    try {
      const text = await (await fetch(css)).text();
      for (const match of text.matchAll(/url\(\s*["']?([^"')]+\/_next\/static\/[^"')]+)["']?\s*\)/g)) {
        urls.add(new URL(match[1], css).href);
      }
    } catch {
      // Offline or a broken stylesheet: the page still works with what is cached.
    }
  }
  return [...urls];
}

/** Stores a display page and every build file it needs; drops build files no display page uses any more. */
async function storePage(url, response) {
  // A redirected response cannot answer a navigation later, so it is never stored.
  if (response.redirected) return;
  const cache = await caches.open(SHELL);
  const html = await response.clone().text();
  await cache.put(url, response);
  const wanted = new Set();
  for (const page of DISPLAY_PAGES) {
    const cached = pageUrl(page) === url ? html : await (await cache.match(pageUrl(page)))?.text();
    if (cached) for (const asset of await assetsOf(cached, pageUrl(page))) wanted.add(asset);
  }
  await Promise.all(
    [...wanted].map(async (asset) => {
      if (await cache.match(asset)) return;
      try {
        const fetched = await fetch(asset);
        if (fetched.ok) await cache.put(asset, fetched);
      } catch {
        // Fetched again on the next online visit.
      }
    }),
  );
  for (const request of await cache.keys()) {
    if (request.url.includes("/_next/static/") && !wanted.has(request.url)) await cache.delete(request);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      for (const page of DISPLAY_PAGES) {
        try {
          const response = await fetch(pageUrl(page), { cache: "no-cache" });
          if (response.ok) await storePage(pageUrl(page), response);
        } catch {
          // Installing without network: the pages are stored on the next online visit.
        }
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("matchpoint-display-") && name !== SHELL && name !== MEDIA) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

async function displayPage(request) {
  const url = new URL(request.url);
  const key = pageUrl(DISPLAY_PAGES.find((page) => url.pathname.startsWith(scopePath + page.slice(0, -1))));
  try {
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      // Updating the cache must not delay the page.
      void storePage(key, copy).catch(() => undefined);
    }
    return response;
  } catch (error) {
    const cached = await (await caches.open(SHELL)).match(key);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheName, limit) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    if (limit) {
      const keys = await cache.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - limit))) await cache.delete(old);
    }
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && isDisplayPage(url)) {
    event.respondWith(displayPage(request));
  } else if (url.pathname.startsWith(`${scopePath}_next/static/`)) {
    event.respondWith(cacheFirst(request, SHELL));
  } else if (url.pathname.startsWith(`${scopePath}api/uploads/`)) {
    event.respondWith(cacheFirst(request, MEDIA, MEDIA_LIMIT));
  }
});
