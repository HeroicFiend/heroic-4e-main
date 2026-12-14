/**
 * Heroic 4e service worker v2 — app shell + validated API cache.
 *
 * HISTORY: the v1 worker (0.3.025) cached /api/* with no validation and no
 * expiry, so transient empty cold-start 200s got cached forever ("my data
 * disappeared"). It was replaced by a kill switch (which also unregistered
 * itself — any client that visited during the kill-switch era has no SW,
 * so this v2 registers fresh). The underlying idea was right — the 4e
 * corpus is static (only rare data FIXES change it) and every avoided
 * request is real money at our API cost model; the v1 execution is what
 * failed. The server's CDN headers (s-maxage=86400 / max-age=3600) help,
 * but a warm device still re-fetches hourly. v2 fixes each v1 failure:
 *
 *   1. VALIDATION: a response is cached only if it's a 200, JSON, parses,
 *      and is non-trivial. Cold-start garbage never enters the cache.
 *   2. EXPIRY: cached API responses carry a stamp and expire after 7 days
 *      (data fixes propagate within a week; the corpus never grows).
 *   3. SCOPE: only same-origin GET /api/* — Firestore/Firebase traffic is
 *      cross-origin and untouched, so homebrew packs and live campaign
 *      state are never cached. URLs with includeHomebrew=true are excluded
 *      too (the server merges the user's synced packs into those).
 *   4. VERSIONED CACHES: names carry SW_VERSION; activate() deletes every
 *      unrecognized cache (including v1's heroic4e-api-*). Bump SW_VERSION
 *      to invalidate everything at once.
 *
 * Strategy: cache-first for API (the cost saver — a warm client makes ZERO
 * api calls for compendium reads inside the TTL), cache-first for hashed
 * static assets (immutable by construction), network-first for navigations
 * with an offline fallback to the cached shell.
 */

const SW_VERSION = 'v2.1.7'; // bumped for 0.8.348 — API responses that say no-store are no longer cached (the gauntlet lobby served last week's week for days)
const SHELL_CACHE = `h4e-shell-${SW_VERSION}`;
const API_CACHE = `h4e-api-${SW_VERSION}`;
const ASSET_CACHE = `h4e-assets-${SW_VERSION}`;
const API_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const STAMP_HEADER = 'x-h4e-cached-at';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // The shell: the SPA entry. Hashed assets cache on first use.
    await cache.addAll(['/']).catch(() => { /* offline install — fine */ });
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, API_CACHE, ASSET_CACHE]);
    for (const name of await caches.keys()) {
      // Drop every cache we don't recognize — including v1's heroic4e-api-*.
      if (!keep.has(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

/** Paths whose answer is a function of the clock — the Proving Grounds week and the release stamp.
 *  A user's lobby read "ends today" for four days (BzENfggnJ7diIzK2Grle): the API said
 *  `Cache-Control: no-store` and this worker cached it for a week anyway. */
function isLiveApiPath(pathname) {
  return pathname.startsWith('/api/proving/') || pathname.startsWith('/api/meta/');
}

/** A response that asks not to be stored is not stored — no-store, no-cache and private all mean "ask again". */
function isCacheableByHeaders(response) {
  const cc = (response.headers.get('cache-control') ?? '').toLowerCase();
  return !/(?:^|[\s,])(?:no-store|no-cache|private)(?:$|[\s,=])/.test(cc);
}

/** Only cache API responses that are demonstrably good. */
async function validateApiResponse(response) {
  if (!response || response.status !== 200) return false;
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return false;
  try {
    const text = await response.clone().text();
    if (text.length < 3) return false; // "", "{}", cold-start blanks
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function stampedCopy(response) {
  const headers = new Headers(response.headers);
  headers.set(STAMP_HEADER, String(Date.now()));
  return response.clone().blob().then((body) => new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  }));
}

function isFresh(cached) {
  const stamp = Number(cached.headers.get(STAMP_HEADER) ?? 0);
  return stamp > 0 && (Date.now() - stamp) < API_TTL_MS;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase et al. untouched

  // ── API: cache-first with TTL + validation (the cost saver) ──
  if (url.pathname.startsWith('/api/')) {
    // Live ops data, never corpus: the admin dashboard froze for days when
    // these were cached (GA/usage/overview all served week-old snapshots).
    if (url.pathname.startsWith('/api/admin/')) return;
    // Responses that merge the user's synced homebrew stay live.
    if (url.searchParams.get('includeHomebrew') === 'true') return;
    // Clock-bound answers (the gauntlet week, the release stamp): never cached, never served stale.
    if (isLiveApiPath(url.pathname)) return;
    event.respondWith((async () => {
      const cache = await caches.open(API_CACHE);
      const cached = await cache.match(req);
      if (cached && isFresh(cached)) return cached;
      try {
        const fresh = await fetch(req);
        if (isCacheableByHeaders(fresh) && await validateApiResponse(fresh)) {
          const toStore = await stampedCopy(fresh);
          await cache.put(req, toStore);
        }
        return fresh;
      } catch (err) {
        // Offline: a stale-but-valid answer beats no answer.
        if (cached) return cached;
        throw err;
      }
    })());
    return;
  }

  // ── Hashed build assets: immutable, cache-first forever ──
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSET_CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      const fresh = await fetch(req);
      if (fresh.ok) await cache.put(req, fresh.clone());
      return fresh;
    })());
    return;
  }

  // ── Navigations: network-first, offline falls back to the shell ──
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(SHELL_CACHE);
        if (fresh.ok) await cache.put('/', fresh.clone());
        return fresh;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        const shell = await cache.match('/');
        if (shell) return shell;
        throw new Error('offline, no cached shell');
      }
    })());
  }
});

