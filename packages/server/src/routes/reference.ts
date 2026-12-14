/**
 * Reference data routes: sources, categories, filter options.
 * These return small, cacheable datasets.
 */

import type { FastifyInstance } from 'fastify';
import { listSources, listCategories, getFilterOptions } from '../services/reference.js';
import { setStaticCache } from '../util/cache.js';

export async function referenceRoutes(app: FastifyInstance): Promise<void> {

  // GET /api/sources
  app.get('/api/sources', async (_request, reply) => {
    setStaticCache(reply);
    return listSources();
  });

  function parseCategoryOpts(q: Record<string, any>) {
    const parseSourceList = (val: unknown): string[] | undefined => {
      if (Array.isArray(val)) return val.filter(Boolean);
      if (typeof val === 'string' && val) return val.split(',').filter(Boolean);
      return undefined;
    };
    return {
      excludeSources: parseSourceList(q.excludeSources),
      includeHomebrew: q.includeHomebrew === true || q.includeHomebrew === 'true',
    };
  }

  // GET /api/categories (unfiltered or small filter — cached)
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/categories',
    async (request, reply) => {
      const opts = parseCategoryOpts(request.query);
      // Only cache when no filters are applied
      if (!opts.excludeSources) setStaticCache(reply);
      return listCategories(opts);
    },
  );

  // POST /api/categories (large source filter lists)
  app.post<{ Body: Record<string, unknown> }>(
    '/api/categories',
    async (request) => {
      return listCategories(parseCategoryOpts(request.body as Record<string, any>));
    },
  );

  // GET /api/filters/:category
  app.get<{
    Params: { category: string };
  }>('/api/filters/:category', async (request, reply) => {
    const { category } = request.params;
    setStaticCache(reply);
    return getFilterOptions(category);
  });
}
