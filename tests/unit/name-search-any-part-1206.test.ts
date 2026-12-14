/**
 * (1Dm8zXtV): "a name search only works if you get the first part of the name right" — "word of e" found
 * Word of Exchange, "exchange" only as the 95th rules-text hit. Every name search now reads the shared tiers in
 * packages/server/src/services/nameMatch.ts: exact, prefix, a word in the name, anywhere in the name, then text.
 *
 * The first test runs the tier SQL over a fixed list (no compendium data needed). The second runs the real typeahead
 * search against the local mirror (DATABASE_URL, else 5433) and checks the plan keeps the name trigram index; it is
 * skipped when no database answers.
 *
 * Run: node --import tsx --test tests/unit/name-search-any-part-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameTierSql, nameTierOrderSql, typeaheadMatchSql } from '../../packages/server/src/services/nameMatch.ts';

const URL_ = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';

async function connect(t: { skip: (m: string) => void }) {
  let pg: typeof import('pg');
  try { pg = await import('pg'); } catch { t.skip('pg not installed'); return null; }
  const client = new pg.default.Client({ connectionString: URL_, connectionTimeoutMillis: 3000 });
  try { await client.connect(); } catch { t.skip('no database'); return null; }
  return client;
}

test('the tier SQL: exact, prefix, a word, anywhere — in that order', async (t) => {
  const t1 = nameTierSql('n', '$1');
  assert.match(t1.contains, /ILIKE '%' \|\| \$1 \|\| '%'/);
  assert.match(typeaheadMatchSql('$1'), /e\.name ILIKE '%' \|\| \$1 \|\| '%'/);
  assert.doesNotMatch(typeaheadMatchSql('$1'), /e\.name ILIKE \$1 \|\| '%'\)/, 'the match is no longer a prefix test');
  const client = await connect(t);
  if (!client) return;
  try {
    const names = ['Exchange', 'Exchange Power', 'Word of Exchange', 'Orb of Unlucky Exchanges', 'Interexchange', 'Mind Spike'];
    const { rows } = await client.query<{ n: string }>(
      `SELECT n FROM unnest($2::text[]) AS n WHERE ${t1.contains} ORDER BY ${nameTierOrderSql('n', '$1')}n`,
      ['exchange', names]);
    assert.deepEqual(rows.map(r => r.n), ['Exchange', 'Exchange Power', 'Orb of Unlucky Exchanges', 'Word of Exchange', 'Interexchange']);
    const half = await client.query<{ n: string }>(
      `SELECT n FROM unnest($2::text[]) AS n WHERE ${t1.contains} ORDER BY ${nameTierOrderSql('n', '$1')}n`,
      ['exch', ['Half-Exchange', 'Word of Exchange', 'Unrelated']]);
    assert.deepEqual(half.rows.map(r => r.n), ['Half-Exchange', 'Word of Exchange']);
  } finally { await client.end(); }
});

test('the compendium typeahead finds Word of Exchange by "exchange" near the top, through the name index', async (t) => {
  const probe = await connect(t);
  if (!probe) return;
  const have = await probe.query(`SELECT 1 FROM entries WHERE name = 'Word of Exchange' LIMIT 1`);
  if (have.rowCount === 0) { await probe.end(); t.skip('Word of Exchange not in this mirror'); return; }
  const plan = await probe.query(`EXPLAIN SELECT id FROM entries e WHERE ${typeaheadMatchSql('$1')}`.replace(/\$1/g, `'exchange'`));
  await probe.end();
  const planText = plan.rows.map((r: Record<string, string>) => r['QUERY PLAN']).join('\n');
  assert.match(planText, /idx_entries_name_trgm/, planText);
  assert.doesNotMatch(planText, /Seq Scan on entries/, planText);

  const { initPool, closePool } = await import('../../packages/server/src/db.ts');
  const { search } = await import('../../packages/server/src/services/search.ts');
  initPool(URL_);
  try {
    const res = await search({ q: 'exchange', mode: 'typeahead', limit: 20 } as never);
    const names = res.items.map(i => i.entry.name);
    const at = names.indexOf('Word of Exchange');
    assert.ok(at >= 0 && at < 12, `Word of Exchange at ${at}: ${names.join(', ')}`);
    // Name hits all rank above every rules-text-only hit.
    const firstText = res.items.findIndex(i => !/exchange/i.test(i.entry.name));
    const lastName = names.map(n => /exchange/i.test(n)).lastIndexOf(true);
    assert.ok(firstText === -1 || lastName < firstText, `name hits before text hits: ${names.join(', ')}`);
    const partial = await search({ q: 'xchang', mode: 'typeahead', limit: 50 } as never);
    assert.ok(partial.items.some(i => i.entry.name === 'Word of Exchange'), 'a piece from the middle of the name finds it');
  } finally { await closePool(); }
});
