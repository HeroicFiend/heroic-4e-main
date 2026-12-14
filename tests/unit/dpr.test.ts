/**
 * DPR estimate (roadmap D4): the numbers on the card line must be the
 * numbers the model claims — 4e to-hit math against MM3-formula defenses,
 * crit as nat-20 maximization, and a hard refusal to guess on
 * expressions we can't model.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { diceStats, dprEstimate, formatDprLine } from '../../packages/client/src/utils/dpr.js';

test('diceStats: averages, maxima, compound and flat expressions', () => {
  assert.deepEqual(diceStats('1d8+5'), { avg: 9.5, max: 13 });
  assert.deepEqual(diceStats('2d8+1d6+3'), { avg: 15.5, max: 25 });
  assert.deepEqual(diceStats('12'), { avg: 12, max: 12 });
  assert.equal(diceStats('1d8 + your Strength modifier'), null, 'unmodelable → null, never a guess');
  assert.equal(diceStats(''), null);
});

test('dprEstimate: 4e math against MM3 defenses', () => {
  // Level 1, +5 vs AC 15: need 10+ → 55% hit. avg 9.5, max 13.
  const e = dprEstimate({ attackTotal: 5, defense: 'AC', damageExpr: '1d8+5', level: 1 });
  assert.ok(e);
  assert.equal(e!.targetDefense, 15);
  assert.equal(e!.hitPct, 55);
  // 0.55*9.5 + 0.05*(13-9.5) = 5.225 + 0.175 = 5.4
  assert.equal(e!.expected, 5.4);
  // NADs use level+12.
  const n = dprEstimate({ attackTotal: 5, defense: 'Will', damageExpr: '1d8+5', level: 1 });
  assert.equal(n!.targetDefense, 13);
  assert.ok(n!.hitPct > e!.hitPct, 'NAD targeting hits more often');
});

test('dprEstimate: clamps, refusals, formatting', () => {
  const low = dprEstimate({ attackTotal: -10, defense: 'AC', damageExpr: '1d6', level: 30 });
  assert.equal(low!.hitPct, 5, 'nat-20 floor');
  const high = dprEstimate({ attackTotal: 90, defense: 'AC', damageExpr: '1d6', level: 1 });
  assert.equal(high!.hitPct, 95, 'nat-1 ceiling');
  assert.equal(dprEstimate({ attackTotal: 5, defense: 'a fake defense', damageExpr: '1d6', level: 1 }), null);
  assert.equal(dprEstimate({ attackTotal: 5, defense: 'AC', damageExpr: 'weird', level: 1 }), null);
  const line = formatDprLine(dprEstimate({ attackTotal: 5, defense: 'AC', damageExpr: '1d8+5', level: 1 })!);
  assert.match(line, /vs level-1 foe: 55% hit · ~5\.4 expected damage/);
});
