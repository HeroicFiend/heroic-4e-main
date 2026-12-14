/**
 * 0.8.363 (Qg9RMZVf — "Ranged weapon properties not applicable to Daggers": "A dagger does count as a ranged
 * weapon, even though it is a light blade. As such, ranged properties should be applicable").
 *
 * The rule, as printed:
 *   Rules Compendium p.268, Weapon Categories: "Ranged: A ranged weapon is used to fire projectiles at a target within
 *     the weapon's range. Alternatively, the weapon is thrown at a target if the weapon has the heavy thrown or the
 *     light thrown property." and "A melee weapon cannot be used with a ranged power ... unless the weapon has the light
 *     thrown or the heavy thrown property".
 *   PHB p.216-217 / RC p.269-270, Heavy Thrown and Light Thrown: "A thrown weapon is a ranged weapon that is hurled from
 *     the hand, rather than used to launch a projectile."
 * So a magic weapon printed "Weapon: Any ranged" (101 rows on prod: Distance, Weapon of Speed, Rebounding, Seeker,
 * Point Blank, Prime Shot ...) goes on every thrown weapon. utils/enchantmentCompatibility.ts read "Any ranged" as
 * "Weapon Category says Ranged" alone, so the dagger (Simple Melee) and every other thrown melee weapon was refused.
 * That one function is the gate for the Enchant picker (both directions: enchantment for a base, base for a
 * template), the Buy/Take template prompt and the store's attachEnchantment, so the fix covers all of them.
 *
 * The base rows below are prod's fields (https://heroic4e.com/api/builder/entry-details, 2026-12-05).
 *
 * Run: node --import tsx --test tests/unit/thrown-ranged-enchant-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enchantmentCompatibility, baseFromSource } from '../../packages/client/src/utils/enchantmentCompatibility.ts';

const base = (id: string, name: string, category: string, properties: string, group: string, hands = 'One-Handed') =>
  baseFromSource({ 'Weapon Category': category, Properties: properties, Group: group, 'Hands Required': hands }, name, id);

// Every thrown weapon on prod (the melee-category ones were the ones refused).
const THROWN_MELEE = [
  base('ID_FMP_WEAPON_3', 'Dagger', 'Simple Melee', 'Light Thrown, Off-hand', 'Light Blade'),
  base('ID_FMP_WEAPON_4', 'Javelin', 'Simple Melee', 'Heavy Thrown', 'Spear'),
  base('ID_FMP_WEAPON_13', 'Handaxe', 'Military Melee', 'Off-hand, Heavy Thrown', 'Axe'),
  base('ID_FMP_WEAPON_15', 'Throwing hammer', 'Military Melee', 'Off-hand, Heavy Thrown', 'Hammer'),
  base('ID_FMP_WEAPON_53', 'Trident', 'Military Melee', 'Heavy Thrown, Versatile', 'Spear'),
  base('ID_TIV_WEAPON_MORDS_MAG_EMP_02', 'Short Spear', 'Simple Melee', 'Light Thrown, Off-hand, Small', 'Spear'),
  base('ID_FMP_WEAPON_146', "Widow's Knife", 'Simple Melee', 'Off-hand, Light Thrown', 'Light Blade'),
  base('ID_FMP_WEAPON_80', 'Drow Long Knife', 'Superior Melee', 'Heavy Thrown, Off-hand', 'Heavy Blade'),
  base('ID_FMP_WEAPON_137', 'Gythka', 'Superior Melee', 'Defensive, Heavy Thrown', 'Spear', 'Two-Handed'),
];
const THROWN_RANGED = [
  base('ID_FMP_WEAPON_41', 'Shuriken', 'Superior Ranged', 'Light Thrown', 'Light Blade'),
  base('ID_FMP_WEAPON_76', 'Bola', 'Superior Ranged', 'Light Thrown', 'Flail'),
];
const LONGSWORD = base('ID_FMP_WEAPON_10', 'Longsword', 'Military Melee', 'Versatile', 'Heavy Blade');
const LONGBOW = base('ID_FMP_WEAPON_40', 'Longbow', 'Military Ranged', 'Load free', 'Bow', 'Two-Handed');

// The two spellings prod prints (77 "Any Ranged", 24 "Any ranged"): Distance Weapon +1, Weapon of Speed +1.
const DISTANCE = { type: 'Weapon', weapon: 'Any Ranged' };
const SPEED = { type: 'Weapon', weapon: 'Any ranged' };

test('a user\'s dagger takes an "Any ranged" enchantment (Distance Weapon, Weapon of Speed)', () => {
  assert.deepEqual(enchantmentCompatibility(THROWN_MELEE[0], DISTANCE), { status: 'compatible', reason: '' });
  assert.deepEqual(enchantmentCompatibility(THROWN_MELEE[0], SPEED), { status: 'compatible', reason: '' });
});

test('every thrown weapon takes "Any ranged", not daggers alone', () => {
  for (const w of [...THROWN_MELEE, ...THROWN_RANGED]) {
    assert.equal(enchantmentCompatibility(w, DISTANCE).status, 'compatible', w.name);
    assert.equal(enchantmentCompatibility(w, { type: 'Weapon', weapon: 'Any ranged weapon' }).status, 'compatible', w.name);
  }
});

test('a thrown melee weapon is still a melee weapon; a thrown ranged weapon does not become one', () => {
  for (const w of THROWN_MELEE) assert.equal(enchantmentCompatibility(w, { type: 'Weapon', weapon: 'Any melee' }).status, 'compatible', w.name);
  for (const w of THROWN_RANGED) assert.equal(enchantmentCompatibility(w, { type: 'Weapon', weapon: 'Any melee' }).status, 'incompatible', w.name);
  assert.equal(enchantmentCompatibility(THROWN_MELEE[0], { type: 'Weapon', weapon: 'Any thrown' }).status, 'compatible');
});

test('a melee weapon that cannot be thrown is still refused, and the message says why', () => {
  const r = enchantmentCompatibility(LONGSWORD, SPEED);
  assert.equal(r.status, 'incompatible');
  assert.match(r.reason, /^Requires Any ranged: a ranged weapon, or a melee weapon with the light thrown or heavy thrown property\. This base is a Heavy Blade melee weapon that cannot be thrown\.$/);
  assert.equal(enchantmentCompatibility(LONGBOW, SPEED).status, 'compatible', 'a bow as before');
  assert.equal(enchantmentCompatibility(LONGBOW, { type: 'Weapon', weapon: 'Any melee' }).status, 'incompatible', 'a bow is no melee weapon');
});

test('missing evidence stays unresolved, never a guess', () => {
  assert.equal(enchantmentCompatibility({ weaponGroup: 'Light Blade' }, SPEED).status, 'unresolved', 'no category');
  assert.equal(enchantmentCompatibility({ weaponGroup: 'Light Blade', weaponCategory: 'Simple Melee' }, SPEED).status, 'unresolved', 'melee, properties unknown');
  assert.equal(enchantmentCompatibility({ weaponGroup: 'Bow', weaponCategory: 'Military Ranged' }, SPEED).status, 'compatible', 'the category answers by itself');
});