// ── Web push: campaign messages (0.8.349) ──
// The Messages view's "Alert me on this device" registers THIS worker with Firebase Cloud Messaging (getToken with
// serviceWorkerRegistration), so no separate firebase-messaging-sw.js and no FCM SDK in the worker: the Cloud
// Function sends a data-only web push (functions/messagingPushCore.js) and these two handlers show it and open the
// conversation. Nothing above (the caches) is involved.

/** Only an in-app path may be opened from a notification ("/campaign/…"); anything else opens /messages. */
function safePushLink(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') && !link.includes(String.fromCharCode(92))
    ? link
    : '/messages';
}

/** The notification a push asks for, or null when it isn't ours. FCM wraps data messages as { data: {...} }. */
function readPushPayload(payload) {
  const d = payload && typeof payload === 'object' ? (payload.data && typeof payload.data === 'object' ? payload.data : payload) : null;
  if (!d || d.kind !== 'h4e-message') return null;
  const n = payload.notification && typeof payload.notification === 'object' ? payload.notification : {};
  return {
    title: String(d.title || n.title || 'New message').slice(0, 200),
    body: String(d.body || n.body || '').slice(0, 300),
    tag: String(d.tag || 'h4e-message').slice(0, 200),
    link: safePushLink(d.link),
  };
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let payload = null;
    try { payload = event.data ? event.data.json() : null; } catch { payload = null; }
    const note = readPushPayload(payload);
    if (!note) return;
    // A tab of the site in front of the player already shows the bell and the unread count: no alert on top.
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.some((w) => w.focused && w.visibilityState === 'visible')) return;
    await self.registration.showNotification(note.title, {
      body: note.body,
      tag: note.tag,
      icon: '/pwa-192.png',
      badge: '/pwa-192.png',
      data: { link: note.link },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = safePushLink(event.notification.data && event.notification.data.link);
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = wins.filter((w) => {
      try { return new URL(w.url).origin === self.location.origin; } catch { return false; }
    });
    if (mine.length) {
      // an open tab routes in place (main.ts listens), so a table in progress is not reloaded
      const w = mine.find((c) => c.focused) || mine[0];
      try { await w.focus(); } catch { /* focus needs a user gesture on some browsers; the message still lands */ }
      w.postMessage({ type: 'h4e:open-link', link });
      return;
    }
    await self.clients.openWindow(link);
  })());
});
