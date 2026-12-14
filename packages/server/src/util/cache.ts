/**
 * Cache-Control helpers for Fastify responses.
 *
 * The compendium API serves source-book-derived data (classes, races, feats,
 * powers, equipment, paragon paths, etc.) that only changes when an importer
 * is run. That data is safe to cache aggressively in the browser AND in any
 * shared cache (Cloudflare, Cloud CDN, Firebase Hosting CDN) sitting in front
 * of Cloud Run.
 *
 * Why this matters: every cache hit is one fewer Cloud SQL query. With the
 * site sized to db-f1-micro, this is the primary mechanism keeping costs and
 * latency under control.
 *
 * Defaults (chosen as a balance between cost and content-freshness during
 * developer-run imports):
 *   - max-age 1h            — browser revalidates after an hour
 *   - s-maxage 24h          — shared caches (CDN) hold for a day
 *   - stale-while-revalidate 24h — for the next day after expiry, serve stale
 *                                  immediately and refresh in background
 *
 * If you change importer cadence or need faster invalidation after a deploy,
 * tune the constants below — every cache-marked route reads from here.
 *
 * 0.8.351 (O-OPS-B, decision 19): this MARKS a response cacheable; the value
 * that leaves the server is util/apiCachePolicy.ts's — `public, max-age=300,
 * s-maxage=3600` on its explicit list of public compendium routes, `no-cache`
 * on every other /api/** route (a route must be listed to reach the CDN).
 * Until then Hosting's catch-all replaced it with no-cache on every 2xx.
 */

import type { FastifyReply } from 'fastify';

const ONE_HOUR_S = 60 * 60;
const ONE_DAY_S = 24 * ONE_HOUR_S;

export interface CacheOptions {
  /** Browser/private cache lifetime in seconds. Default 1h. */
  maxAge?: number;
  /** Shared cache (CDN) lifetime in seconds. Default 1d. */
  sMaxAge?: number;
  /** Stale-while-revalidate window in seconds. Default 1d. */
  staleWhileRevalidate?: number;
}

/**
 * Mark a response as a cacheable static-reference payload. Call this before
 * returning from any handler whose response only depends on the URL (and
 * source-book data), not on the authenticated user.
 *
 * Do NOT call this on:
 *   - user-specific endpoints (anything that reads request.user, e.g. /api/campaigns/join)
 *   - mutation endpoints (POST that creates data, PUT, PATCH, DELETE)
 *   - random/non-deterministic endpoints (/api/dice/*, /api/builder/name-generator)
 *   - endpoints that depend on character build state
 *     (/api/builder/recommendations, /api/builder/validate-build)
 */
export function setStaticCache(reply: FastifyReply, opts: CacheOptions = {}): void {
  const maxAge = opts.maxAge ?? ONE_HOUR_S;
  const sMaxAge = opts.sMaxAge ?? ONE_DAY_S;
  const swr = opts.staleWhileRevalidate ?? ONE_DAY_S;
  reply.header(
    'Cache-Control',
    `public, max-age=${maxAge}, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`,
  );
}
