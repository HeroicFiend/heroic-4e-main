/**
 * 0.8.351 (lane O-REROLL-B): the hit window's words for a partial damage reroll — the option names its dice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rollAnswerWords, rollOptionLabel } from '../../packages/client/src/components/proving/triggerText.ts';

test('a partial damage reroll in words', () => {
  assert.equal(rollAnswerWords({ rerollDamage: 'second', rerollDice: 'one' }), 'Reroll one damage die');
  assert.equal(rollAnswerWords({ rerollDamage: 'higher', rerollDice: 'one' }), 'Reroll one damage die, keep the better');
  assert.equal(rollAnswerWords({ rerollDamage: 'second', rerollDice: 'each' }), 'Reroll the low damage dice');
  assert.equal(rollAnswerWords({ rerollDamage: 'second', rerollDice: 'atMost', rerollAtMost: 2 }), 'Reroll damage dice showing 2 or less');
  assert.equal(rollOptionLabel({ powerId: 'lg', label: 'Luckbender Gloves', actionCost: 'free', answer: { rerollDamage: 'second', rerollDice: 'one' } }), 'Reroll one damage die: Luckbender Gloves');
  // The whole roll keeps its 0.8.348 words.
  assert.equal(rollAnswerWords({ rerollDamage: 'second' }), 'Reroll damage');
  assert.equal(rollAnswerWords({ rerollDamage: 'higher' }), 'Reroll damage, keep the better');
});
