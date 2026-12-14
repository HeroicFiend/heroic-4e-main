/**
 * 0.8.365 (lane B leftover): a name search whose words are in the name in another order ("exchange word") found Word
 * of Exchange only as a rules-text hit, last of nine in name order. The shared name tiers now have a "words" tier — a
 * query of two or more words, each starting a word of the name, in any order — ranked after "a word in the name" and
 * before "anywhere in the name": the compendium typeahead (score 20 + similarity), the bot's lookups, and the
 * builder's feat and equipment pickers.
 *
 * Runs the tier SQL over a fixed list and the real typeahead against the local mirror (DATABASE_URL, else 5433);
 * skipped when no database answers.
 *
 * Run: node --import tsx --test tests/unit/name-search-words-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameTierSql, nameTierOrderSql } from '../../packages/server/src/services/nameMatch.ts';

const URL_ = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';

async function connect(t: { skip: (m: string) => void }) {
  let pg: typeof import('pg');
  try { pg = await import('pg'); } catch { t.skip('pg not installed'); return null; }
  const client = new pg.default.Client({ connectionString: URL_, connectionTimeoutMillis: 3000 });
  try { await client.connect(); } catch { t.skip('no database'); return null; }
  return client;
}

test('the words tier: every query word starts a word of the name, any order; one word is not this tier', async (t) => {
  const client = await connect(t);
  if (!client) return;
  try {
    const W = nameTierSql('n', '$1').words;
    const pick = async (q: string, names: string[]) => (await client.query<{ n: string }>(
      `SELECT n FROM unnest($2::text[]) AS n WHERE ${W} ORDER BY n`, [q, names])).rows.map(r => r.n);
    const names = ['Word of Exchange', 'Exchange Power', 'Half-Elf Wordsmith', 'Sword of Exchange', 'Mind Spike'];
    assert.deepEqual(await pick('exchange word', names), ['Word of Exchange']);
    assert.deepEqual(await pick('  Exch   WORD ', names), ['Word of Exchange'], 'word starts, any case and spacing');
    assert.deepEqual(await pick('elf word', names), ['Half-Elf Wordsmith'], 'a hyphen starts a word');
    assert.deepEqual(await pick('exchange', names), [], 'one word is the word tier, not this one');
    const order = await client.query<{ n: string }>(
      `SELECT n FROM unnest($2::text[]) AS n ORDER BY ${nameTierOrderSql('n', '$1')}n`,
      ['exchange word', ['Aardvark Words', 'Word of Exchange']]);
    assert.equal(order.rows[0].n, 'Word of Exchange');
  } finally { await client.end(); }
});

test('the compendium typeahead puts Word of Exchange first for "exchange word"', async (t) => {
  const probe = await connect(t);
  if (!probe) return;
  const have = await probe.query(`SELECT 1 FROM entries WHERE name = 'Word of Exchange' LIMIT 1`);
  await probe.end();
  if (have.rowCount === 0) { t.skip('Word of Exchange not in this mirror'); return; }
  const { initPool, closePool } = await import('../../packages/server/src/db.ts');
  const { search } = await import('../../packages/server/src/services/search.ts');
  initPool(URL_);
  try {
    const res = await search({ q: 'exchange word', mode: 'typeahead', limit: 20 } as never);
    const names = res.items.map(i => i.entry.name);
    assert.equal(names[0], 'Word of Exchange', names.join(', '));
  } finally { await closePool(); }
});
