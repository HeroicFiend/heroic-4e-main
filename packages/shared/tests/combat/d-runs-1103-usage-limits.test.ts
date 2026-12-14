/**
 * 0.8.348 D-RUNS (report #5, bDHernQwV4S8pTMGjkzF): the hybrid healers' "you can use it only once per
 * encounter" read as one sentence shape (prod text, Nov 3).
 *
 * Run: node --import tsx --test tests/combat/d-runs-1103-usage-limits.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantedPowerLimit } from '../../src/combat/grantedPowerLimits.js';

test('the five hybrid healer features name their power and a once-per-encounter limit', () => {
  const cases: Array<[string, string]> = [
    ['You gain the warlord power inspiring word. The power functions as normal, except that you can use it only once per encounter.', 'inspiring word'],
    ['You gain the cleric power healing word. The power functions as normal, except that you can use it only once per encounter.', 'healing word'],
    ["You gain the druid's healing word power. The power functions as normal except that you can use it only once per encounter.", 'healing word'],
    ['You gain the bard power majestic word. The power functions as normal, except that you can use it only once per encounter.', 'majestic word'],
    ['You gain the ardent power ardent surge. The power functions as normal, except that you can use it only once per encounter.', 'ardent surge'],
    ['You gain the runepriest power rune of mending. The power functions as normal, except that you can use it only once per encounter.', 'rune of mending'],
  ];
  for (const [text, power] of cases) assert.deepEqual(grantedPowerLimit(text), { power, per: 'encounter', uses: 1 }, text);
});

test('other feature sentences are not read as a limit', () => {
  assert.equal(grantedPowerLimit('This class feature functions as the artificer class feature, except that you can create only one healing infusion at the end of each extended rest.'), null);
  assert.equal(grantedPowerLimit('You gain the warlord power inspiring word.'), null);
  assert.equal(grantedPowerLimit('You can use this power twice per encounter, but only once per round.'), null);
  assert.equal(grantedPowerLimit(null), null);
});
