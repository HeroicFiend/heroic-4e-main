/**
 * Search route.
 */

import type { FastifyInstance } from 'fastify';
import { search, normalizeSearchQuotes } from '../services/search.js';
import type { SearchParams } from '@heroic4e/shared';
import { setStaticCache } from '../util/cache.js';

export async function searchRoutes(app: FastifyInstance): Promise<void> {

  // GET /api/search
  app.get<{
    Querystring: Record<string, string | undefined>;
  }>('/api/search', async (request, reply) => {
    const q = request.query;

    if (!q.q || q.q.trim().length === 0) {
      return reply.code(400).send({ error: 'Search query "q" is required' });
    }

    if (q.q.trim().length < 2) {
      return reply.code(400).send({ error: 'Search query must be at least 2 characters' });
    }

    // Facet maps arrive as JSON-encoded query params (GET-friendly);
    // malformed JSON is simply ignored.
    const parseMap = (raw: string | undefined): Record<string, string[]> | undefined => {
      if (!raw || raw.length > 4000) return undefined;
      try {
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
        const out: Record<string, string[]> = {};
        for (const [k, v] of Object.entries(obj)) {
          if (k.length > 40 || !Array.isArray(v)) continue;
          const clean = v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 120).slice(0, 50);
          if (clean.length > 0) out[k] = clean;
        }
        return Object.keys(out).length > 0 ? out : undefined;
      } catch { /* ignored */ }
      return undefined;
    };
    const safeInt = (v: string | undefined) => {
      if (v === undefined) return undefined;
      const n = parseInt(v, 10);
      return isNaN(n) ? undefined : n;
    };

    const params: SearchParams = {
      q: normalizeSearchQuotes(q.q.trim()),
      category: q.category,
      offset: safeInt(q.offset),
      limit: q.limit ? parseInt(q.limit, 10) : undefined,
      mode: (q.mode as SearchParams['mode']) || 'typeahead',
      include: parseMap(q.include),
      exclude: parseMap(q.exclude),
      level_min: safeInt(q.level_min),
      level_max: safeInt(q.level_max),
      goldMax: safeInt(q.goldMax),
      excludeSources: q.excludeSources ? q.excludeSources.split(',').filter(Boolean) : undefined,
      // Whitelist, not passthrough — the value lands in an ORDER BY ternary.
      sort: q.sort === 'level' ? 'level' : q.sort === 'source' ? 'source' : q.sort === 'name' ? 'name' : undefined,
    };

    const result = await search(params);
    // 0.8.351 (O-OPS-B, decision 19): the compendium's own text, the same for everyone — CDN-cacheable (apiCachePolicy).
    setStaticCache(reply);
    return result;
  });
}
