import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conditionMathFor, effectiveSpeed } from '../../packages/client/src/data/conditions.ts';

/**
 * Conditions tier 3 (tracker 4y8nrIWo1ex269jaQPbV): the session sheet applies
 * the condition numbers. RC rules: slowed → speed becomes 2 unless lower;
 * immobilized/restrained/grabbed → can't move; blinded −5 / prone −2 /
 * restrained −2 to attacks (untyped penalties stack); weakened → half damage.
 */

test('slowed caps speed at 2 but never raises it', () => {
  const m = conditionMathFor(['slowed']);
  assert.equal(effectiveSpeed(6, m), 2);
  assert.equal(effectiveSpeed(2, m), 2);
  assert.equal(effectiveSpeed(1, m), 1); // already lower — stays
});

test('immobilized/restrained/grabbed zero out speed, and win over slowed', () => {
  assert.equal(effectiveSpeed(6, conditionMathFor(['immobilized'])), 0);
  assert.equal(effectiveSpeed(6, conditionMathFor(['grabbed'])), 0);
  assert.equal(effectiveSpeed(6, conditionMathFor(['slowed', 'restrained'])), 0);
});

test('no movement conditions → speed untouched', () => {
  const m = conditionMathFor(['weakened', 'blinded']);
  assert.equal(m.speedCap, null);
  assert.equal(effectiveSpeed(7, m), 7);
});

test('attack penalties stack (untyped): blinded + prone + restrained = −9', () => {
  assert.equal(conditionMathFor(['blinded']).attackPenalty, -5);
  assert.equal(conditionMathFor(['prone']).attackPenalty, -2);
  const all = conditionMathFor(['blinded', 'prone', 'restrained']);
  assert.equal(all.attackPenalty, -9);
  assert.equal(all.attackPenaltySources.length, 3);
});

test('weakened flags half damage; unrelated conditions do not', () => {
  assert.equal(conditionMathFor(['weakened']).halveDamage, true);
  assert.equal(conditionMathFor(['slowed', 'prone']).halveDamage, false);
});

test('no conditions → neutral math', () => {
  const m = conditionMathFor([]);
  assert.deepEqual(m, {
    speedCap: null, attackPenalty: 0, attackPenaltySources: [], halveDamage: false,
    defenseBonus: 0, defenseBonusSources: [],
  });
});

test('defense adjustments: second wind +2, unconscious −5, both stack', () => {
  assert.equal(conditionMathFor(['second-wind-defense']).defenseBonus, 2);
  assert.equal(conditionMathFor(['unconscious']).defenseBonus, -5);
  const both = conditionMathFor(['second-wind-defense', 'unconscious']);
  assert.equal(both.defenseBonus, -3);
  assert.equal(both.defenseBonusSources.length, 2);
  // Attack-side math is unaffected by defense adjustments
  assert.equal(conditionMathFor(['second-wind-defense']).attackPenalty, 0);
});
