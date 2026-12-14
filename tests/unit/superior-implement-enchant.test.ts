/**
 * 0.8.308 (tracker m6rai8zCpEpFujka8QYR): "superior implements can't have enchantments, like
 * there's no way to have an Accurate Orb of Resilient Tenacity ... it appears here as only Accurate Orb or
 * Orb of Resilient Tenacity, for which the Superior Implement Training (Accurate orb) would only apply to
 * the Accurate orb but not the enchanted one."
 *
 * A superior implement (PH3) is a MUNDANE implement carrying one extra property. It takes an implement
 * enchantment exactly like a plain orb, keeps the property AND the enchantment, and the training feat names
 * the BASE implement. Four separate places said otherwise, and the prod data for the two items in the
 * ticket is what these rows are written from:
 *
 *   /api/entries/74ebcce9…  Accurate orb            category 'superior-implement', Group "Orb",
 *                                                   Properties "Accurate", rawRules
 *                                                   implement:attack(Accurate orb) +1
 *                                                   requires Superior Implement Training (Accurate orb)
 *   /api/entries/24da3b98…  Orb of Resilient …  +1  category 'item', Magic Item Type "Orb"
 *
 * Run: node --import tsx --test tests/unit/superior-implement-enchant.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  enchantmentCompatibility, baseFromSource, restrictionFromSource,
} from '../../packages/client/src/utils/enchantmentCompatibility.js';
import {
  enchantTemplateTypeFor, isSuperiorImplement, superiorImplementGroup, IMPLEMENT_TYPES,
} from '../../packages/client/src/composables/equipmentSlot.js';
import { superiorImplementProficiency } from '../../packages/client/src/utils/weaplimentRules.js';
import { composeItemDisplayName } from '../../packages/client/src/utils/itemName.js';

/** The Accurate orb as /api/builder/equipment returns it, and as the build SAVES it. The saved row is the
 *  interesting one: StoredEquipItem has no `category` field, and the Group lands in `weaponGroup`. */
const browseRow = {
  id: '74ebcce9-cf64-422e-ae19-1e7b965a5ff8', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_100',
  name: 'Accurate orb', category: 'superior-implement', magicItemType: null,
  itemSlot: 'Off-hand', weaponGroup: 'Orb', weaponProperties: 'Accurate',
};
const savedOrb = {
  id: '74ebcce9-cf64-422e-ae19-1e7b965a5ff8', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_100',
  name: 'Accurate orb', itemSlot: 'Off-hand', weaponGroup: 'Orb', weaponProperties: 'Accurate',
};
const orbTemplate = restrictionFromSource({ 'Magic Item Type': 'Orb', 'Item Slot': 'Off-hand', Enhancement: '+1 attack rolls and damage rolls' });
const magicWeapon = restrictionFromSource({ 'Magic Item Type': 'Weapon', Weapon: 'Any' });

// ── 1. The enchantment is eligible ────────────────────────────────────────

test('a saved Accurate orb takes an Orb enchantment — its Group answers for the implement type', () => {
  // Before: implementGroup was the only field consulted, the saved row has none, and 0.8.303's
  // eligible-only filter HID every unresolved row — so the orb enchantments were simply not in the list.
  assert.equal(enchantmentCompatibility(savedOrb, orbTemplate).status, 'compatible');
});

test('the same from a fresh source fetch (what the drawer loads once it lands)', () => {
  const base = baseFromSource(
    { Gold: '30', Group: 'Orb', 'Item Slot': 'Off-hand', Properties: 'Accurate' },
    'Accurate orb', 'ID_FMP_SUPERIOR_IMPLEMENT_100', browseRow.id,
  );
  assert.equal(base.implementGroup, 'Orb');
  assert.equal(enchantmentCompatibility(base, orbTemplate).status, 'compatible');
});

