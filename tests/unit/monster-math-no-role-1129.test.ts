/**
 * 0.8.362 (telemetry): a compendium monster printed with "No Role" crashed the Monster Builder's preview.
 * Run: node --import tsx --test tests/unit/monster-math-no-role-1129.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { calculateDefenses, calculateHP, getDefenseTiers } from '../../packages/client/src/engine/monsterMath.ts';

test('a monster with no role gets the middle numbers and never throws', () => {
  const noRole = 'no role' as never;
  assert.deepEqual(getDefenseTiers(noRole), ['secondary', 'secondary', 'secondary']);
  assert.deepEqual(calculateDefenses(1, noRole), { fortitude: 13, reflex: 13, will: 13 });
  assert.ok(Number.isFinite(calculateHP(1, noRole, 'standard' as never, 10)));
  assert.equal(calculateHP(1, noRole, 'minion' as never, 10), 1);
  assert.deepEqual(getDefenseTiers('brute'), ['primary', 'tertiary', 'secondary']);
});
