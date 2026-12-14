/**
 * The saved-stamp drift helper (pass69 A8).
 *
 * 289 of 916 community saves carry a `cachedStats` that disagrees with a
 * fresh derivation — speed on 175 of them, almost always −1 and almost always
 * on armour with a printed speed penalty. The engine is right and the stamp is
 * stale; the player was never told which numbers would move.
 *
 * There is no oracle in the corpus for the other drifts, so what is pinned
 * here is the helper's own contract, not a verdict on any character.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeDrift, stampDrift } from '../../packages/client/src/utils/statStaleness.js';

const SAVED = {
  maxHp: 29, surgesPerDay: 10, surgeValue: 7, speed: 6, initiative: 2,
  defenses: { ac: 17, fortitude: 15, reflex: 12, will: 11 },
  abilities: { Str: 18, Con: 14, Dex: 11, Int: 10, Wis: 12, Cha: 8 },
};

test('the largest measured cohort: scale armour costs a point of speed the stamp predates', () => {
  const fresh = { ...SAVED, speed: 5 };
  const drift = stampDrift(SAVED, fresh);
  assert.deepEqual(drift, [{ key: 'speed', label: 'Speed', saved: 6, fresh: 5 }]);
  assert.equal(describeDrift(drift), 'Speed 6 → 5');
});

test('an identical stamp drifts on nothing', () => {
  assert.deepEqual(stampDrift(SAVED, structuredClone(SAVED)), []);
});

test('nested defences and abilities are compared, and reported in reading order', () => {
  const fresh = structuredClone(SAVED);
  fresh.abilities.Str = 20;
  fresh.defenses.will = 12;
  fresh.speed = 5;
  fresh.maxHp = 34;
  assert.equal(
    describeDrift(stampDrift(SAVED, fresh)),
    'Max HP 29 → 34, Speed 6 → 5, Will 11 → 12, Strength 18 → 20',
  );
});

test('a field only one side carries is not a drift — an older stamp is not evidence of change', () => {
  const older = { maxHp: 29, defenses: { ac: 17 } };
  const fresh = { maxHp: 29, surgesPerDay: 9, speed: 5, defenses: { ac: 17, will: 12 } };
  assert.deepEqual(stampDrift(older, fresh), [], 'nothing the old stamp never held is claimed to have moved');
});

test('non-numeric and absent stamps are inert', () => {
  assert.deepEqual(stampDrift(null, SAVED), []);
  assert.deepEqual(stampDrift(SAVED, undefined), []);
  assert.deepEqual(stampDrift({ speed: '6' }, { speed: 5 }), []);
  assert.deepEqual(stampDrift({ speed: Number.NaN }, { speed: 5 }), []);
  assert.equal(describeDrift([]), '');
});

test('list-shaped stamp fields are deliberately out of the compact diff', () => {
  const a = { ...SAVED, trainedSkills: ['Athletics'], resistances: [{ type: 'fire', value: 5 }] };
  const b = { ...SAVED, trainedSkills: ['Athletics', 'Endurance'], resistances: [] };
  assert.deepEqual(stampDrift(a, b), [], 'a diff of lists is neither compact nor actionable on a sheet note');
});
