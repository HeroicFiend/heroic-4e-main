/**
 * O-OPS (Nov 2026): entry pages are CDN-cacheable again. Cloud Run answers /entry/<id> with
 * `public, max-age=300, s-maxage=3600`, but heroic4e.com served `no-cache` (Vary: cookie, x-cache MISS on every hit):
 * firebase.json's catch-all `"source": "**"` set Cache-Control, and a Hosting header rule REPLACES the origin's on a
 * rewritten 2xx response (prod, Nov 3; 404s kept the origin's header).
 *
 * 0.8.351 (O-OPS-B, decision 19): the no-cache rule is now a regex that leaves /api/** and /entry/** to the origin, and
 * there is no /entry/** rule — so the entry route's own header reaches the CDN, including the DB-hiccup shell's
 * `private, no-cache` (0.8.348's /entry/** rule had replaced it with the public one). The API's own policy is in
 * tests/unit/api-cache-policy.test.ts. These rows pin firebase.json and the route (Fastify inject — the local `curl -I`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import {
  ENTRY_CACHE_CONTROL, HOMEBREW_ENTRY_CACHE_CONTROL, _setShellForTests, entryShareRoutes,
} from '../../packages/server/src/routes/entryShare.js';

type Rule = { source?: string; regex?: string; headers: Array<{ key: string; value: string }> };
const hosting = JSON.parse(readFileSync(new URL('../../firebase.json', import.meta.url), 'utf8')).hosting as {
  headers: Rule[]; rewrites: Array<{ source: string; run?: { serviceId: string } }>;
};
const SITEMAP_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400';

/** A Hosting rule's path test: `source` is a glob (`**` any depth, `*` one segment), `regex` an RE2 pattern (the one
 *  used here is plain enough to read the same in JavaScript). */
