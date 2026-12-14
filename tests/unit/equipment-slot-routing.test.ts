/**
 * Slot-routing matrix — inferEquipmentSlot against real item shapes.
 *
 * Every row is a shape observed in prod data or in stored build rows
 * (which carry FEWER fields than picker items — that asymmetry caused
 * real bugs: the Mindwarp staff routed to main hand off its weaponGroup
 * hint, and "Arms Slot Item" didn't match the bare "arms" check).
 * When a new routing bug is found, add its shape here.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { inferEquipmentSlot, type SlotInferInput } from '../../packages/client/src/composables/equipmentSlot.js';

const CASES: Array<{ name: string; item: SlotInferInput; expect: string | undefined }> = [
  // ── Superior implements (a user's Mindwarp staff, v0.6.135) ──
  { name: 'Mindwarp staff (picker shape)', item: { category: 'superior-implement', itemSlot: 'Off-hand', magicItemType: null, weaponGroup: 'Staff' }, expect: 'implement' },
  { name: 'Mindwarp staff (stored-row shape: weaponGroup only + category)', item: { category: 'superior-implement', weaponGroup: 'Staff' }, expect: 'implement' },
  { name: 'Accurate dagger (superior implement)', item: { category: 'superior-implement', itemSlot: 'Off-hand' }, expect: 'implement' },
  { name: 'mundane implement category', item: { category: 'implement' }, expect: 'implement' },

  // ── Magic implements by type ──
  { name: 'Staff of Ruin (magicItemType Staff)', item: { magicItemType: 'Staff', category: 'item' }, expect: 'implement' },
  { name: 'magic orb', item: { magicItemType: 'Orb', category: 'item' }, expect: 'implement' },

  // ── Weapons ──
  { name: 'Rapier (picker shape)', item: { category: 'weapon', itemSlot: 'One-hand' }, expect: 'mainHand' },
  { name: 'magic weapon (magicItemType Weapon)', item: { magicItemType: 'Weapon', category: 'item' }, expect: 'mainHand' },
  { name: 'stored mundane weapon row (weaponGroup only)', item: { weaponGroup: 'Heavy Blade' }, expect: 'mainHand' },

  // ── Armor and shields ──
  { name: 'Warplate (picker shape)', item: { category: 'armor' }, expect: 'armor' },
  { name: 'stored armor row (armorType only)', item: { armorType: 'Plate' }, expect: 'armor' },
  { name: 'heavy shield (armorType Shield beats category armor)', item: { category: 'armor', armorType: 'Shield' }, expect: 'shield' },
  { name: 'magic shield (magicItemType Armor + armorType Shield)', item: { magicItemType: 'Armor', armorType: 'Shield', category: 'item' }, expect: 'shield' },

  // ── Slot items: bare and long-form magicItemType ──
  { name: 'Iron Armbands (Arms Slot Item + itemSlot)', item: { magicItemType: 'Arms Slot Item', itemSlot: 'Arms', category: 'item' }, expect: 'arms' },
  { name: 'stored arms row (long magicItemType only)', item: { magicItemType: 'Arms Slot Item' }, expect: 'arms' },
  { name: 'Helm of Heroes (Head Slot Item only)', item: { magicItemType: 'Head Slot Item' }, expect: 'head' },
  { name: 'neck item', item: { magicItemType: 'Neck Slot Item' }, expect: 'neck' },
  { name: 'feet item (bare type)', item: { magicItemType: 'Feet' }, expect: 'feet' },
  { name: 'ring', item: { magicItemType: 'Ring', category: 'item' }, expect: 'ring' },

  // ── Ammo ──
  { name: 'magic ammunition', item: { magicItemType: 'Ammunition', category: 'item' }, expect: 'ammo' },

  // ── Things that must NOT claim a slot ──
  { name: 'potion (consumable)', item: { magicItemType: 'Potion', category: 'item' }, expect: undefined },
  { name: 'mundane gear', item: { category: 'gear' }, expect: undefined },
  { name: 'wondrous item without slot', item: { magicItemType: 'Wondrous', category: 'item' }, expect: undefined },
  { name: 'empty shape', item: {}, expect: undefined },
];

test('slot-routing matrix: every known item shape routes to its slot', () => {
  for (const c of CASES) {
    assert.equal(
      inferEquipmentSlot(c.item), c.expect,
      `${c.name}: expected ${c.expect ?? 'undefined'}, got ${inferEquipmentSlot(c.item) ?? 'undefined'}`,
    );
  }
});
