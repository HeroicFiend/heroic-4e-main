/**
 * 0.8.353 (T-FIGHTER15 — a user's nUlO4Gq0y0VjDzRh2DAT, "My gear shows just a plain Glaive and plain Plate Armor, not showing
 * that they are magic"). The table's Gear tab printed the saved row's base name; the enchantment rides the row. The rows below
 * are the shape the reported saved rows have (name + enchantment), not the user's data.
 *
 * Run: node --import tsx --test tests/unit/t-fighter15-1106-gear.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gearRowLabel, gearRowTitle } from '../../packages/client/src/utils/gearRowLabel1106.js';
import { normalizeBuild } from '../../packages/client/src/utils/normalizeBuild.js';

test('an enchanted base item is named with its enchantment, as the sheet names it', () => {
  assert.equal(gearRowLabel({ name: 'Glaive', enchantment: { name: 'Magic Weapon +4' } }), 'Magic Glaive +4');
  assert.equal(gearRowLabel({ name: 'Plate Armor', enchantment: { name: 'Battleforged Armor +3' } }), 'Battleforged Plate Armor +3');
  assert.equal(gearRowLabel({ name: "Adventurer's Kit" }), "Adventurer's Kit");
  assert.equal(gearRowTitle({ name: 'Glaive', enchantment: { name: 'Magic Weapon +4' } }), 'Glaive with Magic Weapon +4 — view item details');
  assert.equal(gearRowTitle({ name: 'Javelin' }), 'View item details');
});

test('the saved row reaches the drawer with its enchantment (normalizeBuild) and the drawer prints the composed name', () => {
  const n = normalizeBuild({ version: 3, level: 15, selectedEquipment: [
    { id: 'g1', name: 'Glaive', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade, Polearm', enchantment: { name: 'Magic Weapon +4', enhancement: 4 } },
    { id: 'p1', name: 'Plate Armor', equippedSlot: 'armor', enchantment: { name: 'Battleforged Armor +3', enhancement: 3 } },
  ] })!;
  assert.deepEqual(n.equipment.map(gearRowLabel), ['Magic Glaive +4', 'Battleforged Plate Armor +3']);
  const drawer = readFileSync(new URL('../../packages/client/src/components/vtt/CharacterDrawer.vue', import.meta.url), 'utf8');
  assert.match(drawer, /data-testid="gear-row-name"[^>]*>\{\{ gearRowLabel\(g\) \}\}<\/button>/);
  // The table/sheet hand comparison still reads the BASE name (the engine's weapon is "Glaive").
  assert.match(drawer, /gear\.value\.find\(g => \(g as \{ equippedSlot\?: string \| null \}\)\.equippedSlot === slot\)\?\.name/);
});
