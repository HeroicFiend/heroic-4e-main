/**
 * GET /api/site-content/:key (packages/server/src/routes/siteContent.ts, 0.8.369) with a stand-in database:
 * the key is checked before any query (400), a missing row or a missing table is 404 "not installed", a found row
 * carries the public cache header and an ETag, and a request naming that ETag gets 304 with the same header.
 * Also migrations 106 and 107: the schema file inserts nothing; the rows file is a stub. Its three rows were applied
 * to the hosted site's database by 0.8.369 and travel in the data pack from then on (docs/DATA.md), so their content
 * is no longer in this repository to test. `npm run check:site-content` runs the client's own checks on what an API
 * serves.
 *
 * Run: node --import tsx --test tests/unit/site-content-route-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { siteContentRoutes, etagMatches } from '../../packages/server/src/routes/siteContent.js';
import { PUBLIC_API_CACHE_CONTROL, PUBLIC_API_ROUTES, UNCACHED_API_CACHE_CONTROL, registerApiCachePolicy } from '../../packages/server/src/util/apiCachePolicy.js';

type Row = { format: number; content: unknown; updated_at: Date; hash: string };

async function appWith(query: (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>) {
  const app = Fastify();
  registerApiCachePolicy(app);
  await app.register(siteContentRoutes, { query } as never);
  return app;
}

const ROW: Row = { format: 1, content: [{ id: 'made-up' }], updated_at: new Date('2026-12-14T00:00:00Z'), hash: 'abc123' };

test('the route is on the public cache list', () => {
  assert.ok(PUBLIC_API_ROUTES.includes('GET /api/site-content/:key'));
});

test('a key outside [a-z0-9-]{1,64} is 400 before any query', async () => {
  let queried = 0;
  const app = await appWith(async () => { queried++; return { rows: [ROW] }; });
  try {
    for (const key of ['UPPER', 'has_underscore', 'dot.dot', 'a'.repeat(65), '%27%3B%20drop', 'sp%20ace']) {
      const r = await app.inject({ method: 'GET', url: `/api/site-content/${key}` });
      assert.equal(r.statusCode, 400, key);
      assert.equal(r.headers['cache-control'], UNCACHED_API_CACHE_CONTROL);
    }
    assert.equal(queried, 0);
  } finally {
    await app.close();
  }
});

test('a found row: 200 with key, format, content and updatedAt, the public header and an ETag; the query is parameterised', async () => {
  const seen: unknown[][] = [];
  const app = await appWith(async (sql, params) => {
    seen.push([sql, params]);
    return { rows: [ROW] };
  });
  try {
    const r = await app.inject({ method: 'GET', url: '/api/site-content/monster-themes' });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json(), { key: 'monster-themes', format: 1, content: [{ id: 'made-up' }], updatedAt: '2026-12-14T00:00:00.000Z' });
    assert.equal(r.headers['cache-control'], PUBLIC_API_CACHE_CONTROL);
    assert.equal(r.headers.etag, '"sc-1-abc123"');
    const [sql, params] = seen[0] as [string, unknown[]];
    assert.match(sql, /WHERE key = \$1/);
    assert.ok(!sql.includes('monster-themes'), 'the key is never in the SQL text');
    assert.deepEqual(params, ['monster-themes']);
  } finally {
    await app.close();
  }
});

test('If-None-Match with the ETag: 304, no body, the same public header', async () => {
  const app = await appWith(async () => ({ rows: [ROW] }));
  try {
    for (const inm of ['"sc-1-abc123"', 'W/"sc-1-abc123"', '"other", "sc-1-abc123"', '*']) {
      const r = await app.inject({ method: 'GET', url: '/api/site-content/monster-themes', headers: { 'if-none-match': inm } });
      assert.equal(r.statusCode, 304, inm);
      assert.equal(r.body, '');
      assert.equal(r.headers.etag, '"sc-1-abc123"');
      assert.equal(r.headers['cache-control'], PUBLIC_API_CACHE_CONTROL);
    }
    const stale = await app.inject({ method: 'GET', url: '/api/site-content/monster-themes', headers: { 'if-none-match': '"sc-1-old"' } });
    assert.equal(stale.statusCode, 200);
  } finally {
    await app.close();
  }
  assert.equal(etagMatches(undefined, '"x"'), false);
  assert.equal(etagMatches(['"a"', '"x"'], '"x"'), true);
});

test('no row, or no table yet (a database older than migration 106): 404 not installed, never a 500', async () => {
  const empty = await appWith(async () => ({ rows: [] }));
  const noTable = await appWith(async () => { throw Object.assign(new Error('relation "site_content" does not exist'), { code: '42P01' }); });
  const broken = await appWith(async () => { throw Object.assign(new Error('connection lost'), { code: '08006' }); });
  try {
    for (const app of [empty, noTable]) {
      const r = await app.inject({ method: 'GET', url: '/api/site-content/monster-themes' });
      assert.equal(r.statusCode, 404);
      assert.deepEqual(r.json(), { error: 'not installed' });
      assert.equal(r.headers['cache-control'], UNCACHED_API_CACHE_CONTROL, 'a 404 is not kept by the CDN');
    }
    const r = await broken.inject({ method: 'GET', url: '/api/site-content/monster-themes' });
    assert.equal(r.statusCode, 500, 'any other database failure is still an error');
  } finally {
    await Promise.all([empty.close(), noTable.close(), broken.close()]);
  }
});

// ── migrations ───────────────────────────────────────────────────────────
const MIGRATIONS = new URL('../../packages/db/migrations/', import.meta.url);
const m106 = readFileSync(new URL('106_site_content.sql', MIGRATIONS), 'utf8');
const m107 = readFileSync(new URL('107_site_content_book_tables.sql', MIGRATIONS), 'utf8');
const code = (sql: string) => sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');

test('106 creates the table and inserts nothing', () => {
  assert.match(m106, /^-- 106: site_content — public site content only, served to anyone by key\. Never a person's data and never a secret\./);
  assert.match(code(m106), /CREATE TABLE IF NOT EXISTS site_content/);
  assert.match(code(m106), /format\s+integer/);
  assert.doesNotMatch(code(m106), /\bINSERT\b/i);
});

test('107 is a stub: it keeps its name and its first line, says where its rows went, and runs nothing', () => {
  assert.match(m107, /^-- 107: the three rows of site_content \(migration 106\)/);
  assert.match(m107, /^-- The statements of this migration are not kept in this repository\.$/m);
  assert.match(m107, /data pack \(docs\/DATA\.md\)/);
  // A database records a migration by file name, so the hosted site never runs this file again; an empty database
  // runs one statement that changes nothing, and the three rows come with the data pack.
  assert.equal(code(m107).trim(), 'SELECT 1;');
});
