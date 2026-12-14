/**
 * 0.8.353 (lane O-REROLL-D): the failed-check window's banner — whose check, the roll against its DC, what each card does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeTrigger, failedCheckBanner } from '../../packages/client/src/components/proving/triggerText.ts';

test('a failed skill check in words', () => {
  const b = failedCheckBanner({
    options: [{ powerId: 'ps', label: 'Problem Solver', actionCost: 'immediateInterrupt', answer: { reroll: true, add: 2 } }],
    checkRoll: { skill: 'Thievery', natural: 6, total: 14, dc: 20, purpose: 'disarm' },
  }, 'Your');
  assert.equal(b.title, 'Your Thievery check: 6 (total 14) vs DC 20 fails as it stands');
  assert.equal(b.sub, 'For disarm. Reroll +2 with Problem Solver?');
  assert.deepEqual(b.options.map(o => o.label), ['Reroll +2: Problem Solver', 'Let it fail']);
  const ally = failedCheckBanner({ options: [{ powerId: 'a', label: 'A', actionCost: 'free', answer: { reroll: true } }, { powerId: 'b', label: 'B', actionCost: 'none' }], checkRoll: { skill: 'Stealth', natural: 3, total: 9, dc: 15 } }, 'Merry');
  assert.equal(ally.title, "Merry's Stealth check: 3 (total 9) vs DC 15 fails as it stands");
  assert.equal(ally.sub, 'Use one of these?');
  assert.equal(describeTrigger('skillCheckFailed'), 'A skill check failed');
});
