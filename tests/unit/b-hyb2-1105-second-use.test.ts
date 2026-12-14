/**
 * 0.8.351 (B-HYB2 — OWED-1105 item 26): Dread Smite selected twice by a hybrid blackguard.
 *
 * Dread Smite (Hybrid), prod ID_CDJ_CLASS_FEATURE_HYBRID_DREAD_SMITE: "You can select the dread smite power whenever you
 * have the opportunity to gain or replace a class encounter attack power that has a level. If you already have dread
 * smite, you gain an additional use of the power if you select it again." The compendium files the second pick as
 * "Dread Smite (Second Use)" (ID_CDJ_POWER_DREAD_SMITE_II) at level 7, so a level-3 slot never listed it. For a hybrid,
 * the second-use row now passes the server's level filter at any slot level and the picker's exact-level filter; it is
 * still offered only once the first is held in ANOTHER slot, and PHB3's "one from each class" pairing still applies
 * (at levels 3–6 a hybrid has two encounter slots, one of which must be the other class's — so the second use lands in
 * practice from the level-7 slot on, or in the level-3 slot of a character whose level-7 slot holds the other class's).
 *
 * Run: node --import tsx --test tests/unit/b-hyb2-1105-second-use.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initPool } from '../../packages/server/src/db.ts';
import { getAvailablePowers } from '../../packages/server/src/services/builder.ts';
import { isSecondUseWithoutFirst, passesExactSlotLevel } from '../../packages/client/src/utils/hybridSubclassPicks.ts';
import { pairingRefuses, pairingVerdictForPicks } from '../../packages/client/src/utils/hybridPowerPairing.ts';

let lastSql = '';
function fakePool() {
  const pool = initPool('postgres://fake:fake@127.0.0.1:1/none') as unknown as { query: unknown };
  pool.query = async (sql: string) => {
    if (/COUNT\(\*\)::int as total/.test(sql)) return { rows: [{ total: 0 }] };
    if (/ORDER BY e\.level ASC, e\.name ASC LIMIT/.test(sql)) { lastSql = sql; return { rows: [] }; }
    return { rows: [] };
  };
}
const PARAMS = { className: 'Paladin', level: 3, powerUsage: 'Encounter', powerType: 'Attack', excludeSubvariants: true, limit: 500 };
const BG_WARLORD = { level: 3, className: 'Hybrid', raceName: 'Vryloka', hybridClassNames: ['Blackguard', 'Warlord'],
  hybridClassIds: ['ID_CDJ_HYBRID_CLASS_40003', 'ID_FMP_HYBRID_CLASS_359'], countsAsClasses: ['Blackguard', 'Paladin'] } as any;

test('server: a hybrid’s level filter admits a subclass "(Second Use)" row at any slot level; a plain class’s does not', async () => {
  fakePool();
  await getAvailablePowers(PARAMS as any, BG_WARLORD);
  assert.match(lastSql, /e\.level <= \$\d+ OR \(e\.level IS NULL AND e\.power_usage = 'At-Will' AND e\.power_type = 'Attack'\) OR \(e\.name ~\* '\\\(second use\\\)\\s\*\$' AND COALESCE\(e\.prereqs, ''\) ~\* '\(\^\|\[\^!a-z\]\)hybrid \[a-z\]'\)\)/);
  await getAvailablePowers(PARAMS as any, { level: 3, className: 'Paladin', raceName: 'Human' } as any);
  assert.doesNotMatch(lastSql, /second use/);
  await getAvailablePowers(PARAMS as any, undefined);
  assert.doesNotMatch(lastSql, /second use/);
});

const DREAD_II = { name: 'Dread Smite (Second Use)', level: 7, powerUsage: 'Encounter', hybridSubclassPick: true };
const DREAD = { name: 'Dread Smite', level: 1, powerUsage: 'Encounter', hybridSubclassPick: true };

test('picker: the second use passes the exact-level filter in a level-3 slot; a level-7 paladin power does not; the poison rows keep their own level', () => {
  assert.equal(passesExactSlotLevel(DREAD_II, 3), true);
  assert.equal(passesExactSlotLevel(DREAD, 3), true);
  assert.equal(passesExactSlotLevel({ name: 'Righteous Smite', level: 7, powerUsage: 'Encounter' }, 3), false);
  assert.equal(passesExactSlotLevel({ name: 'Hybrid Poison Use 9', level: 9, powerUsage: 'Daily', hybridSubclassPick: true }, 5), false);
  assert.equal(passesExactSlotLevel({ name: 'Second Use Thing', level: 9, powerUsage: 'Encounter' }, 3), false, 'only a subclass pick');
});

test('picker: offered only with Dread Smite held in another slot', () => {
  assert.equal(isSecondUseWithoutFirst(DREAD_II.name, ['On My Mark']), true);
  assert.equal(isSecondUseWithoutFirst(DREAD_II.name, ['Dread Smite', 'On My Mark']), false);
});

test('PHB3 pairing: a level-3 Blackguard|Warlord with Dread Smite at 1st must take a warlord power at 3rd — at 7th, with On My Mark there, the second use fits', () => {
  const halves = ['Blackguard', 'Warlord'];
  const queryClasses = ['Paladin', 'Warlord'];
  const at3 = pairingVerdictForPicks({ halves, queryClasses, usage: 'Encounter', slotLevels: [1, 3],
    picks: [{ name: 'Dread Smite', className: 'Paladin' } as any, null], activeIndex: 1 });
  assert.equal(pairingRefuses(at3, 'blackguard'), true, 'levels 3–6: the second encounter slot is the warlord’s');
  const at7 = pairingVerdictForPicks({ halves, queryClasses, usage: 'Encounter', slotLevels: [1, 3, 7],
    picks: [{ name: 'Dread Smite', className: 'Paladin' } as any, null, { name: 'On My Mark', className: 'Warlord' } as any], activeIndex: 1 });
  assert.equal(pairingRefuses(at7, 'blackguard'), false, 'level 7: the level-3 slot may hold Dread Smite (Second Use)');
});