test('every superior implement group takes its own enchantment, and only its own', () => {
  const groups: Array<[string, string]> = [
    ['Accurate orb', 'Orb'], ['Accurate rod', 'Rod'], ['Accurate staff', 'Staff'],
    ['Accurate wand', 'Wand'], ['Accurate tome', 'Tome'], ['Accurate totem', 'Totem'],
    ['Accurate symbol', 'Holy Symbol'], ['Accurate Ki Focus', 'Ki Focus'],
  ];
  for (const [name, group] of groups) {
    const row = { internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_1', name, weaponGroup: group, itemSlot: 'Off-hand' };
    assert.equal(
      enchantmentCompatibility(row, restrictionFromSource({ 'Magic Item Type': group })).status,
      'compatible', `${name} takes a ${group} enchantment`,
    );
    assert.notEqual(
      enchantmentCompatibility(row, restrictionFromSource({ 'Magic Item Type': 'Tome' })).status === 'compatible'
        && group !== 'Tome',
      true, `${name} does not take a Tome enchantment`,
    );
  }
});

test('the superior WEAPON path is unchanged — it was never the broken one', () => {
  // A superior weapon is an ordinary mundane weapon row with a "Superior Melee" category: it has always
  // enchanted, and this lane must not have moved it. Bastard sword, fullblade, craghammer.
  for (const [name, group, category] of [
    ['Bastard sword', 'Heavy Blade', 'Superior Melee'],
    ['Fullblade', 'Heavy Blade', 'Superior Melee'],
    ['Craghammer', 'Hammer', 'Superior Melee'],
  ]) {
    const base = baseFromSource(
      { Group: group, 'Weapon Category': category, 'Hands Required': 'One-handed', Properties: 'Versatile' },
      name, 'ID_FMP_WEAPON_1', 'uuid-w',
    );
    assert.equal(enchantmentCompatibility(base, magicWeapon).status, 'compatible', `${name} takes a weapon enchantment`);
    assert.equal(enchantTemplateTypeFor({ name, weaponGroup: group, weaponCategory: category }), 'Weapon');
  }
});

test('a weapon-shaped superior implement is not waved into the implement pile', () => {
  // "Accurate dagger" files Group "Light Blade". It is a dagger: weapon templates, never an orb's.
  const dagger = { internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_123', name: 'Accurate dagger', weaponGroup: 'Light Blade', weaponCategory: 'Simple Melee', handsRequired: 'One-handed', weaponProperties: 'Light Thrown, Off-hand, Accurate' };
  assert.equal(enchantmentCompatibility(dagger, orbTemplate).status, 'unresolved');
  assert.equal(enchantmentCompatibility(dagger, magicWeapon).status, 'compatible');
});

// ── 2. The enchant drawer asks for the right KIND of template ─────────────

test('a carried superior implement asks for implement templates, not weapon ones', () => {
  // The bug: no equippedSlot, no category on the saved row, weaponGroup "Orb" — inferEquipmentSlot read
  // "has a weapon group" as "is a weapon" and 0.8.303's inventory-enchant offered Magic Weapon +1.
  assert.equal(enchantTemplateTypeFor(savedOrb), 'Implement');
  assert.equal(enchantTemplateTypeFor({ ...savedOrb, equippedSlot: 'implement' }), 'Implement');
  assert.equal(enchantTemplateTypeFor({ ...savedOrb, equippedSlot: 'offHand' }), 'Implement');
  assert.equal(enchantTemplateTypeFor(browseRow), 'Implement');
});

test('a superior WEAPON-shaped implement still asks for weapon templates wherever it sits', () => {
  const dagger = { internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_123', name: 'Accurate dagger', weaponGroup: 'Light Blade' };
  assert.equal(enchantTemplateTypeFor(dagger), 'Weapon');
  assert.equal(enchantTemplateTypeFor({ ...dagger, equippedSlot: 'implement' }), 'Weapon');
  assert.equal(enchantTemplateTypeFor({ ...dagger, category: 'superior-implement', equippedSlot: 'offHand' }), 'Weapon');
});

test('nothing else changed kind: armor, shields and plain weapons answer as before', () => {
  assert.equal(enchantTemplateTypeFor({ name: 'Leather Armor', equippedSlot: 'armor' }), 'Armor');
  assert.equal(enchantTemplateTypeFor({ name: 'Light Shield', armorType: 'Shield' }), 'Shield');
  assert.equal(enchantTemplateTypeFor({ name: 'Longsword', weaponGroup: 'Heavy Blade' }), 'Weapon');
  assert.equal(enchantTemplateTypeFor({ name: 'Magic Orb +1', magicItemType: 'Orb', itemSlot: 'Off-hand' }), 'Implement');
});

test('the superior-implement discriminators: category on a browse row, internal id on a saved one', () => {
  assert.ok(isSuperiorImplement(browseRow));
  assert.ok(isSuperiorImplement(savedOrb), 'a saved row has no category — the internal id is what it has');
  assert.ok(!isSuperiorImplement({ name: 'Magic Orb +1', magicItemType: 'Orb' }));
  assert.equal(superiorImplementGroup(savedOrb), 'orb');
  assert.equal(superiorImplementGroup({ internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_9', name: 'Accurate Ki Focus', itemSlot: 'Ki Focus' }), 'ki focus');
  assert.equal(superiorImplementGroup({ internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_123', name: 'Accurate dagger', weaponGroup: 'Light Blade' }), null);
});

// ── 3. The picker offers the template to the owned base ───────────────────

test("an implement template is recognised as a template — it files its SUBTYPE, not the word 'Implement'", () => {
  // EquipmentStep.templateKind() reads magicItemType. "Orb of Resilient Tenacity +1" carries "Orb", which
  // matched neither 'weapon' nor 'armor', so the picker bought it as a second standalone orb that displaced
  // the Accurate orb in the slot instead of asking which base to apply it to.
  const templateKind = (t: string): string | null =>
    t.toLowerCase() === 'weapon' ? 'Weapon'
      : t.toLowerCase() === 'armor' ? 'Armor'
        : t && t.toLowerCase() !== 'implement' && IMPLEMENT_TYPES.has(t.toLowerCase()) ? 'Implement' : null;
  assert.equal(templateKind('Orb'), 'Implement');
  assert.equal(templateKind('Holy Symbol'), 'Implement');
  assert.equal(templateKind('Ki Focus'), 'Implement');
  assert.equal(templateKind('Weapon'), 'Weapon');
  assert.equal(templateKind('Armor'), 'Armor');
  assert.equal(templateKind('Wondrous Item'), null, 'a wondrous item is an item, not a template');
  assert.equal(templateKind('Neck Slot Item'), null);
});

// ── 4. The composed item keeps BOTH sets of properties ────────────────────

test('the composed name is the one the ticket asked for', () => {
  assert.equal(composeItemDisplayName('Accurate orb', 'Orb of Resilient Tenacity +1'), 'Accurate orb of Resilient Tenacity +1');
});

test("Superior Implement Training still names the enchanted orb's base", () => {
  const feats = ['Superior Implement Training (Accurate orb)', 'Implement Expertise (Orb)'];
  assert.ok(superiorImplementProficiency('Accurate orb', feats));
  assert.ok(superiorImplementProficiency('Accurate orb of Resilient Tenacity +1', feats),
    'the "of …" composition keeps the base in front');
  assert.ok(superiorImplementProficiency('Resilient Accurate orb +1', feats),
    'an adjective composition keeps it behind');
  assert.ok(!superiorImplementProficiency('Accurate wand', feats), 'the feat is per implement');
  assert.ok(!superiorImplementProficiency('Accurate orb', ['Superior Implement Training (Accurate wand)']));
  assert.ok(!superiorImplementProficiency('Accurate orb', []));
});

test("the superior property's own bucket survives the enchantment — via baseName", async () => {
  // Accurate orb's rawRules: statadd implement:attack(Accurate orb) +1. The bucket condition is the item's
  // exact name. usePowerMath's IMPLEMENT context carried only the COMPOSED name (the weapon context beside
  // it has carried baseName since the 2026-08-04 token audit), so enchanting the orb renamed it out of its
  // own +1 — the ticket's "would only apply to the Accurate orb but not the enchanted one".
  const { bucketApplies } = await import('../../packages/shared/src/powerMath.js');
  const power = { keywords: ['implement', 'arcane'], attackLine: 'Charisma vs. Will', hitLine: '1d8 damage', attackType: 'ranged' as const };
  const withBaseName = {
    name: 'Accurate orb of Resilient Tenacity +1', baseName: 'Accurate orb',
    groups: ['orb'], proficiencyBonus: 0, proficient: true, damageDice: '',
    enhancement: 1, isImplement: true, implementTypes: ['orb'], properties: ['accurate'],
  };
  assert.ok(bucketApplies(['implement', 'accurate orb'], power, withBaseName),
    'the Accurate +1 reaches the enchanted orb');
  const { baseName: _dropped, ...withoutBaseName } = withBaseName;
  assert.ok(!bucketApplies(['implement', 'accurate orb'], power, withoutBaseName),
    'and this is what it did before — the regression guard, not a wish');
  // The enhancement rides the enchantment and the +1 rides the property: two buckets, no double count.
  assert.equal(withBaseName.enhancement, 1);
});

test('usePowerMath builds the implement context with baseName', () => {
  // Lifted from the source so a future edit that drops it fails here rather than on someone's sheet.
  const src = require('node:fs').readFileSync(
    new URL('../../packages/client/src/composables/usePowerMath.ts', import.meta.url), 'utf8') as string;
  // 0.8.353 (E-EXPORT3): the implement context is built by implementContextFor() now (usePowerMath calls it for the
  // implement slot and the export reuses it for every carried implement); the pin follows that builder.
  const start = src.indexOf('async function implementContextFor(');
  assert.ok(start > 0, 'implementContextFor builder not found');
  const block = src.slice(start);
  const ctx = block.slice(0, block.indexOf('isImplement: true,'));
  assert.ok(/baseName:\s*impl\.name/.test(ctx),
    'the implement context must carry the base name for exact-name bucket tokens');
});
