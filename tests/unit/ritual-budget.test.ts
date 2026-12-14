/**
 * Free-ritual budget parsing — the four real class texts from prod data,
 * verbatim (including the Cleric's en-dash). The hardcoded-two bug shipped
 * because nothing pinned these.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { parseFreeRitualBuckets, remainingFreePicks } from '../../packages/client/src/utils/ritualBudget.js';

const WIZARD = 'As a wizard, you are entitled to three 1st-level rituals to begin your career. At 5th, 11th, 15th, 21st, and 25th level you gain two more free rituals of that level or lower.';
const CLERIC = 'As a cleric you possess a ritual book, and it contains two free 1st–level rituals to begin your career.';
const DRUID = 'As a druid you have been given the Animal Messenger ritual, and you are entitled to an additional free 1st-level ritual to begin your career.';
const ARTIFICER = 'As an artificer you have been given the Brew Potion, Disenchant Magic Item, Enchant Magic Item, and Make Whole rituals.';

test('wizard: three at L1, plus two more per milestone the character has reached', () => {
  assert.deepEqual(parseFreeRitualBuckets(WIZARD, 1), [{ maxLevel: 1, count: 3 }]);
  assert.deepEqual(parseFreeRitualBuckets(WIZARD, 11), [
    { maxLevel: 1, count: 3 }, { maxLevel: 5, count: 2 }, { maxLevel: 11, count: 2 },
  ]);
  assert.equal(parseFreeRitualBuckets(WIZARD, 30).length, 6); // L1 + all five milestones
});

test('cleric: two at L1 (en-dash in "1st–level" must still parse)', () => {
  assert.deepEqual(parseFreeRitualBuckets(CLERIC, 1), [{ maxLevel: 1, count: 2 }]);
});

test('druid: one additional pick ("As a druid" must not count as the number)', () => {
  assert.deepEqual(parseFreeRitualBuckets(DRUID, 1), [{ maxLevel: 1, count: 1 }]);
});

test('artificer: four named grants, zero choice picks', () => {
  assert.deepEqual(parseFreeRitualBuckets(ARTIFICER, 30), []);
});

test('allocation: acquired rituals consume the tightest eligible bucket first', () => {
  const buckets = parseFreeRitualBuckets(WIZARD, 5); // 3×L1 + 2×L5
  // Three L1 rituals fill the L1 bucket; one L4 ritual eats an L5 pick.
  const r = remainingFreePicks(buckets, [1, 1, 1, 4]);
  assert.equal(r.totalLeft, 1);
  assert.equal(r.maxEligibleLevel, 5);
  // An above-cap ritual (bought) consumes nothing.
  const r2 = remainingFreePicks(buckets, [8]);
  assert.equal(r2.totalLeft, 5);
});
