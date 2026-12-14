/**
 * 0.8.363 (L7QZ06ei — "Warforged Resolve grants HP rather than THP"). The prod card (Eberron Player's Guide,
 * heroic4e.com/api, 2026-12-05) prints: "You gain a number of temporary hit points equal to 3 + one-half your level and
 * can make a saving throw against one effect on you that deals ongoing damage. If you are bloodied, you also regain hit
 * points equal to 3 + one-half your level."
 *
 * At the by-hand table the temporary-hit-point reader did not know "a number of temporary hit points", so no temporary
 * hit points landed; the heal reader swallowed "If you are bloodied," with the subject's lead words, so the heal landed on
 * a hero at full hit points. Read here: the temporary hit points for the user, and a heal that waits on the user being
 * bloodied (VttPage.applyHealRiders skips it while the hero is above half).
 *
 * Run: node --import tsx --test tests/unit/warforged-resolve-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTempHpGrants } from '../../packages/shared/src/rules/tempHpRiders.ts';
import { parseHealGrants } from '../../packages/client/src/utils/healRiders.ts';

const RESOLVE = 'You gain a number of temporary hit points equal to 3 + one-half your level and can make a saving throw against one effect on you that deals ongoing damage. If you are bloodied, you also regain hit points equal to 3 + one-half your level.';

test('the temporary hit points are read: 3 + one-half your level, for the user', () => {
  const g = parseTempHpGrants(RESOLVE, { level: 6 });
  assert.equal(g.length, 1);
  assert.equal(g[0].who, 'self');
  assert.equal(g[0].amount, 6);
  assert.equal(g[0].amountText, '3 + one-half your level');
  // Revitalizing Charge: "You gain a number of temporary hit points equal to your Strength modifier."
  assert.equal(parseTempHpGrants('You gain a number of temporary hit points equal to your Strength modifier.', { level: 1, abilities: { Str: 18 } })[0]?.amount, 4);
});

test('the heal waits on the user being bloodied, and is never a temporary-hit-point clause', () => {
  const g = parseHealGrants(RESOLVE, { level: 6 }, 'Personal', 0);
  assert.equal(g.length, 1);
  assert.equal(g[0].who, 'self');
  assert.equal(g[0].kind, 'fixed');
  assert.equal(g[0].dice, '6');
  assert.equal(g[0].userBloodiedOnly, true);
});

test('a bloodied recipient\'s lead ("If the target is bloodied, …") limits the recipient, not the user', () => {
  const g = parseHealGrants('If the target is bloodied, the target regains 5 hit points.', { level: 1 }, 'One ally', 5);
  assert.equal(g[0]?.bloodiedOnly, true);
  assert.equal(g[0]?.userBloodiedOnly, undefined);
  // A heal with no condition is untouched.
  const plain = parseHealGrants('You regain 5 hit points.', { level: 1 }, 'Personal', 0);
  assert.deepEqual([plain[0]?.bloodiedOnly, plain[0]?.userBloodiedOnly], [undefined, undefined]);
});
