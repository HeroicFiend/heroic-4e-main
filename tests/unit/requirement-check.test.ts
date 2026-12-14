/**
 * Requirement-vs-loadout checker — conservative by design: 'unmet' only
 * fires on patterns we truly parse; ambiguity stays 'unknown' (neutral
 * render, no false alarms).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRequirement, type LoadoutItem } from '../../packages/client/src/utils/requirementCheck.js';

const longsword: LoadoutItem = { name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed' };
const shortSword: LoadoutItem = { name: 'Short Sword', equippedSlot: 'offHand', weaponGroup: 'Light Blade', handsRequired: 'One-Handed' };
const lightShield: LoadoutItem = { name: 'Light Shield', equippedSlot: 'shield', shieldBonus: 1 };
const greataxe: LoadoutItem = { name: 'Greataxe', equippedSlot: 'mainHand', weaponGroup: 'Axe', handsRequired: 'Two-Handed' };
const longbow: LoadoutItem = { name: 'Longbow', equippedSlot: 'mainHand', weaponGroup: 'Bow', handsRequired: 'Two-Handed' };
const urgrosh: LoadoutItem = { name: 'Urgrosh', equippedSlot: 'mainHand', weaponGroup: 'Axe', handsRequired: 'Two-Handed', isDoubleWeapon: true };

test('the audit case: two melee weapons vs longsword + shield = unmet', () => {
  assert.equal(
    checkRequirement('You must be wielding two melee weapons.', [longsword, lightShield]),
    'unmet');
});

test('two melee weapons met by dual wield and by a double weapon', () => {
  assert.equal(checkRequirement('You must be wielding two melee weapons.', [longsword, shortSword]), 'met');
  assert.equal(checkRequirement('You must be wielding two melee weapons.', [urgrosh]), 'met');
});

test('shield requirements', () => {
  assert.equal(checkRequirement('You must be using a shield.', [longsword, lightShield]), 'met');
  assert.equal(checkRequirement('You must be using a shield.', [greataxe]), 'unmet');
});

test('two-handed weapon requirements', () => {
  assert.equal(checkRequirement('You must be wielding a two-handed weapon.', [greataxe]), 'met');
  assert.equal(checkRequirement('You must be wielding a two-handed weapon.', [longsword, lightShield]), 'unmet');
});

test('ranged weapon requirements', () => {
  assert.equal(checkRequirement('You must be wielding a ranged weapon.', [longbow]), 'met');
  assert.equal(checkRequirement('You must be wielding a ranged weapon.', [longsword]), 'unmet');
});

test('free hand', () => {
  assert.equal(checkRequirement('You must have a free hand.', [longsword]), 'met');
  assert.equal(checkRequirement('You must have a free hand.', [longsword, lightShield]), 'unmet');
  assert.equal(checkRequirement('You must have a free hand.', [greataxe]), 'unmet');
});

test('weapon-group callouts need wield/using context', () => {
  assert.equal(checkRequirement('You must be wielding an axe, hammer, or mace.', [greataxe]), 'met');
  assert.equal(checkRequirement('You must be wielding an axe, hammer, or mace.', [longsword]), 'unmet');
});

test('unparseable requirements stay unknown — never a false alarm', () => {
  assert.equal(checkRequirement('The target must be bloodied.', [longsword]), 'unknown');
  assert.equal(checkRequirement('You must be raging.', [greataxe]), 'unknown');
  assert.equal(checkRequirement('', [longsword]), 'unknown');
  assert.equal(checkRequirement(null, [longsword]), 'unknown');
});
