/**
 * Which enchantment kind an item takes — from its slot when it has one, from what it IS when it is carried.
 *
 * 0.8.304 (gg6tjZQYEbSr2qpieWKQ): the inventory's enchant button opened the picker on the
 * item's equipped slot alone, and a carried item has none — so a carried chainmail asked for WEAPON
 * templates and was offered nothing. Rows here are shaped as the builder stores them (the detail service's
 * fields, no category).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enchantTemplateTypeFor } from '../../packages/client/src/composables/equipmentSlot.ts';

test('a slotted item is typed by its slot', () => {
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'armor', name: 'Chainmail', itemSlot: 'Body', armorType: 'Heavy' } as never), 'Armor');
  // 0.8.306 (qKv0ZDy4lywYqCLymIMx): a shield is its own kind. This line said 'Armor' until
  // then, which is why enchanting a shield offered Magic Armor +1 and the rest of the armor templates.
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'shield', name: 'Heavy Shield', armorType: 'Shield' } as never), 'Shield');
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'implement', name: 'Wand', magicItemType: 'Wand' } as never), 'Implement');
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'mainHand', name: 'Longsword', weaponGroup: 'Heavy Blade' } as never), 'Weapon');
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'offHand', name: 'Dagger', weaponGroup: 'Light Blade' } as never), 'Weapon');
});

test('a CARRIED item is typed by what it is', () => {
  // The stored row of a carried mundane armor: no slot, the detail service's fields.
  assert.equal(enchantTemplateTypeFor({ name: 'Chainmail', itemSlot: 'Body', armorType: 'Heavy', armorCategory: 'Chain' } as never), 'Armor');
  assert.equal(enchantTemplateTypeFor({ name: 'Heavy Shield', itemSlot: 'Off-hand', armorType: 'Shield' } as never), 'Shield');
  assert.equal(enchantTemplateTypeFor({ name: 'Longsword', itemSlot: 'One-hand', weaponGroup: 'Heavy Blade', weaponCategory: 'Military Melee' } as never), 'Weapon');
  assert.equal(enchantTemplateTypeFor({ name: 'Accurate staff', category: 'superior-implement', implementGroup: 'Staff' } as never), 'Implement');
  assert.equal(enchantTemplateTypeFor({ name: 'Staff Implement', itemSlot: 'Off-hand' } as never), 'Implement');
});

test('a second implement in the off hand is still an implement; a weapon there is a weapon', () => {
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'offHand', name: 'Accurate orb', category: 'superior-implement' } as never), 'Implement');
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'offHand', name: 'Holy Symbol', itemSlot: 'Off-hand', magicItemType: undefined } as never), 'Implement');
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'offHand', name: 'Quarterstaff', weaponGroup: 'Staff' } as never), 'Weapon');
});
