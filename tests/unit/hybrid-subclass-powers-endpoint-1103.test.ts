/**
 * 0.8.349 (B-HYB — RFacxYZDQIPg6sgB6tak, q3x1XcOywpW4uTX0gTuE): /api/builder/powers for an
 * Essentials subclass hybrid. The picker's sub-variant filter dropped every leveled row whose header carries no level
 * number (a feature's grant, never a pick) — and Dread Smite ("Paladin Attack"), Assassin's Strike (Hybrid) and the
 * Hybrid Poison Use rows ("Assassin Attack") are exactly that shape, while every paladin / assassin encounter and
 * daily row carries "!Hybrid Blackguard" / an executioner exclusion. A hybrid blackguard's or executioner's slot
 * listed nothing. Those rows are admitted for a HYBRID character (and flagged `hybridSubclassPick`); prerequisites
 * keep each to its own half.
 *
 * The pool is faked: the test reads the SQL the service builds and feeds it the production rows' shapes.
 *
 * Run: node --import tsx --test tests/unit/hybrid-subclass-powers-endpoint-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initPool } from '../../packages/server/src/db.ts';
import { getAvailablePowers } from '../../packages/server/src/services/builder.ts';

const row = (over: Record<string, unknown>) => ({
  id: `uuid-${over.internal_id}`, category: 'power', level: 1, tier: 'heroic', source_book: 'X', keywords: [],
  action_type: 'Free Action', power_usage: 'Encounter', power_type: 'Attack', attack_type: 'Personal',
  class_name: 'Paladin', display_text: 'Paladin Attack', short_description: null, print_prereqs: null, flavor: null,
  power_fields: {}, ...over,
});
// Production rows (heroic4e.com/api/entries, 2026-11-03).
const DREAD = row({ internal_id: 'ID_FMP_POWER_13815', name: 'Dread Smite', prereqs: 'Blackguard or Hybrid Blackguard' });
const ARCING = row({ internal_id: 'ID_FMP_POWER_X', name: 'Arcing Smite', level: 3, display_text: 'Paladin Attack 3',
  action_type: 'Standard Action', attack_type: 'Melee', prereqs: '!Hybrid Blackguard, !Hybrid Cavalier' });

let lastSql = '';
function fakePool(rows: unknown[]) {
  const pool = initPool('postgres://fake:fake@127.0.0.1:1/none') as unknown as { query: unknown };
  pool.query = async (sql: string) => {
    if (/COUNT\(\*\)::int as total/.test(sql)) return { rows: [{ total: rows.length }] };
    if (/ORDER BY e\.level ASC, e\.name ASC LIMIT/.test(sql)) { lastSql = sql; return { rows }; }
    return { rows: [] };
  };
}

const PARAMS = { className: 'Paladin', level: 3, powerUsage: 'Encounter', powerType: 'Attack', excludeSubvariants: true, limit: 500 };
const BG_WARLORD = { level: 3, className: 'Hybrid', raceName: 'Vryloka', hybridClassNames: ['Blackguard', 'Warlord'],
  hybridClassIds: ['ID_CDJ_HYBRID_CLASS_40003', 'ID_FMP_HYBRID_CLASS_359'], countsAsClasses: ['Blackguard', 'Paladin'] } as any;

test('a hybrid’s query admits the "Hybrid <class>" rows past the headerless-row filter; Dread Smite opens, Arcing Smite does not', async () => {
  fakePool([DREAD, ARCING]);
  const out = await getAvailablePowers(PARAMS as any, BG_WARLORD) as { items: any[] };
  assert.match(lastSql, /display_text ~ '\[0-9\]' OR COALESCE\(e\.prereqs, ''\) ~\* '\(\^\|\[\^!a-z\]\)hybrid \[a-z\]'/);
  const dread = out.items.find(i => i.name === 'Dread Smite');
  const arcing = out.items.find(i => i.name === 'Arcing Smite');
  assert.equal(dread.hybridSubclassPick, true);
  assert.equal(dread.eligible, true);
  assert.equal(dread.eligibilityConfidence, 'full');
  assert.equal(arcing.hybridSubclassPick, undefined);
  assert.equal(arcing.eligible, false, 'the parent class’s own encounter powers stay closed to a hybrid blackguard');
});

test('a plain class’s query keeps the old filter — no subclass rows are even fetched', async () => {
  fakePool([ARCING]);
  await getAvailablePowers(PARAMS as any, { level: 3, className: 'Paladin', raceName: 'Human' } as any);
  assert.doesNotMatch(lastSql, /hybrid \[a-z\]/);
  assert.match(lastSql, /e\.display_text IS NULL OR e\.display_text ~ '\[0-9\]'\)/);
  await getAvailablePowers(PARAMS as any, undefined);
  assert.doesNotMatch(lastSql, /hybrid \[a-z\]/, 'no character context: no subclass rows');
});
