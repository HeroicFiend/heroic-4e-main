/**
 * (0xsHj4Ov): "Could we get a filter for mundane Adventuring Gear when using the Browse Gear button?" The
 * Browse Gear type filter offered only magic item types (Weapon … Wondrous, Poison); the mundane rows (category 'gear')
 * carry their printed kind in fields.Category and no type reached them. The picker now offers Adventuring Gear and
 * every other mundane kind the compendium has (Ammunition, Mounts and Vehicles, Food/Drink/Lodging, Musical
 * Instruments, Buildings), plus Alchemical Items and Consumables, and the server lists each by Category.
 *
 * Local mirror, level-1 browse (scripts/qa-tmp/r363/b2-gear-groups.mts): Adventuring Gear 147, Ammunition 22,
 * Mounts and Vehicles 53, Food/Drink/Lodging 9, Musical Instruments 7, Buildings 14, Alchemical Items 55,
 * Consumables 34; no gear Category is left out of every group.
 *
 * Run: node --import tsx --test tests/unit/browse-gear-mundane-types-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MUNDANE_GEAR_GROUPS, ITEM_TYPE_GROUPS } from '../../packages/server/src/services/builder.ts';

const drawer = fs.readFileSync(new URL('../../packages/client/src/components/builder/equipment/ItemPickerDrawer.vue', import.meta.url), 'utf8');
const service = fs.readFileSync(new URL('../../packages/server/src/services/builder.ts', import.meta.url), 'utf8');

test('the picker offers exactly the groups the server knows', () => {
  const m = /const MUNDANE_TYPE_OPTIONS = \[([^\]]*)\]/.exec(drawer);
  assert.ok(m, 'MUNDANE_TYPE_OPTIONS');
  const offered = [...m![1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.deepEqual(offered.sort(), [...Object.keys(MUNDANE_GEAR_GROUPS), ...Object.keys(ITEM_TYPE_GROUPS)].sort());
  assert.match(drawer, /<optgroup v-if="showMundaneTypes" label="Gear and supplies">/);
  // a magic-item budget pick is level-capped; mundane gear has no level
  assert.match(drawer, /const showMundaneTypes = computed\(\(\) => props\.slotType === 'gear' && props\.magicItemLevel == null\);/);
});

test('every mundane Category the compendium prints is in a group; a row with none is adventuring gear', () => {
  const printed = ['Gear', 'Component', 'Ammunition', 'Mount', 'Transportation', 'Food', 'Drink', 'Lodging', 'Service', 'Musical Instrument', 'Building', ''];
  const covered = new Set(Object.values(MUNDANE_GEAR_GROUPS).flat());
  for (const c of printed) assert.ok(covered.has(c), `Category "${c}"`);
  assert.ok(MUNDANE_GEAR_GROUPS['Adventuring Gear'].includes(''));
});

test('the server lists a group by Category (and magic ammunition with Ammunition)', () => {
  assert.match(service, /e\.category = 'gear' AND COALESCE\(e\.fields->>'Category', ''\) = ANY\(\$\$\{idx\}\)/);
  assert.match(service, /mt === 'Ammunition' \? ` OR e\.magic_item_type = 'Ammunition'` : ''/);
  assert.match(service, /hasOwnProperty\.call\(ITEM_TYPE_GROUPS, mt\)/);
});
