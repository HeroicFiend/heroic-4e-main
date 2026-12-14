/**
 * Shield enchantments (tracker qKv0ZDy4lywYqCLymIMx, app 0.8.305).
 *
 * "Enchant Light Shield" listed Magic Armor +1, Armor of Escape +1, Hero's Armor +1 — the armor
 * templates, none of which a shield can take. 0.8.304's enchantTemplateTypeFor folded shields in with
 * armor because both sit under `category: 'armor'` in the data.
 *
 * The row shapes below are the ones prod actually returns today (checked 2026-09-18 against
 * /api/builder/equipment and /api/builder/entry-details):
 *   - mundane shields: category 'armor', Armor Type "Shield", Armor Category "Light Shields"/"Heavy Shields"
 *   - magic shields:   magicItemType "Arms Slot Item", itemSlot "Arms" — the same pile as bracers
 *   - only 17 of the 270 arms rows carry an `Armor` field at all ("Any shield", "Light shield",
 *     "Heavy shield"); the other 253 say nothing about the base.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enchantTemplateTypeFor } from '../../packages/client/src/composables/equipmentSlot.js';
import {
  enchantmentCompatibility, isShieldEnchantmentRow, baseFromSource, restrictionFromSource,
} from '../../packages/client/src/utils/enchantmentCompatibility.js';

// ── Real prod rows ──────────────────────────────────────────────────────────

/** ID_FMP_ARMOR_7 */
const LIGHT_SHIELD_FIELDS = {
  Gold: '5', Check: '-', Speed: '-', Weight: '6',
  'Item Slot': 'Off-hand', 'Armor Type': 'Shield', 'Shield Bonus': '1', 'Armor Category': 'Light Shields',
};
/** ID_FMP_ARMOR_8 */
const HEAVY_SHIELD_FIELDS = {
  Gold: '10', Check: '-2', Speed: '-', Weight: '15',
  'Item Slot': 'Off-hand', 'Armor Type': 'Shield', 'Shield Bonus': '2', 'Armor Category': 'Heavy Shields',
};
/** ID_MMA_ARMOR_000007 — a heavy shield whose Armor Category names neither weight. */
const BARBED_SHIELD_FIELDS = {
  Gold: '20', Check: '-3', 'Item Slot': 'Off-hand', 'Armor Type': 'Shield',
  'Shield Bonus': '2', 'Armor Category': 'Barbed Shields',
};
/** ID_FMP_ARMOR_2 (plate) */
const PLATE_FIELDS = {
  Gold: '50', 'Item Slot': 'Body', 'Armor Type': 'Plate', 'Armor Bonus': '8', 'Armor Category': 'Heavy',
};

const lightShield = baseFromSource(LIGHT_SHIELD_FIELDS, 'Light Shield', 'ID_FMP_ARMOR_7');
const heavyShield = baseFromSource(HEAVY_SHIELD_FIELDS, 'Heavy Shield', 'ID_FMP_ARMOR_8');
const barbedShield = baseFromSource(BARBED_SHIELD_FIELDS, 'Barbed Shield', 'ID_MMA_ARMOR_000007');
const plate = baseFromSource(PLATE_FIELDS, 'Plate Armor', 'ID_FMP_ARMOR_2');

/** ID_FMP_MAGIC_ITEM_958 — no Armor field at all, like 253 of the 270 arms rows. */
const BASHING_SHIELD = { Gold: '1000', Level: '5', 'Item Slot': 'Arms', 'Magic Item Type': 'Arms Slot Item' };
/** ID_FMP_MAGIC_ITEM_3218 — migration 073 gave it one. */
const DIREBEAST_SHIELD = { ...BASHING_SHIELD, Armor: 'Any shield' };
const TUSK_SHIELD = { ...BASHING_SHIELD, Armor: 'Light shield' };
const SHIELD_OF_THE_DOOMED = { ...BASHING_SHIELD, Armor: 'Heavy shield' };
const ARROW_ATTRACTION = { ...BASHING_SHIELD, Armor: 'Light Shields, Heavy Shields' };
/** ID_FMP_MAGIC_ITEM_964 — bracers share the arms slot with every magic shield. */
const BRACERS_OF_MIGHTY_STRIKING = { Gold: '520', Level: '2', 'Item Slot': 'Arms', 'Magic Item Type': 'Arms Slot Item' };
/** An armor template, for contrast. */
const MAGIC_ARMOR = { Gold: '360', Level: '1', Armor: 'Any', 'Magic Item Type': 'Armor', Enhancement: '+1' };

// ── The classifier ──────────────────────────────────────────────────────────

test('a shield asks for shield enchantments, armor for armor', () => {
  // The reported case: a heavy shield equipped in the shield slot.
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'shield', name: 'Heavy Shield' }), 'Shield');
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'armor', name: 'Scale Armor' }), 'Armor');

  // Carried (no equippedSlot): the shield's own fields have to say so. Shields are filed as
  // category 'armor', so armorType is the only discriminator — the same reading inferEquipmentSlot uses.
  assert.equal(enchantTemplateTypeFor({ category: 'armor', armorType: 'Shield', name: 'Light Shield' }), 'Shield');
  assert.equal(enchantTemplateTypeFor({ category: 'armor', armorType: 'Plate', name: 'Plate Armor' }), 'Armor');

  // Untouched by the change.
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }), 'Weapon');
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'implement' }), 'Implement');
  assert.equal(enchantTemplateTypeFor({ category: 'superior-implement', name: 'Accurate Wand' }), 'Implement');

  // A spiked shield held as a weapon is enchanted as a weapon (PH p.220: "as a magic shield OR a magic
  // weapon, but not both") — the hand it is in decides.
  assert.equal(enchantTemplateTypeFor({ equippedSlot: 'mainHand', armorType: 'Shield', weaponGroup: 'Light Blade' }), 'Weapon');
});

