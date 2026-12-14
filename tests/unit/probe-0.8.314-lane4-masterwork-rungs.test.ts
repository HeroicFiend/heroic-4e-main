/**
 * Lane-4 adversarial probe for masterworkRungsAt
 * (packages/shared/src/rules/masterworkArmor.ts) — cross-checked against
 * PROD directly (read-only, https://heroic4e.com/api/entries/ID_FMP_ARMOR_N)
 * on 2026-09-21, one call per row, ID_FMP_ARMOR_1..21. Recorded fields:
 *
 *   id   name                          armorBonus  minEnh  check  speed  category
 *   1    Cloth Armor (Basic Clothing)  (none/0)    -       -      -      Cloth
 *   2    Leather Armor                 2           -       -      -      Leather
 *   3    Hide Armor                    3           -       -1     -      Hide
 *   4    Chainmail                     6           -       -1     -1     Chain
 *   5    Scale Armor                   7           -       -      -1     Scale
 *   6    Plate Armor                   8           -       -2     -1     Plate
 *   10   Feyweave Armor                1           4       -      -      Cloth
 *   11   Starweave Armor               2           6       -      -      Cloth
 *   12   Feyleather Armor              3           4       -      -      Leather
 *   13   Starleather Armor             4           6       -      -      Leather
 *   14   Darkhide Armor                4           4       -1     -      Hide
 *   15   Elderhide Armor               5           6       -1     -      Hide
 *   16   Forgemail                     9           4       -1     -1     Chain
 *   17   Spiritmail                    12          6       -1     -1     Chain
 *   18   Wyrmscale Armor               10          4       -      -1     Scale
 *   19   Elderscale Armor              13          6       -      -1     Scale
 *   20   Warplate Armor                11          4       -2     -1     Plate
 *   21   Godplate Armor                14          6       -2     -1     Plate
 *
 * Every one of these matches the hard-coded MASTERWORK_ARMOR_LADDERS table
 * exactly — no discrepancy found. This probe pins that agreement (so a
 * future data-patch drift would fail here) and pokes at the boundary/edge
 * cases the brief calls out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { masterworkRungsAt, MASTERWORK_ARMOR_LADDERS } from '../../packages/shared/src/rules/masterworkArmor.js';

const PROD: Record<string, Array<{ name: string; minEnh: number; armorBonus: number; check: number; speed: number }>> = {
  cloth: [
    { name: 'Feyweave', minEnh: 4, armorBonus: 1, check: 0, speed: 0 },
    { name: 'Starweave', minEnh: 6, armorBonus: 2, check: 0, speed: 0 },
  ],
  leather: [
    { name: 'Feyleather', minEnh: 4, armorBonus: 3, check: 0, speed: 0 },
    { name: 'Starleather', minEnh: 6, armorBonus: 4, check: 0, speed: 0 },
  ],
  hide: [
    { name: 'Darkhide', minEnh: 4, armorBonus: 4, check: -1, speed: 0 },
    { name: 'Elderhide', minEnh: 6, armorBonus: 5, check: -1, speed: 0 },
  ],
  chain: [
    { name: 'Forgemail', minEnh: 4, armorBonus: 9, check: -1, speed: -1 },
    { name: 'Spiritmail', minEnh: 6, armorBonus: 12, check: -1, speed: -1 },
  ],
  scale: [
    { name: 'Wyrmscale', minEnh: 4, armorBonus: 10, check: 0, speed: -1 },
    { name: 'Elderscale', minEnh: 6, armorBonus: 13, check: 0, speed: -1 },
  ],
  plate: [
    { name: 'Warplate', minEnh: 4, armorBonus: 11, check: -2, speed: -1 },
    { name: 'Godplate', minEnh: 6, armorBonus: 14, check: -2, speed: -1 },
  ],
};

test('every PHB family agrees with prod for both rungs', () => {
  for (const [category, expected] of Object.entries(PROD)) {
    const ladder = MASTERWORK_ARMOR_LADDERS.find(l => l.category === category);
    assert.ok(ladder, `no ladder coded for ${category}`);
    assert.equal(ladder!.rungs.length, expected.length, `${category} rung count`);
    for (let i = 0; i < expected.length; i++) {
      const rung = ladder!.rungs[i];
      const exp = expected[i];
      assert.equal(rung.name, exp.name, `${category} rung ${i} name`);
      assert.equal(rung.minEnhancement, exp.minEnh, `${category} ${exp.name} minEnhancement`);
      assert.equal(rung.armorBonus, exp.armorBonus, `${category} ${exp.name} armorBonus`);
      assert.equal(rung.checkPenalty, exp.check, `${category} ${exp.name} checkPenalty`);
      assert.equal(rung.speedPenalty, exp.speed, `${category} ${exp.name} speedPenalty`);
    }
  }
});

test('at +1..+3 nothing qualifies (the PHB ladder starts at +4, not +3)', () => {
  for (const enh of [1, 2, 3]) {
    for (const category of Object.keys(PROD)) {
      assert.equal(masterworkRungsAt(category, enh).length, 0, `${category} at +${enh}`);
    }
  }
});

test('at +4 exactly the lower rung qualifies; at +5 STILL only the lower rung (no +5 row exists)', () => {
  const at4 = masterworkRungsAt('plate', 4);
  assert.equal(at4.length, 1);
  assert.equal(at4[0].name, 'Warplate');
  const at5 = masterworkRungsAt('plate', 5);
  assert.equal(at5.length, 1, 'a +5 suit sits on the +4 rung — no +5 row in the PHB');
  assert.equal(at5[0].name, 'Warplate');
});

test('at +6 and above, BOTH rungs qualify, best (highest armor bonus) first', () => {
  const at6 = masterworkRungsAt('chain', 6);
  assert.equal(at6.length, 2);
  assert.equal(at6[0].name, 'Spiritmail', 'the +6 rung must sort first (higher armor bonus)');
  assert.equal(at6[1].name, 'Forgemail');
  const at10 = masterworkRungsAt('chain', 10);
  assert.equal(at10.length, 2, 'above +6 both rungs still qualify — there is no +8/+10 row');
});

test('zero, negative, and non-finite enhancement all yield no rungs (never a crash)', () => {
  assert.deepEqual(masterworkRungsAt('plate', 0), []);
  assert.deepEqual(masterworkRungsAt('plate', -1), []);
  assert.deepEqual(masterworkRungsAt('plate', null), []);
  assert.deepEqual(masterworkRungsAt('plate', undefined), []);
  assert.deepEqual(masterworkRungsAt('plate', NaN), []);
});

test('an unknown / homebrew category yields no rungs, not a crash', () => {
  assert.deepEqual(masterworkRungsAt('dragonhide', 6), []);
  assert.deepEqual(masterworkRungsAt('', 6), []);
  assert.deepEqual(masterworkRungsAt(null, 6), []);
});

test('the "Chainmail" printed-Type spelling aliases to the Chain category', () => {
  const viaAlias = masterworkRungsAt('chainmail', 6);
  const viaCanonical = masterworkRungsAt('chain', 6);
  assert.deepEqual(viaAlias.map(r => r.name), viaCanonical.map(r => r.name));
});
