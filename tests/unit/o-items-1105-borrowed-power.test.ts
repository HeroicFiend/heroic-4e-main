/**
 * 0.8.351 (lane O-ITEMS — Diamond Wand's power, owed since 0.8.349). "Power (Daily): Standard. As the artificer's spike wire
 * power (EBERRON Player's Guide, page 48), which is reproduced below." with "Granted Powers: ID_FMP_POWER_4200(Daily)": the
 * grant graph seats Spike Wire at its OWN usage (encounter) beside an item card that did nothing. The seat now plays the
 * granted card as the wand's daily. Production text read 2026-11-05 (ID_FMP_MAGIC_ITEM_5798, ID_FMP_POWER_4200).
 *
 * Run: node --import tsx --test tests/unit/o-items-1105-borrowed-power.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const stamp: HeroStamp = {
  maxHp: 31, surgesPerDay: 8, surgeValue: 7, speed: 6,
  abilities: { Str: 10, Con: 14, Dex: 12, Int: 18, Wis: 14, Cha: 10 },
  trainedSkills: ['Arcana'], initiative: 1,
  grantedPowers: [{ id: 'ID_FMP_POWER_4200', name: 'Spike Wire' }],
  defenses: { ac: 16, fortitude: 13, reflex: 15, will: 14 }, savingThrowBonus: 0, skillMods: {}, attackRiders: [],
};
const payload = { version: 3, level: 4, selectedPowers: {}, selectedFeats: {},
  selectedEquipment: [{ id: 'eq-w', name: 'Diamond Wand +1', equippedSlot: 'offHand', internalId: 'ID_FMP_MAGIC_ITEM_5798' }], trainedSkills: ['Arcana'] };
const details = new Map([
  ['ID_FMP_POWER_4200', { fields: { 'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', Keywords: 'Arcane, Force, Implement', Target: 'One creature',
    Attack: 'Intelligence vs. Fortitude', Hit: '1d8 + Intelligence modifier force damage. Until the end of your next turn, any attack deals extra damage to the target equal to your Wisdom modifier.' } }],
]);
const sources = { features: [], items: [
  { id: 'eq-w', name: 'Diamond Wand +1', slot: 'offHand', enhancement: 1, category: 'item', hasBuilderRules: true, fields: {
    Power: "Power (Daily): Standard. As the artificer's spike wire power (EBERRON Player's Guide, page 48), which is reproduced below.",
    Critical: '+1d6 damage per plus', 'Granted Powers': 'ID_FMP_POWER_4200(Daily)', Enhancement: '+1 attack rolls and damage rolls',
    Property: 'When you hit an enemy with an arcane force power using this wand, the next attack that hits that enemy deals 1 extra force damage.' } },
] };

describe('Diamond Wand: the granted Spike Wire is the wand\'s daily', () => {
  const seat = { id: 'tok-art', characterId: 'char-a', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const built = buildHeroSetup({ name: 'Ada', level: 4, className: 'Artificer', payload }, stamp, details, seat, sources as never);

  it('one Spike Wire card, at the item daily usage, named for the wand; no empty item card', () => {
    const wire = built.setup.powers.filter(p => /spike wire/i.test(p.name));
    assert.equal(wire.length, 1, built.setup.powers.map(p => p.name).join(', '));
    assert.equal(wire[0].name, 'Spike Wire (Diamond Wand +1)');
    assert.deepEqual(wire[0].usage, { kind: 'itemDaily' });
    assert.ok(!built.setup.powers.some(p => /Diamond Wand \+1 \(power\)/.test(p.name)), 'the wand\'s own empty card is gone');
  });

  it('the wand\'s power line is no longer said to be by hand', () => {
    assert.ok(!built.lines.some(l => l.source === 'Diamond Wand +1' && l.verdict === 'noted' && /reproduced below/i.test(`${l.text} ${l.note ?? ''}`)), JSON.stringify(built.lines.filter(l => l.source === 'Diamond Wand +1')));
  });
});
