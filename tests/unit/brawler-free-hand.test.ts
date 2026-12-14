/**
 * Update 1 S11 (E3, ticket UL3DU2VJ — the maintainer's decision 3: match the official
 * Character Builder). Brawler Style and Brawler Guard read
 * `wearing="weapon:" not-wearing="SLOT:off hand"`. A spiked gauntlet is an
 * Unarmed-group weapon that occupies the hands slot, so wearing one in the
 * off hand leaves the hand free; a dagger or a shield does not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, getStackedStat } from '../../packages/shared/src/interpreter/context.ts';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import { checkNotWearing, leavesHandFree } from '../../packages/shared/src/interpreter/requires-checker.ts';
import type { EquippedItem, EntryWithRules } from '../../packages/shared/src/interpreter/types.ts';

// The feature's own rule nodes, as the compendium bundle carries them
// (ID_FMP_CLASS_FEATURE_2182 Brawler Style; ID_FMP_FEAT_2399 Brawler Guard).
const BRAWLER_STYLE: EntryWithRules = {
  internalId: 'ID_FMP_CLASS_FEATURE_2182', name: 'Brawler Style', elementType: 'Class Feature',
  rules: [
    { tag: 'statadd', attrs: { name: 'AC', value: '+1', wearing: 'weapon:', 'not-wearing': 'SLOT:off hand' } },
    { tag: 'statadd', attrs: { name: 'Fortitude Defense', value: '+2', wearing: 'weapon:', 'not-wearing': 'SLOT:off hand' } },
  ],
};
const BRAWLER_GUARD: EntryWithRules = {
  internalId: 'ID_FMP_FEAT_2399', name: 'Brawler Guard', elementType: 'Feat',
  rules: [
    { tag: 'statadd', attrs: { name: 'AC', type: 'Shield', value: '+1', wearing: 'weapon:', 'not-wearing': 'SLOT:off hand' } },
    { tag: 'statadd', attrs: { name: 'Reflex Defense', type: 'Shield', value: '+1', wearing: 'weapon:', 'not-wearing': 'SLOT:off hand' } },
  ],
};

const longsword: EquippedItem = { internalId: 'ID_FMP_WEAPON_14', name: 'Longsword', itemSlot: 'Weapon', weaponGroups: ['heavy blade'] };
const spikedGauntlet: EquippedItem = { internalId: 'ID_FMP_WEAPON_48', name: 'Spiked gauntlet', itemSlot: 'Off-hand', weaponGroups: ['unarmed'], weaponProperties: ['off-hand'] };
const dagger: EquippedItem = { internalId: 'ID_FMP_WEAPON_5', name: 'Dagger', itemSlot: 'Off-hand', weaponGroups: ['light blade'], weaponProperties: ['off-hand'] };
const lightShield: EquippedItem = { internalId: 'ID_FMP_ARMOR_7', name: 'Light Shield', itemSlot: 'Shield', shieldBonus: 1 };

function brawler(offHand?: EquippedItem, shield?: EquippedItem) {
  const ctx = createContext(5);
  ctx.equipment.mainHand = longsword;
  if (offHand) ctx.equipment.offHand = offHand;
  if (shield) ctx.equipment.shield = shield;
  evaluateEntry(BRAWLER_STYLE, ctx);
  evaluateEntry(BRAWLER_GUARD, ctx);
  return ctx;
}

test('leavesHandFree reads the Unarmed group, never the name', () => {
  assert.equal(leavesHandFree(spikedGauntlet), true);
  assert.equal(leavesHandFree(dagger), false);
  assert.equal(leavesHandFree({ ...spikedGauntlet, name: 'Anything at all' }), true);
  assert.equal(leavesHandFree(undefined), true);
});

test('an empty off hand: Brawler Style +1 AC / +2 Fort and Brawler Guard +1 shield AC / +1 Ref apply', () => {
  const ctx = brawler();
  assert.equal(getStackedStat(ctx, 'AC'), 2);
  assert.equal(getStackedStat(ctx, 'Fortitude Defense'), 2);
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 1);
});

test('a spiked gauntlet in the off hand leaves it free — the same bonuses apply (UL3DU2VJ)', () => {
  const ctx = brawler(spikedGauntlet);
  assert.equal(checkNotWearing('SLOT:off hand', ctx), true);
  assert.equal(getStackedStat(ctx, 'AC'), 2);
  assert.equal(getStackedStat(ctx, 'Fortitude Defense'), 2);
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 1);
});

test('a dagger in the off hand fills it; so does a shield — the bonuses drop', () => {
  const withDagger = brawler(dagger);
  assert.equal(checkNotWearing('SLOT:off hand', withDagger), false);
  assert.equal(getStackedStat(withDagger, 'AC'), 0);
  assert.equal(getStackedStat(withDagger, 'Fortitude Defense'), 0);
  const withShield = brawler(undefined, lightShield);
  assert.equal(checkNotWearing('SLOT:off hand', withShield), false);
  assert.equal(getStackedStat(withShield, 'AC'), 0);
});
