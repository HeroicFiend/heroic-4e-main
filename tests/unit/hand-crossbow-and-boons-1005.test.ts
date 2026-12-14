/**
 * 0.8.336 (tracker mWMj14RNZCGmueRR87X3) — the seat's half of two items:
 *  - #1/#7: the HAND crossbow is one-handed (PH p.219). The seat's two-handed name regex matched "crossbow" in it, read
 *    the dagger in the other hand as blocked, deleted the melee basic attack and told the rogue she could not charge —
 *    which is why a directed basic attack never asked about the dagger and Low Slash saw no light blade.
 *  - #2: a boon (Hamanu's Terrible Roar) has no item slot, and slotless rows were skipped with the carried spares, so
 *    its Property never compiled. `isAlwaysActiveItemKind` names the kinds that are always on while carried.
 *
 * Run: node --import tsx --test tests/unit/hand-crossbow-and-boons-1005.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, isAlwaysActiveItemKind, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

test('boons, wondrous items and talents are always active while carried; a spare weapon or armour is not', () => {
  for (const k of ["Sorcerer-King's Boon", 'Divine Boon', 'Legendary Boon', 'Wondrous Item', 'Grandmaster Training', 'Psionic Talent']) assert.equal(isAlwaysActiveItemKind(k), true, k);
  for (const k of ['Weapon', 'Armor', 'Ring', 'Neck Slot Item', 'Consumable', '', null, undefined]) assert.equal(isAlwaysActiveItemKind(k), false, String(k));
});

test('a hand crossbow in the main hand beside a dagger: the seat keeps a melee basic attack and says nothing about two hands', () => {
  const stamp: HeroStamp = {
    maxHp: 100, surgesPerDay: 7, surgeValue: 25, speed: 6,
    abilities: { Str: 10, Con: 14, Dex: 22, Int: 12, Wis: 14, Cha: 12 },
    defenses: { ac: 28, fortitude: 22, reflex: 29, will: 24 },
    proficiencies: ['Weapon Proficiency (Hand Crossbow)', 'Weapon Proficiency (Dagger)'],
  };
  const payload = {
    version: 3, level: 15, classInternalId: 'ID_FMP_CLASS_2',
    selectedEquipment: [
      { id: 'xbow', internalId: 'ID_FMP_WEAPON_36', name: 'Hand Crossbow', equippedSlot: 'mainHand', weaponGroup: 'Crossbow', weaponProperties: 'Load Free', handsRequired: 'One-Handed' },
      { id: 'dag', internalId: 'ID_FMP_WEAPON_3', name: 'Dagger', equippedSlot: 'offHand', weaponGroup: 'Light Blade', weaponProperties: 'Light Thrown, Off-hand', handsRequired: 'One-Handed' },
    ],
    selectedPowers: {},
  };
  const seat = { id: 'tok-b', characterId: 'c-b', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
  const details = new Map([['p-sly', { fields: {
    'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee or Ranged weapon', Keywords: 'Martial, Weapon',
    Target: 'One creature', Attack: 'Dexterity vs. AC', Hit: '1[W] + Dexterity modifier damage.', Class: 'Rogue', 'Power Type': 'Attack',
  } }]]);
  const b = buildHeroSetup({ name: 'Bianxy', level: 15, className: 'Rogue', payload: { ...payload, selectedPowers: { 'At-Will:0': { id: 'p-sly', name: 'Sly Flourish' } } } }, stamp, details as never, seat, { features: [], items: [] });
  // 0.8.338 (eJAyJsEl5dHllUUzqccX #4): the "Melee or Ranged weapon" card gets a melee sibling bound to the dagger.
  const sly = b.setup.powers.filter(p => /^Sly Flourish/.test(p.name)).map(p => `${p.name}:${p.area.kind}:${p.attack?.hand ?? '-'}`).sort();
  assert.deepEqual(sly, ['Sly Flourish (melee, Dagger):melee:offHand', 'Sly Flourish:ranged:-']);
  assert.equal(b.setup.weapon?.name, 'Hand Crossbow');
  assert.equal(!!b.setup.weapon?.twoHanded, false, 'one-handed');
  assert.equal(b.setup.offHand?.name, 'Dagger');
  assert.ok(b.setup.powers.some(p => p.basic === 'melee'), `a melee basic attack: ${b.setup.powers.map(p => p.name).join(', ')}`);
  assert.ok(!b.warnings.some(w => /two-handed/.test(w)), b.warnings.join(' | '));
});
