/**
 * 0.8.331 (lane rogue-warlord-1003) — the seat side of two of a user's warlord reports (Merrisara Zhalique, L15):
 *   mavtiEcJfwvCZE5RbUQH — Fight On (MP2): "You can use your inspiring word one additional time per encounter." Inspiring
 *     Word's Special prints twice per encounter below 16th level; the seat raises the card's budget to three.
 *   tkcI0L0puFQabJEx7g7t #7 — Harrowing Swarm Captain (MP2): "You can use a power associated with this feat as a ranged
 *     power instead of a melee power" while attacking with a bow or a crossbow. The feat's Associated Powers (Warlord's
 *     Strike, War of Attrition, Denying Smite, Deadly Inspiration, Rabbits and Wolves, Incite Heroism) are seated as
 *     ranged weapon attacks through the bow in hand; a card not on the list (a rogue's Unbalancing Attack) is untouched.
 * The engine half is packages/shared/tests/combat/fix-0.8.331-rogue-warlord.test.ts.
 *
 * Run: node --import tsx --test tests/unit/fight-on-harrowing-0.8.331.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'tok-merri', characterId: 'char-m', ownerUid: 'u1', pos: { x: 3, y: 3, elev: 0 }, controller: 'host' as const };
const stamp: HeroStamp = {
  maxHp: 110, surgesPerDay: 10, surgeValue: 27, speed: 6,
  abilities: { Str: 22, Con: 13, Dex: 11, Int: 22, Wis: 13, Cha: 9 },
  trainedSkills: [], initiative: 0,
  grantedPowers: [{ id: 'g-iw', name: 'Inspiring Word' }],
  defenses: { ac: 30, fortitude: 28, reflex: 25, will: 26 }, savingThrowBonus: 0, skillMods: {}, attackRiders: [],
  proficiencies: ['Weapon Proficiency (Simple Melee)', 'Weapon Proficiency (Military Melee)', 'Weapon Proficiency (Simple Ranged)', 'Weapon Proficiency (Military Ranged)'],
};
const LONGBOW = { id: 'eq-bow', internalId: 'ID_FMP_WEAPON_LONGBOW', name: 'Longbow', equippedSlot: 'mainHand', weaponGroup: 'Bow', rawRules: [] };
const bowFields = { Group: 'Bow', Damage: '1d10', 'Hands Required': 'Two-Handed', 'Weapon Category': 'Military Ranged', 'Proficiency Bonus': '2', Range: '20/40', Properties: 'Load Free' };
const payload = {
  version: 3, level: 15,
  selectedPowers: { 'enc-1': { id: 'p-ds', name: 'Denying Smite' }, 'enc-3': { id: 'p-ua', name: 'Unbalancing Attack' } },
  selectedFeats: {},
  // 0.8.362 (C1KXpVa5): a carried dagger — Unbalancing Attack requires a light blade, and a card whose required
  // weapon is not carried at all is no longer seated with the bow's numbers (utils/requiredWeapon.ts).
  selectedEquipment: [LONGBOW, { id: 'eq-dag', name: 'Dagger', weaponGroup: 'Light Blade' }],
  trainedSkills: [],
};
const fields = (f: Record<string, string>) => ({ fields: f });
const details = new Map([
  ['g-iw', fields({ 'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 10', Keywords: 'Healing, Martial', Target: 'You or one ally in burst', Effect: 'The target can spend a healing surge and regain 3d6 additional hit points.', Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use inspiring word three times per encounter.', 'Power Type': 'Feature' })],
  ['p-ds', fields({ 'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.' })],
  ['p-ua', fields({ 'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Dexterity vs. AC', Hit: '3[W] + Dexterity modifier damage, and the target cannot shift until the end of your next turn.', Requirement: 'You must be wielding a light blade.' })],
]);
const HSC = 'When you are attacking with a bow or a crossbow and you have proficiency with that weapon, you gain the following two benefits.\rYou do not provoke an opportunity attack from the target of your attack.\rYou can use a power associated with this feat as a ranged power instead of a melee power.';
const sources = (feats: Array<{ name: string; text: string; associatedPowers?: string[] }>) => ({
  features: feats.map(f => ({ id: `ID_${f.name.replace(/\W+/g, '_')}`, name: f.name, kind: 'feat' as const, text: f.text, hasBuilderRules: false, ...(f.associatedPowers ? { associatedPowers: f.associatedPowers } : {}) })),
  items: [{ id: 'eq-bow', name: 'Longbow', slot: 'mainHand', fields: bowFields, enhancement: 0, level: null, category: 'weapon', hasBuilderRules: false }],
});
const build = (feats: Array<{ name: string; text: string; associatedPowers?: string[] }>) =>
  buildHeroSetup({ name: 'Merrisara', level: 15, className: 'Warlord', payload }, stamp, details, seat, sources(feats) as never);

describe('0.8.331 Fight On — the third inspiring word at 15th level', () => {
  it('without the feat: twice per encounter, once per round', () => {
    const iw = build([]).setup.powers.find(p => p.name === 'Inspiring Word')!;
    assert.deepEqual(iw.usage, { kind: 'encounter', uses: 2 });
    assert.equal(iw.oncePerRound, true);
  });
  it('with Fight On: three times per encounter, still once per round; the sheet line says which card took it', () => {
    const built = build([{ name: 'Fight On', text: 'You can use your inspiring word one additional time per encounter.' }]);
    const iw = built.setup.powers.find(p => p.name === 'Inspiring Word')!;
    assert.deepEqual(iw.usage, { kind: 'encounter', uses: 3 });
    assert.equal(iw.oncePerRound, true);
    const line = built.lines.find(l => l.source === 'Fight On');
    assert.equal(line?.verdict, 'automated');
    assert.match(line?.note ?? '', /on the Inspiring Word card/);
  });
});

describe('0.8.331 Harrowing Swarm Captain — Associated Powers through the bow in hand', () => {
  const ASSOCIATED = ["Warlord's Strike", 'War of Attrition', 'Denying Smite', 'Deadly Inspiration', 'Rabbits and Wolves', 'Incite Heroism'];
  it('Denying Smite is a ranged weapon attack at the longbow\'s range; Unbalancing Attack (not on the list) stays melee', () => {
    const built = build([{ name: 'Harrowing Swarm Captain', text: HSC, associatedPowers: ASSOCIATED }]);
    const ds = built.setup.powers.find(p => p.name === 'Denying Smite')!;
    assert.deepEqual(ds.area, { kind: 'ranged', range: 20, long: 40, weapon: true });
    assert.equal(ds.attack?.kind, 'ranged');
    const ua = built.setup.powers.find(p => p.name === 'Unbalancing Attack')!;
    assert.equal(ua.area.kind, 'melee');
    assert.equal(ua.attack?.kind, 'melee');
  });
  it('without the feat Denying Smite stays a melee weapon attack', () => {
    const ds = build([]).setup.powers.find(p => p.name === 'Denying Smite')!;
    assert.equal(ds.area.kind, 'melee');
  });
});
