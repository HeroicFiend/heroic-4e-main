/**
 * 0.8.351 (O-OPS-B, decision 19): the API's CDN policy. An explicit list of public compendium routes answers
 * `public, max-age=300, s-maxage=3600` (when the handler marked the response cacheable and it succeeded); every other
 * /api/** response is `no-cache`. Hosting no longer sets Cache-Control on /api/** (tests/unit/entry-cache-headers.test.ts),
 * so this is what reaches the browser and the CDN.
 *
 * Rows: the route list with its intended header; the decision table; the hook end to end (Fastify inject, HEAD too);
 * the list against the route files (every route that marks itself cacheable is listed, every listed route exists and
 * marks itself); the real app's 404 and health answers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import Fastify from 'fastify';
import {
  PUBLIC_API_CACHE_CONTROL, PUBLIC_API_ROUTES, UNCACHED_API_CACHE_CONTROL, apiCacheControl, registerApiCachePolicy,
} from '../../packages/server/src/util/apiCachePolicy.js';
import { setStaticCache } from '../../packages/server/src/util/cache.js';

const ROUTES_DIR = new URL('../../packages/server/src/routes/', import.meta.url);

/** The intended header per route: the listed GETs public, a sample of everything else no-cache (or its own stricter one). */
const INTENDED: Array<[string, string]> = [
  ...PUBLIC_API_ROUTES.map(r => [r, PUBLIC_API_CACHE_CONTROL] as [string, string]),
  ['POST /api/entries', UNCACHED_API_CACHE_CONTROL],
  ['POST /api/builder/powers', UNCACHED_API_CACHE_CONTROL],
  ['POST /api/interpreter/entry-bundles', UNCACHED_API_CACHE_CONTROL],
  ['GET /api/builder/recommendations', UNCACHED_API_CACHE_CONTROL],
  ['GET /api/builder/name-generator', UNCACHED_API_CACHE_CONTROL],
  ['GET /api/map-image', UNCACHED_API_CACHE_CONTROL],
  ['GET /api/characters', UNCACHED_API_CACHE_CONTROL],
  ['GET /api/campaigns/:id', UNCACHED_API_CACHE_CONTROL],
];

