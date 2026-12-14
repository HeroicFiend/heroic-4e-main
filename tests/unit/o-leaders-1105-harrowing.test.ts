/**
 * 0.8.351 — O-LEADERS (the D-LEADERS leftover; tkcI0L0puFQabJEx7g7t): Harrowing Swarm Stalker / Captain —
 * "You can use a power associated with this feat as a ranged power INSTEAD OF a melee power" is an option chosen at use.
 * The seat kept only the converted (ranged) card, so the melee version could not be used while the bow was in hand.
 *
 * PRINTED TEXT (prod, read 2026-11-05): Harrowing Swarm Captain (508bb698-13b0-4a93-8c13-c6e83c37fa16), Harrowing Swarm
 * Stalker (14a6e9f5-ee06-4d7f-84b6-05b2aa931f85): "When you are attacking with a bow or a crossbow and you have proficiency
 * with that weapon, you gain the following two benefits. You do not provoke an opportunity attack from the target of your
 * attack. You can use a power associated with this feat as a ranged power instead of a melee power[ and you can attack
 * using a crossbow instead of a light blade]."
 *
 * Run: node --import tsx --test tests/unit/o-leaders-1105-harrowing.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'tok-merri', characterId: 'char-m', ownerUid: 'u1', pos: { x: 3, y: 3, elev: 0 }, controller: 'host' as const };
const stamp: HeroStamp = {
  maxHp: 110, surgesPerDay: 10, surgeValue: 27, speed: 6,
  abilities: { Str: 22, Con: 13, Dex: 11, Int: 22, Wis: 13, Cha: 9 },
  trainedSkills: [], initiative: 0, grantedPowers: [],
  defenses: { ac: 30, fortitude: 28, reflex: 25, will: 26 }, savingThrowBonus: 0, skillMods: {}, attackRiders: [],
  proficiencies: ['Weapon Proficiency (Simple Melee)', 'Weapon Proficiency (Military Melee)', 'Weapon Proficiency (Simple Ranged)', 'Weapon Proficiency (Military Ranged)'],
};
const LONGBOW = { id: 'eq-bow', internalId: 'ID_FMP_WEAPON_LONGBOW', name: 'Longbow', equippedSlot: 'mainHand', weaponGroup: 'Bow', rawRules: [] };
const bowFields = { Group: 'Bow', Damage: '1d10', 'Hands Required': 'Two-Handed', 'Weapon Category': 'Military Ranged', 'Proficiency Bonus': '2', Range: '20/40', Properties: 'Load Free' };
const payload = { version: 3, level: 15, selectedPowers: { 'enc-1': { id: 'p-ds', name: 'Denying Smite' }, 'aw-1': { id: 'p-ws', name: "Warlord's Strike" } }, selectedFeats: {}, selectedEquipment: [LONGBOW], trainedSkills: [] };
const fields = (f: Record<string, string>) => ({ fields: f });
const details = new Map([
  ['p-ds', fields({ 'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.' })],
  ['p-ws', fields({ 'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' })],
]);
const HSC = 'When you are attacking with a bow or a crossbow and you have proficiency with that weapon, you gain the following two benefits.\rYou do not provoke an opportunity attack from the target of your attack.\rYou can use a power associated with this feat as a ranged power instead of a melee power.';
const ASSOCIATED = ["Warlord's Strike", 'War of Attrition', 'Denying Smite', 'Deadly Inspiration', 'Rabbits and Wolves', 'Incite Heroism'];
const build = (withFeat: boolean) => buildHeroSetup({ name: 'Merrisara', level: 15, className: 'Warlord', payload }, stamp, details, seat, {
  features: withFeat ? [{ id: 'ID_HSC', name: 'Harrowing Swarm Captain', kind: 'feat', text: HSC, hasBuilderRules: false, associatedPowers: ASSOCIATED }] : [],
  items: [{ id: 'eq-bow', name: 'Longbow', slot: 'mainHand', fields: bowFields, enhancement: 0, level: null, category: 'weapon', hasBuilderRules: false }],
} as never);

describe('O-LEADERS — Harrowing Swarm Captain: ranged OR melee, chosen at use', () => {
  it('Denying Smite is seated ranged (as 0.8.331) AND as "Denying Smite (melee)", one encounter use between them', () => {
    const powers = build(true).setup.powers;
    const ranged = powers.find(p => p.name === 'Denying Smite')!;
    const melee = powers.find(p => p.name === 'Denying Smite (melee)')!;
    assert.equal(ranged.area.kind, 'ranged');
    assert.ok(melee, powers.map(p => p.name).join(', '));
    assert.equal(melee.area.kind, 'melee');
    assert.equal(melee.attack?.kind, 'melee');
    assert.equal(melee.id, `${ranged.id}:melee`);
    assert.ok(ranged.variantGroup && ranged.variantGroup === melee.variantGroup, 'one power between the two');
  });
  it("Warlord's Strike (an at-will) gets its melee copy with no shared use", () => {
    const powers = build(true).setup.powers;
    const melee = powers.find(p => p.name === "Warlord's Strike (melee)")!;
    assert.ok(melee);
    assert.equal(melee.variantGroup, undefined);
  });
  it('the sheet line says both versions are seated; without the feat there is no copy', () => {
    const built = build(true);
    assert.ok(built.lines.some(l => /the melee version is seated too, as "Denying Smite \(melee\)"/.test(l.note ?? '')), JSON.stringify(built.lines.filter(l => /Harrowing/.test(l.source))));
    assert.ok(!build(false).setup.powers.some(p => /\(melee\)$/.test(p.name)));
  });
});
