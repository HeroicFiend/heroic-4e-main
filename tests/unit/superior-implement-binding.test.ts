/**
 * 0.8.290 (tracker NNIxfsJAhYQLJFu0l0bo): a superior implement is named "<property> <implement>"
 * ("Accurate dagger") and its saved row carries the base's WEAPON group ("Light Blade") with no implement group,
 * so a sorcerer proficient with daggers held one that nothing bound — every implement card rolled without its
 * +3 and its Accurate +1. The implement WORD inside the name binds it; a Weapon Proficiency never enters the
 * proficiency set, so a fighter's dagger stays a weapon.
 *
 * Run: node --import tsx --test tests/unit/superior-implement-binding.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectHeldImplement } from '../../packages/client/src/composables/usePowerUsage.js';

const accurateDagger = {
  id: 'b9e65844-ce2f-48ba-9554-3202c5b61506', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_123', name: 'Accurate dagger',
  equippedSlot: 'offHand', weaponGroup: 'Light Blade', weaponProperties: 'Light Thrown, Off-hand, Accurate', implementGroup: null,
  enchantment: { id: '27930dd5-80fc-4456-97aa-9169883f9c70', name: 'Magic Weapon +3', enhancement: 3, rawRules: [] },
  rawRules: [{ tag: 'statadd', attrs: { name: 'implement:attack', value: '+1' } }],
};
const clothArmor = { id: 'armor-1', internalId: 'ID_FMP_ARMOR_1', name: 'Cloth Armor (Basic Clothing)', equippedSlot: 'armor', armorBonus: 0 };

test('a sorcerer proficient with daggers binds the Accurate dagger in the off hand as the implement', () => {
  const build = { version: 3, selectedEquipment: [clothArmor, accurateDagger] };
  const held = selectHeldImplement(build, ['Weapon Proficiency (Dagger)', 'Implement Proficiency (Dagger)', 'Implement Proficiency (Staff)'], null);
  assert.equal(held?.name, 'Accurate dagger');
});

test('a fighter proficient only as a weapon does not bind it', () => {
  const build = { version: 3, selectedEquipment: [clothArmor, accurateDagger] };
  const held = selectHeldImplement(build, ['Weapon Proficiency (Dagger)', 'Weapon Proficiency (Longsword)'], null);
  assert.equal(held, null);
});

test('the word must stand alone: "Rod" proficiency does not bind a "Prodigious blade"', () => {
  const blade = { ...accurateDagger, id: 'x', internalId: 'ID_X', name: 'Prodigious blade', weaponGroup: 'Heavy Blade' };
  const held = selectHeldImplement({ version: 3, selectedEquipment: [blade] }, ['Implement Proficiency (Rod)'], null);
  assert.equal(held, null);
});