// ── The list filter ─────────────────────────────────────────────────────────

test('the shield list takes arms-slot shields and leaves the bracers', () => {
  const row = (name: string, extra: Record<string, unknown> = {}) =>
    ({ name, magicItemType: 'Arms Slot Item', itemSlot: 'Arms', ...extra });

  assert.equal(isShieldEnchantmentRow(row('Bashing Shield (heroic tier)')), true);
  assert.equal(isShieldEnchantmentRow(row('Shield of Deflection (heroic tier)')), true);
  assert.equal(isShieldEnchantmentRow(row("Tiamat's Bloody Bulwark (paragon tier)")), true);
  assert.equal(isShieldEnchantmentRow(row('Spellshield (paragon tier)')), true);

  assert.equal(isShieldEnchantmentRow(row('Bracers of Mighty Striking (heroic tier)')), false);
  assert.equal(isShieldEnchantmentRow(row('Feyleaf Vambraces (heroic tier)')), false);
  assert.equal(isShieldEnchantmentRow(row('Heart-Touch Bracelets (heroic tier)')), false);
  assert.equal(isShieldEnchantmentRow(row('Iron Armbands of Power (heroic tier)')), false);

  // A row that names a shield in its Armor field is one whatever it is called.
  assert.equal(isShieldEnchantmentRow(row('Crest of Vigilance Eternal', { armorField: 'Any shield' })), true);

  // Nothing outside the arms slot: an armor template is never a shield enchantment.
  assert.equal(isShieldEnchantmentRow({ name: 'Magic Armor +1', magicItemType: 'Armor' }), false);
  assert.equal(isShieldEnchantmentRow({ name: 'Shield of Faith', magicItemType: 'Neck Slot Item', itemSlot: 'Neck' }), false);
  assert.equal(isShieldEnchantmentRow(null), false);
});

// ── Compatibility ───────────────────────────────────────────────────────────

test('a shield takes an arms-slot shield item; the printed weight is respected', () => {
  const check = (fields: Record<string, string>, base: ReturnType<typeof baseFromSource>) =>
    enchantmentCompatibility(base, restrictionFromSource(fields));

  // Silence in the data is permission: 253 of 270 arms rows name no base at all.
  assert.equal(check(BASHING_SHIELD, lightShield).status, 'compatible');
  assert.equal(check(BASHING_SHIELD, heavyShield).status, 'compatible');
  assert.equal(check(DIREBEAST_SHIELD, lightShield).status, 'compatible');
  assert.equal(check(DIREBEAST_SHIELD, heavyShield).status, 'compatible');

  // A printed weight decides.
  assert.equal(check(TUSK_SHIELD, lightShield).status, 'compatible');
  assert.equal(check(TUSK_SHIELD, heavyShield).status, 'incompatible');
  assert.equal(check(SHIELD_OF_THE_DOOMED, heavyShield).status, 'compatible');
  assert.equal(check(SHIELD_OF_THE_DOOMED, lightShield).status, 'incompatible');
  // "Light Shields, Heavy Shields" is a list, not a weight.
  assert.equal(check(ARROW_ATTRACTION, lightShield).status, 'compatible');
  assert.equal(check(ARROW_ATTRACTION, heavyShield).status, 'compatible');

  // A base whose category names neither weight is unresolved, never a guess.
  assert.equal(check(SHIELD_OF_THE_DOOMED, barbedShield).status, 'unresolved');
  assert.equal(check(BASHING_SHIELD, barbedShield).status, 'compatible');

  // An arms-slot item never lands on armor, and an armor template never on a shield.
  assert.equal(check(BASHING_SHIELD, plate).status, 'incompatible');
  assert.equal(check(BRACERS_OF_MIGHTY_STRIKING, plate).status, 'incompatible');
  assert.equal(check(MAGIC_ARMOR, plate).status, 'compatible');
});

test('the reported build: a light shield is no longer offered armor', () => {
  // Drake, level 1 Dragonborn Fighter — scale armor worn, light shield in the shield slot.
  const target = { equippedSlot: 'shield', name: 'Light Shield', category: 'armor', armorType: 'Shield' };
  assert.equal(enchantTemplateTypeFor(target), 'Shield');

  // The rows the old 'Armor' list opened with, checked against the shield the report names.
  for (const name of ['Magic Armor +1', 'Armor of Escape +1', "Hero's Armor +1"]) {
    assert.equal(isShieldEnchantmentRow({ name, magicItemType: 'Armor' }), false);
  }
  assert.equal(enchantmentCompatibility(lightShield, restrictionFromSource(MAGIC_ARMOR)).status, 'incompatible');
});