test('the route list and the header each route is meant to leave with', () => {
  assert.equal(PUBLIC_API_CACHE_CONTROL, 'public, max-age=300, s-maxage=3600');
  assert.equal(new Set(PUBLIC_API_ROUTES).size, PUBLIC_API_ROUTES.length, 'no duplicates');
  for (const r of PUBLIC_API_ROUTES) assert.match(r, /^GET \/api\//, `${r}: GETs under /api only`);
  for (const r of ['GET /api/entries', 'GET /api/entries/:id', 'GET /api/search', 'GET /api/builder/powers', 'GET /api/builder/feats', 'GET /api/filters/:category']) {
    assert.ok(PUBLIC_API_ROUTES.includes(r), `${r} is public`);
  }
  for (const [route, header] of INTENDED) {
    const [method, url] = route.split(' ');
    // what the handler marked: a public route marks itself (setStaticCache); the rest mark nothing, or mark public by mistake
    for (const marked of route.startsWith('GET') && PUBLIC_API_ROUTES.includes(route) ? ['public, max-age=3600, s-maxage=86400'] : [undefined, 'public, max-age=86400']) {
      assert.equal(apiCacheControl(method, url.replace(/:\w+/g, 'x'), url, 200, marked), header, `${route} (${marked ?? 'unmarked'})`);
    }
  }
});

test('the decision: listed + marked + 2xx is public; anything else no-cache; a stricter header is kept; not the API, untouched', () => {
  const P = PUBLIC_API_CACHE_CONTROL, N = UNCACHED_API_CACHE_CONTROL;
  const rows: Array<[string, string, string | undefined, number, string | undefined, string | null]> = [
    ['GET', '/api/entries?category=power', '/api/entries', 200, 'public, max-age=3600', P],
    ['HEAD', '/api/entries/abc', '/api/entries/:id', 200, 'public, max-age=3600', P],
    ['GET', '/api/entries?random=true', '/api/entries', 200, undefined, N],             // the random pick opts out
    ['GET', '/api/categories?excludeSources=x', '/api/categories', 200, undefined, N],  // a filtered list opts out
    ['GET', '/api/entries/missing', '/api/entries/:id', 404, undefined, N],
    ['GET', '/api/site-content/monster-themes', '/api/site-content/:key', 304, 'public, max-age=3600', P], // a 304 confirms the cached 200
    ['GET', '/api/map-image?u=x', '/api/map-image', 304, 'public, max-age=86400', N],                    // a 304 on an unlisted route stays no-cache
    ['GET', '/api/site-content/monster-themes', '/api/site-content/:key', 304, undefined, N],             // an unmarked 304 too
    ['GET', '/api/entries', '/api/entries', 500, 'public, max-age=3600', N],              // marked, then threw
    ['POST', '/api/entries', '/api/entries', 200, 'public, max-age=3600', N],             // no CDN keeps a POST
    ['GET', '/api/map-image?u=x', '/api/map-image', 200, 'public, max-age=86400, immutable', N], // not listed
    ['GET', '/api/proving/gauntlet', '/api/proving/gauntlet', 200, 'no-store', 'no-store'],
    ['GET', '/api/characters', '/api/characters', 200, 'private, max-age=0', 'private, max-age=0'],
    ['GET', '/api/nope', undefined, 404, undefined, N],
    ['GET', '/entry/abc', '/entry/:id', 200, 'public, max-age=300, s-maxage=3600', null],
    ['GET', '/health', '/health', 200, undefined, null],
    ['GET', '/sitemap.xml', '/sitemap.xml', 200, 'public, max-age=3600, s-maxage=86400', null],
  ];
  for (const [method, path, routeUrl, status, handler, want] of rows) {
    assert.equal(apiCacheControl(method, path, routeUrl, status, handler), want, `${method} ${path} ${status} ${handler ?? '-'}`);
  }
});

test('the hook end to end: listed routes public, unlisted and errors no-cache, HEAD like GET, non-API paths untouched', async () => {
  const app = Fastify();
  registerApiCachePolicy(app);
  for (const r of PUBLIC_API_ROUTES) {
    const url = r.slice(4);
    app.get(url, async (req, reply) => {
      if ((req.query as Record<string, string>).random) return { random: true };
      setStaticCache(reply);
      return { ok: url };
    });
  }
  app.post('/api/entries', async (_req, reply) => { setStaticCache(reply); return []; });
  app.get('/api/map-image', async (_req, reply) => { reply.header('Cache-Control', 'public, max-age=86400, s-maxage=604800, immutable'); return 'img'; });
  app.get('/api/proving/gauntlet', async (_req, reply) => { reply.header('Cache-Control', 'no-store'); return {}; });
  app.get('/api/characters', async () => []);
  app.get('/api/entries-throws', async (_req, reply) => { setStaticCache(reply); throw new Error('db'); });
  app.get('/entry/:id', async (_req, reply) => { reply.header('Cache-Control', 'public, max-age=300, s-maxage=3600'); return 'page'; });
  app.get('/health', async () => ({ status: 'ok' }));
  try {
    const cc = async (method: 'GET' | 'HEAD' | 'POST', url: string) => (await app.inject({ method, url })).headers['cache-control'];
    for (const r of PUBLIC_API_ROUTES) {
      const url = r.slice(4).replace(/:\w+/g, 'x1');
      assert.equal(await cc('GET', url), PUBLIC_API_CACHE_CONTROL, `GET ${url}`);
      assert.equal(await cc('HEAD', url), PUBLIC_API_CACHE_CONTROL, `HEAD ${url}`);
    }
    assert.equal(await cc('GET', '/api/entries?random=true'), UNCACHED_API_CACHE_CONTROL);
    assert.equal(await cc('POST', '/api/entries'), UNCACHED_API_CACHE_CONTROL);
    assert.equal(await cc('GET', '/api/map-image?u=x'), UNCACHED_API_CACHE_CONTROL);
    assert.equal(await cc('GET', '/api/proving/gauntlet'), 'no-store');
    assert.equal(await cc('GET', '/api/characters'), UNCACHED_API_CACHE_CONTROL);
    assert.equal(await cc('GET', '/api/entries-throws'), UNCACHED_API_CACHE_CONTROL);
    assert.equal(await cc('GET', '/api/no-such-route'), UNCACHED_API_CACHE_CONTROL);
    assert.equal(await cc('GET', '/entry/abc'), 'public, max-age=300, s-maxage=3600', 'the entry route keeps its own');
    assert.equal(await cc('GET', '/health'), undefined, 'not the API: untouched');
  } finally {
    await app.close();
  }
});

/** "METHOD /path" for every route in a route file that marks its response cacheable (setStaticCache / a public header). */
function markedRoutes(): Set<string> {
  const out = new Set<string>();
  for (const f of readdirSync(ROUTES_DIR)) {
    if (!f.endsWith('.ts')) continue;
    const lines = readFileSync(new URL(f, ROUTES_DIR), 'utf8').split(/\r?\n/);
    let method: string | null = null;
    let path: string | null = null;
    for (const l of lines) {
      const m = /app\.(get|post|put|delete|patch)\b/.exec(l);
      if (m) { method = m[1].toUpperCase(); path = null; }
      const p = /'(\/api\/[^']*)'/.exec(l);
      if (p && method && !path) path = p[1];
      if (method && path && /setStaticCache\(|'Cache-Control', 'public/.test(l)) out.add(`${method} ${path}`);
    }
  }
  return out;
}

test('the list against the route files: every GET that marks itself cacheable is listed, and every listed route marks itself', () => {
  const marked = markedRoutes();
  const markedGets = [...marked].filter(r => r.startsWith('GET ') && r !== 'GET /api/map-image');
  assert.deepEqual(markedGets.filter(r => !PUBLIC_API_ROUTES.includes(r)), [], 'a GET that marks itself cacheable but is not listed — list it (or stop marking it)');
  assert.deepEqual(PUBLIC_API_ROUTES.filter(r => !marked.has(r)), [], 'a listed route that never marks a response cacheable');
  // the one public GET left off on purpose: map images are users' uploads, not the compendium
  assert.ok(marked.has('GET /api/map-image') && !PUBLIC_API_ROUTES.includes('GET /api/map-image'));
});

test('the real app registers the hook before its routes: an unknown API path and a refused search leave no-cache, /health untouched', async () => {
  const { buildApp } = await import('../../packages/server/src/app.js');
  const app = await buildApp({ port: 0, host: '127.0.0.1', databaseUrl: '', logLevel: 'silent', corsOrigin: '*', authDisabled: true, allowedOrigins: '' });
  try {
    const nope = await app.inject({ method: 'GET', url: '/api/no-such-route' });
    assert.equal(nope.statusCode, 404);
    assert.equal(nope.headers['cache-control'], UNCACHED_API_CACHE_CONTROL);
    const bad = await app.inject({ method: 'GET', url: '/api/search?q=' });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.headers['cache-control'], UNCACHED_API_CACHE_CONTROL);
    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.headers['cache-control'], undefined);
  } finally {
    await app.close();
  }
});
