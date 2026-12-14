/**
 * Enchantment / augment compatibility — the drawer's gate on what may be attached to a base item.
 *
 * 0.8.285: a dragonshard augment affixes to any weapon or implement; the rule's type had fallen
 * into the implement-type comparison and never matched.
 * 0.8.286 (tracker BP75jYA86wIx7ttK4sgp): a superior implement carries its group in `Group`
 * (an Accurate symbol's "Holy Symbol") and the mundane Holy Symbol is a Gear row with no group at all, so
 * neither read as an implement and every symbol enchantment came back "Compatibility unavailable".
 *
 * Run: node --import tsx --test tests/unit/enchantment-compatibility.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseFromSource, enchantmentCompatibility, restrictionFromSource } from '../../packages/client/src/utils/enchantmentCompatibility.ts';

const symbolOfBattle = restrictionFromSource({ 'Magic Item Type': 'Holy Symbol', 'Item Slot': 'Off-hand' });
const staffOfRuin = restrictionFromSource({ 'Magic Item Type': 'Staff' });
const siberysShard = restrictionFromSource({ 'Magic Item Type': 'Dragonshard Augment' });

test('a superior implement is its Group: an Accurate symbol takes a holy-symbol enchantment, not a staff one', () => {
  const accurate = baseFromSource({ Gold: '25', Group: 'Holy Symbol', 'Item Slot': 'Off-hand', Properties: 'Accurate' }, 'Accurate symbol', 'ID_FMP_SUPERIOR_IMPLEMENT_96');
  assert.equal(accurate.implementGroup, 'Holy Symbol');
  assert.equal(enchantmentCompatibility(accurate, symbolOfBattle).status, 'compatible');
  assert.equal(enchantmentCompatibility(accurate, staffOfRuin).status, 'incompatible');
});

test('the mundane Holy Symbol (a Gear row with no group) is a holy symbol by name', () => {
  const gear = baseFromSource({ Gold: '10', Category: 'Gear', 'Item Slot': 'Off-hand' }, 'Holy Symbol', 'ID_FMP_GEAR_27');
  assert.equal(gear.implementGroup, 'Holy Symbol');
  assert.equal(enchantmentCompatibility(gear, symbolOfBattle).status, 'compatible');
});

test('a weapon base is not an implement by its group', () => {
  const longsword = baseFromSource({ Group: 'Heavy Blade', 'Weapon Category': 'Military Melee', 'Hands Required': 'One-Handed' }, 'Longsword', 'ID_FMP_WEAPON_19');
  assert.equal(longsword.implementGroup, undefined);
  assert.equal(enchantmentCompatibility(longsword, symbolOfBattle).status, 'unresolved');
});

test('a dragonshard augment attaches to any weapon or implement, superior implements included', () => {
  const mindwarp = baseFromSource({ Group: 'Staff', 'Item Slot': 'Off-hand', Properties: 'Distant, Energized (psychic)' }, 'Mindwarp staff', 'ID_FMP_SUPERIOR_IMPLEMENT_110');
  const longsword = baseFromSource({ Group: 'Heavy Blade' }, 'Longsword', 'ID_FMP_WEAPON_19');
  assert.equal(enchantmentCompatibility(mindwarp, siberysShard).status, 'compatible');
  assert.equal(enchantmentCompatibility(longsword, siberysShard).status, 'compatible');
});
