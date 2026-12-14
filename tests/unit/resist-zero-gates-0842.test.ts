/**
 * 0.8.342 (nUgmfqTn94fXdiVRtvhQ): "if you already have fire resistance, it increases by N instead".
 *
 * The data writes that sentence as two statadd rows on one element — `zero="true"` (only while the stat it adds to is
 * zero) and `non-zero="true"` (only once it is above zero). The handler read the attribute VALUE as the name of the
 * stat to test, so every zero row tested a stat called "true" (always 0 → always applied) and every non-zero row
 * never applied. A level-10 Tiefling Desert Wind monk with the Devil's Pawn theme showed resist fire 25: the racial
 * 10, Mental Crucible's 5 and the Devil's Pawn's 10, all three. The book gives 17: racial 10, +2 from Mental
 * Crucible ("if you already have fire resistance that is equal to or higher… increase it by 2", migration 084) and
 * +5 from the Devil's Pawn ("if you already have fire resistance as a racial trait, it increases by 5").
 *
 * The rows below are the elements' own rules as the compendium serves them (Desert Wind with 084's row).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createContext } from '../../packages/shared/src/interpreter/context.js';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.js';
import type { EntryWithRules } from '../../packages/shared/src/interpreter/types.js';

const entry = (internalId: string, name: string, rules: Array<{ tag: string; attrs: Record<string, string> }>): EntryWithRules =>
  ({ internalId, name, elementType: 'Class Feature', rules } as unknown as EntryWithRules);

const TIEFLING_FIRE_RESISTANCE = entry('ID_FMP_RACIAL_TRAIT_39', 'Fire Resistance', [
  { tag: 'statadd', attrs: { name: '_generic fire resist', value: '+5' } },
  { tag: 'statadd', attrs: { name: '_generic fire resist', value: '+HALF-LEVEL' } },
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '_generic fire resist', type: 'resist' } },
]);
const DESERT_WIND = entry('ID_FMP_CLASS_FEATURE_4331', 'Desert Wind', [
  { tag: 'statadd', attrs: { name: 'Mental Crucible', value: '+5' } },
  { tag: 'statadd', attrs: { name: 'Mental Crucible', value: '+5', requires: 'Paragon tier' } },
  { tag: 'statadd', attrs: { name: 'Mental Crucible', value: '+5', requires: 'epic tier' } },
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+Mental Crucible', type: 'Class Feature', zero: 'true' } },
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+2', type: 'Class Feature', 'non-zero': 'true' } },
]);
const DEVILS_PAWN_10 = entry('ID_FMP_CLASS_FEATURE_3948', "Level 10 Devil's Pawn Feature", [
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+10', type: 'resist', zero: 'true' } },
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+5', 'non-zero': 'true' } },
]);
const FIREDANCER = entry('ID_FMP_FEAT_3729', 'Firedancer', [
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+5', type: 'resist', zero: 'true' } },
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+5', type: 'resist', 'non-zero': 'true' } },
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+5', type: 'resist', requires: '11 level', zero: 'true' } },
  { tag: 'statadd', attrs: { name: 'resist:fire', value: '+5', type: 'resist', requires: '11 level', 'non-zero': 'true' } },
]);

function fire(level: number, entries: EntryWithRules[]): number {
  const ctx = createContext(level);
  for (const e of entries) evaluateEntry(e, ctx);
  return ctx.stats.get('resist:fire') ?? 0;
}

test("the reported build: a level-10 Tiefling Desert Wind monk with the Devil's Pawn resists 17 fire, not 25", () => {
  assert.equal(fire(10, [TIEFLING_FIRE_RESISTANCE]), 10, 'racial: 5 + half level');
  assert.equal(fire(10, [TIEFLING_FIRE_RESISTANCE, DESERT_WIND]), 12, 'Mental Crucible adds 2 to the resistance the monk already has');
  assert.equal(fire(10, [TIEFLING_FIRE_RESISTANCE, DESERT_WIND, DEVILS_PAWN_10]), 17, "the Devil's Pawn adds 5 to it");
});

test('without a resistance already, each feature grants its own amount once', () => {
  assert.equal(fire(10, [DESERT_WIND]), 5, 'Mental Crucible at heroic tier: resist 5 (its own +5 does not open the +2 row)');
  assert.equal(fire(10, [DEVILS_PAWN_10]), 10, "the Devil's Pawn: resist 10 (its own +10 does not open the +5 row)");
  assert.equal(fire(10, [DESERT_WIND, DEVILS_PAWN_10]), 10, "Desert Wind's 5, then the Devil's Pawn's +5");
});

test('Firedancer reads the same pair at each tier', () => {
  assert.equal(fire(5, [FIREDANCER]), 5, 'heroic, no resistance: resist 5');
  assert.equal(fire(15, [FIREDANCER]), 10, 'paragon, no resistance: resist 10');
  assert.equal(fire(5, [TIEFLING_FIRE_RESISTANCE, FIREDANCER]), 12, 'heroic Tiefling: racial 7, increased by 5');
});

test('a gate whose value is a stat name still tests that stat', () => {
  const ctx = createContext(1);
  ctx.stats.set('Some Flag', 1);
  evaluateEntry(entry('X', 'X', [
    { tag: 'statadd', attrs: { name: 'resist:cold', value: '+3', 'non-zero': 'Some Flag' } },
    { tag: 'statadd', attrs: { name: 'resist:acid', value: '+3', zero: 'Some Flag' } },
  ]), ctx);
  assert.equal(ctx.stats.get('resist:cold'), 3);
  assert.equal(ctx.stats.get('resist:acid') ?? 0, 0);
});