function ruleMatches(r: Rule, path: string): boolean {
  if (r.regex != null) return new RegExp(r.regex).test(path);
  const src = r.source ?? '';
  const re = new RegExp('^' + src.split('**').map(part => part.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$');
  return re.test(path);
}

/** The Cache-Control Hosting sends for a path: the LAST matching rule that sets it (later rules win — prod shows
 *  /assets/** immutable and /index.html no-store over the catch-all's no-cache); null = the origin's passes through. */
function hostingCacheControl(path: string): string | null {
  let value: string | null = null;
  for (const r of hosting.headers) {
    if (!ruleMatches(r, path)) continue;
    const h = r.headers.find(x => x.key.toLowerCase() === 'cache-control');
    if (h) value = h.value;
  }
  return value;
}

test('Hosting leaves the entry route its own policy, and repeats the homebrew-entry and sitemap ones', () => {
  assert.equal(hostingCacheControl('/entry/69df18c5-819b-453f-8a38-4defe1356742'), null, 'the origin decides');
  assert.equal(hostingCacheControl('/entry/ID_FMP_POWER_463'), null);
  assert.equal(hostingCacheControl('/homebrew/AbCdEfGhIjKl/entry/MnOpQrStUvWx'), HOMEBREW_ENTRY_CACHE_CONTROL);
  assert.equal(hostingCacheControl('/sitemap.xml'), SITEMAP_CACHE_CONTROL);
  assert.equal(hostingCacheControl('/sitemaps/entries-power.xml'), SITEMAP_CACHE_CONTROL);
});

test('everything else keeps its Hosting policy (SPA routes no-cache, the shell no-store, hashed assets immutable); /api/** is the origin\'s', () => {
  for (const p of ['/', '/compendium', '/compendium/power', '/homebrew', '/homebrew/AbCdEfGhIjKl', '/campaign/x', '/c/abc',
    '/entries', '/entry', '/api', '/apix/y', '/a', '/ap', '/e', '/en', '/ent', '/entr', '/entryx/1', '/builder', '/sheet']) {
    assert.equal(hostingCacheControl(p), 'no-cache', p);
  }
  for (const p of ['/api/proving/gauntlet', '/api/entries/abc', '/api/search?q=x', '/api/']) {
    assert.equal(hostingCacheControl(p), null, `${p}: the API's own policy (util/apiCachePolicy.ts)`);
  }
  assert.equal(hostingCacheControl('/index.html'), 'no-cache, no-store, must-revalidate');
  assert.equal(hostingCacheControl('/sw.js'), 'no-cache, no-store, must-revalidate');
  assert.equal(hostingCacheControl('/assets/index-abc.js'), 'public, max-age=31536000, immutable');
  assert.equal(hostingCacheControl('/data/manifest.json'), 'no-cache');
});

test('the no-cache rule is the only Cache-Control on every path, and the security headers stay on all of them', () => {
  const catchAll = hosting.headers.find(r => r.source === '**')!;
  assert.ok(!catchAll.headers.some(h => h.key.toLowerCase() === 'cache-control'), 'the catch-all no longer sets Cache-Control');
  for (const key of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Content-Security-Policy']) {
    assert.ok(catchAll.headers.some(h => h.key === key), key);
  }
  assert.ok(!hosting.headers.some(r => r.source === '/entry/**'), 'no /entry/** rule: the route\'s header passes');
  const noCache = hosting.headers.findIndex(r => r.regex != null);
  assert.equal(noCache, hosting.headers.findIndex(r => r.source === '**') + 1, 'right after the catch-all, before the specific rules');
  // RE2 has no lookahead: the regex spells "not /api/, not /entry/" out character by character
  assert.doesNotMatch(hosting.headers[noCache].regex!, /\(\?[=!<]/);
});

test('each cacheable rule sits on a path Hosting rewrites to the API, after the no-cache rule', () => {
  const noCache = hosting.headers.findIndex(r => r.regex != null);
  for (const src of ['/homebrew/*/entry/**', '/sitemap.xml', '/sitemaps/**']) {
    const i = hosting.headers.findIndex(r => r.source === src);
    assert.ok(i > noCache, `${src} after the no-cache rule`);
    assert.ok(hosting.rewrites.some(w => w.source === src && w.run?.serviceId === 'heroic4e-api'), `${src} is a Cloud Run rewrite`);
  }
  for (const src of ['/api/**', '/entry/**']) assert.ok(hosting.rewrites.some(w => w.source === src && w.run?.serviceId === 'heroic4e-api'));
  const sitemap = readFileSync(new URL('../../packages/server/src/routes/sitemap.ts', import.meta.url), 'utf8');
  assert.ok(sitemap.includes(`'Cache-Control', '${SITEMAP_CACHE_CONTROL}'`), 'the sitemap route sends the same policy');
});

test('the route sends those headers (local inject), the DB-hiccup shell its private one', async () => {
  _setShellForTests('<!doctype html><html><head><title>Heroic 4e</title></head><body><div id="app"></div></body></html>');
  const app = Fastify();
  await app.register(entryShareRoutes);
  try {
    // An id neither spelling accepts never reaches the database: the 404 shell, cacheable.
    const missing = await app.inject({ method: 'HEAD', url: '/entry/not%20a%20valid%20id%20%3C%3E' });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.headers['cache-control'], ENTRY_CACHE_CONTROL);
    // A valid id with no database (the pool was never opened in this process): the hiccup branch — the plain shell,
    // not cacheable, and now nothing in firebase.json replaces that.
    const hiccup = await app.inject({ method: 'GET', url: '/entry/69df18c5-819b-453f-8a38-4defe1356742' });
    assert.equal(hiccup.statusCode, 200);
    assert.equal(hiccup.headers['cache-control'], 'private, no-cache');
    assert.equal(hostingCacheControl('/entry/69df18c5-819b-453f-8a38-4defe1356742'), null);
    // Homebrew without Firebase configured: the generic page, the short policy.
    const hb = await app.inject({ method: 'GET', url: '/homebrew/AbCdEfGhIjKl/entry/MnOpQrStUvWx' });
    assert.equal(hb.statusCode, 200);
    assert.equal(hb.headers['cache-control'], HOMEBREW_ENTRY_CACHE_CONTROL);
  } finally {
    await app.close();
    _setShellForTests(null);
  }
});
