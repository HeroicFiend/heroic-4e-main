/**
 * 0.8.362 (C1KXpVa5): the delve seat (buildHeroSetup) seats Poisonous Shuriken ("You must use this power with
 * shuriken") with the carried shuriken's numbers, reads the carried shuriken's group from its card, and the imported
 * Soul Siphon Ki Focus (saved with no number) lends its printed +3 without a builder save first. With no shuriken
 * carried the card is not seated with the Rubicant Blade's numbers — the Start says why.
 *
 * Run: node --import tsx --test tests/unit/required-weapon-seat-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'tok-a', characterId: 'c-a', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const ABIL = { Str: 10, Con: 12, Dex: 20, Int: 10, Wis: 14, Cha: 12 };
const STAMP = { maxHp: 90, surgesPerDay: 9, surgeValue: 22, speed: 6, abilities: ABIL, defenses: { ac: 28, fortitude: 24, reflex: 26, will: 26 },
  proficiencies: ['Military Light Blade', 'Simple Melee', 'Shuriken', 'Ki Focuses'] };
const POISONOUS_SHURIKEN = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged weapon', Keywords: 'Martial, Weapon', 'Power Type': 'Attack',
  Target: 'One, two, or three creatures', Attack: 'Dexterity vs. AC', Hit: '1[W] damage.\r\tLevel 21: 2[W] damage.',
  Requirement: 'You must use this power with shuriken.',
};
const RAPIER = { id: 'r1', name: 'Rapier', equippedSlot: 'mainHand', weaponGroup: 'Light Blade', weaponCategory: 'Military Melee', enchantment: { id: 'rb', name: 'Rubicant Blade +2', enhancement: 2 } };
const SHURIKEN = { id: 's1', name: 'Shuriken', enchantment: { id: 'mw', name: 'Magic Weapon +1', enhancement: 1 } };
const KI_FOCUS = { id: 'k1', name: 'Soul Siphon Ki Focus (Lvl 13)', equippedSlot: 'implement', magicItemType: 'Ki Focus' };
const CARDS: Record<string, { fields: Record<string, string>; slot: string | null; enhancement: number }> = {
  r1: { slot: 'mainHand', enhancement: 2, fields: { Damage: '1d8', Group: 'Light Blade', 'Proficiency Bonus': '3', 'Weapon Category': 'Military Melee' } },
  s1: { slot: null, enhancement: 1, fields: { Damage: '1d4', Group: 'Light Blade', 'Proficiency Bonus': '3', 'Weapon Category': 'Superior Ranged', Range: '6/12', Properties: 'Light Thrown' } },
  k1: { slot: 'implement', enhancement: 0, fields: { 'Magic Item Type': 'Ki Focus', 'Item Slot': 'Ki Focus', Enhancement: '+3 Attack rolls and damage rolls', Critical: '+3d8 damage' } },
};

function reportedBuild(equipment: Array<{ id: string; name: string }>) {
  return buildHeroSetup(
    { name: 'Auden', level: 14, className: 'Executioner', payload: { version: 3, level: 14, selectedPowers: { 'AtWill:0': { id: 'ps', name: 'Poisonous Shuriken' } }, selectedEquipment: equipment } },
    STAMP as never,
    new Map([['ps', { fields: POISONOUS_SHURIKEN }]]) as never,
    seat as never,
    { features: [], items: equipment.map(e => ({ id: e.id, name: e.name, hasBuilderRules: false, ...CARDS[e.id] })) },
  );
}

test('Poisonous Shuriken is seated with the carried shuriken and the ki focus\'s printed +3', () => {
  const b = reportedBuild([RAPIER, SHURIKEN, KI_FOCUS]);
  const def = b.setup.powers.find(p => p.name === 'Poisonous Shuriken');
  assert.ok(def?.attack, JSON.stringify(b.setup.powers.map(p => p.name)));
  // Dex +5, half level 7, the shuriken's +3 proficiency, the attuned ki focus's +3 (in place of the shuriken's +1).
  assert.equal(def!.attack!.bonus, 18);
  const hit = JSON.stringify(def!.hit);
  assert.match(hit, /1d4/, hit);
  assert.doesNotMatch(hit, /1d8/, 'not the rapier\'s die');
});

test('no shuriken carried: the card is not seated with the blade\'s numbers, and the Start says why', () => {
  const b = reportedBuild([RAPIER, KI_FOCUS]);
  assert.equal(b.setup.powers.find(p => p.name === 'Poisonous Shuriken'), undefined);
  assert.ok(b.lines.some(l => l.source === 'Poisonous Shuriken' && /Requires shuriken — none carried/.test(l.text)), JSON.stringify(b.lines.filter(l => l.source === 'Poisonous Shuriken')));
});
