import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePointBuyCost, pointBuyRemaining } from '../../packages/shared/src/rules/abilities.ts';
import { POINT_BUY_BUDGET, PB_COST_LOW, PB_COST_NORMAL } from '../../packages/shared/src/rules/constants.ts';
import type { AbilityScores } from '../../packages/shared/src/rules/types.ts';

// PHB p.17 Method 2: start 8 + five 10s, 22 points. Only the designated
// low ability may sit at 8; raising it 8→10 costs 2. From 10 up, the
// ladder is 1/2/3/5/7/9/12/16 cumulative.

const scores = (over: Partial<AbilityScores>): AbilityScores =>
  ({ Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10, ...over });

test('PHB opening state costs zero: 8 + five 10s', () => {
  assert.equal(calculatePointBuyCost(scores({ Cha: 8 }), 'Cha'), 0);
  assert.equal(pointBuyRemaining(scores({ Cha: 8 }), 'Cha'), 22);
});

test('raising the low 8 to 10 costs exactly 2', () => {
  assert.equal(calculatePointBuyCost(scores({}), 'Cha'), 2);
});

test('PHB normal ladder from 10: 16 costs 9, 18 costs 16', () => {
  assert.equal(calculatePointBuyCost(scores({ Str: 16, Cha: 8 }), 'Cha'), 9);
  assert.equal(calculatePointBuyCost(scores({ Str: 18, Cha: 8 }), 'Cha'), 16);
});

test('classic 16/14/13/10/10/8 spread costs 17', () => {
  // 16→9 + 14→5 + 13→3 + 10,10 free + low 8 free
  const s = scores({ Str: 16, Con: 14, Dex: 13, Cha: 8 });
  assert.equal(calculatePointBuyCost(s, 'Cha'), 17);
  assert.equal(pointBuyRemaining(s, 'Cha'), 5);
});

test('budget constant is the PHB 22', () => {
  assert.equal(POINT_BUY_BUDGET, 22);
});

test('cost tables match the PHB ladders exactly', () => {
  assert.deepEqual(PB_COST_NORMAL, { 10: 0, 11: 1, 12: 2, 13: 3, 14: 5, 15: 7, 16: 9, 17: 12, 18: 16 });
  assert.deepEqual(PB_COST_LOW, { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9, 16: 11, 17: 14, 18: 18 });
});
