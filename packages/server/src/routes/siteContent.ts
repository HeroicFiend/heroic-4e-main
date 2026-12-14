/**
 * GET /api/site-content/:key — public site content that is not a compendium entry (0.8.369): the monster themes
 * and functional templates, and the ghost character template. Read-only, the same for everyone, cached like the
 * other compendium reads (util/apiCachePolicy.ts lists the route), with an ETag so an unchanged row is not sent again.
 *
 * A key with no row — or a database older than migration 106, which has no table yet — answers 404
 * `{ error: 'not installed' }`, so the client can say the content is not installed rather than fail.
 */
import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';
import { setStaticCache } from '../util/cache.js';

export const SITE_CONTENT_KEY = /^[a-z0-9-]{1,64}$/;

/** Postgres "undefined_table": the database predates the table. */
const UNDEFINED_TABLE = '42P01';

/** True when the request's If-None-Match names this ETag (a list, or `*`). */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const list = (Array.isArray(header) ? header.join(',') : header).split(',').map(s => s.trim().replace(/^W\//, ''));
  return list.includes('*') || list.includes(etag);
}

type Query = (sql: string, params: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;

/** `query` stands in for the database in tests; the app passes nothing and the shared pool is used. */
export async function siteContentRoutes(app: FastifyInstance, opts: { query?: Query } = {}): Promise<void> {
  const query: Query = opts.query ?? ((sql, params) => getPool().query(sql, params));

  app.get<{ Params: { key: string } }>('/api/site-content/:key', async (request, reply) => {
    const { key } = request.params;
    if (!SITE_CONTENT_KEY.test(key)) return reply.code(400).send({ error: 'bad key' });

    let row: { format: number; content: unknown; updated_at: Date; hash: string } | undefined;
    try {
      const { rows } = await query(
        'SELECT format, content, updated_at, md5(content::text) AS hash FROM site_content WHERE key = $1',
        [key],
      );
      row = rows[0] as typeof row;
    } catch (err) {
      if ((err as { code?: string }).code === UNDEFINED_TABLE) return reply.code(404).send({ error: 'not installed' });
      throw err;
    }
    if (!row) return reply.code(404).send({ error: 'not installed' });

    // The hash covers the content and its format, so the tag changes exactly when the answer would.
    const etag = `"sc-${row.format}-${row.hash}"`;
    setStaticCache(reply);
    reply.header('ETag', etag);
    if (etagMatches(request.headers['if-none-match'], etag)) return reply.code(304).send();
    return { key, format: row.format, content: row.content, updatedAt: new Date(row.updated_at).toISOString() };
  });
}
