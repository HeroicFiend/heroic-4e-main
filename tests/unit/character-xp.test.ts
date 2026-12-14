/**
 * Character XP table + award math (roadmap A1). The table IS the rules
 * contract — a typo'd threshold silently levels a whole campaign wrong,
 * so the known PHB anchor points are pinned individually.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  XP_FOR_LEVEL, levelForXp, xpForLevel, xpToNextLevel, splitXpEvenly,
} from '../../packages/shared/src/rules/characterXp.js';

test('XP table: PHB anchor points', () => {
  assert.equal(xpForLevel(1), 0);
  assert.equal(xpForLevel(2), 1000);
  assert.equal(xpForLevel(5), 5500);
  assert.equal(xpForLevel(11), 26000, 'paragon gate');
  assert.equal(xpForLevel(21), 175000, 'epic gate');
  assert.equal(xpForLevel(30), 1000000);
  // Strictly increasing — a transposed row would break advancement quietly.
  for (let l = 2; l <= 30; l++) {
    assert.ok(XP_FOR_LEVEL[l] > XP_FOR_LEVEL[l - 1], `level ${l} threshold increases`);
  }
});

test('levelForXp: boundaries land ON the level, not one short', () => {
  assert.equal(levelForXp(0), 1);
  assert.equal(levelForXp(999), 1);
  assert.equal(levelForXp(1000), 2);
  assert.equal(levelForXp(5499), 4);
  assert.equal(levelForXp(5500), 5);
  assert.equal(levelForXp(1_000_000), 30);
  assert.equal(levelForXp(9_999_999), 30, 'clamps at 30');
  assert.equal(levelForXp(-50), 1);
  assert.equal(levelForXp(NaN), 1);
});

test('xpToNextLevel: needed amounts and the level-30 ceiling', () => {
  assert.deepEqual(xpToNextLevel(0), { nextLevel: 2, needed: 1000 });
  assert.deepEqual(xpToNextLevel(5400), { nextLevel: 5, needed: 100 });
  assert.equal(xpToNextLevel(1_000_000), null, 'no next level at 30');
});

test('splitXpEvenly: deterministic remainder, no lost points', () => {
  const ids = ['a', 'b', 'c'];
  const split = splitXpEvenly(1000, ids);
  assert.equal(split.a + split.b + split.c, 1000, 'total conserved');
  assert.deepEqual(split, { a: 334, b: 333, c: 333 }, 'remainder to the front, in order');
  assert.deepEqual(splitXpEvenly(500, ['x']), { x: 500 });
  assert.deepEqual(splitXpEvenly(0, ids), { a: 0, b: 0, c: 0 });
  assert.deepEqual(splitXpEvenly(100, []), {}, 'empty party is a no-op, not a crash');
  const again = splitXpEvenly(1000, ids);
  assert.deepEqual(again, split, 'same inputs, same split');
});
