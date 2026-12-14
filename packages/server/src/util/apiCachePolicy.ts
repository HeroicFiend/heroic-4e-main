/**
 * 0.8.351 (O-OPS-B, decision 19): which API responses a shared cache (Firebase Hosting's CDN) may keep.
 *
 * Until 0.8.350 firebase.json's catch-all header rule set `Cache-Control: no-cache` on every path, and a Hosting header
 * rule REPLACES the origin's on a rewritten 2xx response — so no compendium API response ever reached the CDN, whatever
 * `setStaticCache` said. firebase.json now leaves /api/** (and /entry/**) to the origin, and this is the origin's policy:
 *
 *   - an explicit list of public compendium routes (below: the entries, search, reference, builder-data,
 *     interpreter and site-content GETs — all read the compendium in Postgres, none reads the user) answers
 *     `public, max-age=300, s-maxage=3600` when its handler marked the response cacheable (`setStaticCache`) and it
 *     succeeded (or answered 304 Not Modified). A handler that opts a response out (a random pick, a filtered category list) leaves it unmarked;
 *   - every other /api/** response is `no-cache` (a stricter `no-store` / `private` a handler set is kept), as the
 *     Hosting catch-all made it before — POSTs, the user's own data, errors, unknown routes.
 *
 * A new public route must be added to the list on purpose; tests/unit/api-cache-policy.test.ts pins the list against
 * the routes that call `setStaticCache` and against firebase.json.
 */
import type { FastifyInstance } from 'fastify';

export const PUBLIC_API_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600';
export const UNCACHED_API_CACHE_CONTROL = 'no-cache';

/** "METHOD /route/pattern" exactly as Fastify registers it (`request.routeOptions.url`). GET only: no CDN keeps a POST. */
export const PUBLIC_API_ROUTES: readonly string[] = [
  // compendium entries and search
  'GET /api/entries',
  'GET /api/entries/:id',
  'GET /api/iws-resolve',
  'GET /api/search',
  // reference lists
  'GET /api/sources',
  'GET /api/categories',
  'GET /api/filters/:category',
  // builder data (user-independent: the compendium's options, never the build)
  'GET /api/builder/races',
  'GET /api/builder/classes',
  'GET /api/builder/themes',
  'GET /api/builder/backgrounds',
  'GET /api/builder/deities',
  'GET /api/builder/rituals',
  'GET /api/builder/class-info/:id',
  'GET /api/builder/race-info/:id',
  'GET /api/builder/base-armors',
  'GET /api/builder/class-features/:id',
  'GET /api/builder/racial-traits/:id',
  'GET /api/builder/grants/:id',
  'GET /api/builder/paragon-paths',
  'GET /api/builder/epic-destinies',
  'GET /api/builder/path-features/:id',
  'GET /api/builder/powers',
  'GET /api/builder/feats',
  'GET /api/builder/equipment',
  'GET /api/builder/multiclass-powers',
  'GET /api/builder/class-subchoices/:id',
  'GET /api/builder/companion-options/:classId',
  'GET /api/builder/source-provenance',
  // the rules interpreter's compendium bundles
  'GET /api/interpreter/scaffolding',
  'GET /api/interpreter/name-map',
  'GET /api/interpreter/entry-bundle/:id',
  'GET /api/interpreter/category-options/:id',
  'GET /api/interpreter/resolve-id/:internalId',
  'GET /api/interpreter/skill-options/:categoryId',
  // site content that is not a compendium entry (monster themes/templates, character templates; 0.8.369)
  'GET /api/site-content/:key',
];
const PUBLIC = new Set(PUBLIC_API_ROUTES);

/**
 * The Cache-Control an /api/** response leaves with, or null when the path is not the API's (left alone).
 * `handlerValue` is what the handler set (undefined when nothing).
 */
export function apiCacheControl(method: string, path: string, routeUrl: string | undefined, statusCode: number, handlerValue: string | undefined): string | null {
  if (!path.startsWith('/api/')) return null;
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  const listed = routeUrl != null && PUBLIC.has(`${m} ${routeUrl}`);
  const marked = handlerValue != null && /\bpublic\b/i.test(handlerValue);
  // 0.8.369: a 304 confirms the cached 200, so it carries the same header (else the browser's copy turns no-cache).
  const ok = (statusCode >= 200 && statusCode < 300) || statusCode === 304;
  if (listed && marked && ok) return PUBLIC_API_CACHE_CONTROL;
  if (handlerValue != null && /\b(?:no-store|private)\b/i.test(handlerValue)) return handlerValue;
  return UNCACHED_API_CACHE_CONTROL;
}

/** The hook (registered before the routes, so it covers every one of them, the 404 handler and the plugins' replies). */
export function registerApiCachePolicy(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    const current = reply.getHeader('cache-control');
    const value = apiCacheControl(request.method, request.url, request.routeOptions?.url, reply.statusCode,
      current == null ? undefined : String(current));
    if (value != null) reply.header('Cache-Control', value);
    return payload;
  });
}
