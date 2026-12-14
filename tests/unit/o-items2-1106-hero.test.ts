/**
 * 0.8.353 (lane O-ITEMS2) — the hero's Start: (1) Diamond Wand when the hero ALSO chose Spike Wire as its own power — the
 * own card keeps its encounter usage and the wand's daily is a second card (0.8.351 left the wand's card noted); (2) the
 * race's Vision field becomes the hero's vision (plan decision 11). Production text read 2026-11-06
 * (ID_FMP_MAGIC_ITEM_5798 Diamond Wand +1, ID_FMP_POWER_4200 Spike Wire, ID_FMP_RACE_2 Dwarf "Vision: Low-light").
 *
 * Run: node --import tsx --test tests/unit/o-items2-1106-hero.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, raceVision, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const stamp: HeroStamp = {
  maxHp: 31, surgesPerDay: 8, surgeValue: 7, speed: 6,
  abilities: { Str: 10, Con: 14, Dex: 12, Int: 18, Wis: 14, Cha: 10 },
  trainedSkills: ['Arcana'], initiative: 1,
  grantedPowers: [{ id: 'ID_FMP_POWER_4200', name: 'Spike Wire' }],
  defenses: { ac: 16, fortitude: 13, reflex: 15, will: 14 }, savingThrowBonus: 0, skillMods: {}, attackRiders: [],
};
const details = new Map([
  ['ID_FMP_POWER_4200', { fields: { 'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', Keywords: 'Arcane, Force, Implement', Target: 'One creature',
    Attack: 'Intelligence vs. Fortitude', Hit: '1d8 + Intelligence modifier force damage. Until the end of your next turn, any attack deals extra damage to the target equal to your Wisdom modifier.' } }],
]);
const sources = { features: [], items: [
  { id: 'eq-w', name: 'Diamond Wand +1', slot: 'offHand', enhancement: 1, category: 'item', hasBuilderRules: true, fields: {
    Power: "Power (Daily): Standard. As the artificer's spike wire power (EBERRON Player's Guide, page 48), which is reproduced below.",
    Critical: '+1d6 damage per plus', 'Granted Powers': 'ID_FMP_POWER_4200(Daily)', Enhancement: '+1 attack rolls and damage rolls',
    Property: 'When you hit an enemy with an arcane force power using this wand, the next attack that hits that enemy deals 1 extra force damage.' } },
], vision: 'lowLight' as const };

describe('Diamond Wand beside the hero\'s own Spike Wire', () => {
  const payload = { version: 3, level: 4, selectedFeats: {},
    selectedPowers: { 'enc-1': { id: 'ID_FMP_POWER_4200', name: 'Spike Wire', internalId: 'ID_FMP_POWER_4200' } },
    selectedEquipment: [{ id: 'eq-w', name: 'Diamond Wand +1', equippedSlot: 'offHand', internalId: 'ID_FMP_MAGIC_ITEM_5798' }], trainedSkills: ['Arcana'] };
  const seat = { id: 'tok-art', characterId: 'char-a', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const built = buildHeroSetup({ name: 'Ada', level: 4, className: 'Artificer', payload }, stamp, details, seat, sources as never);
  const wire = built.setup.powers.filter(p => /spike wire/i.test(p.name));

  it('two cards: the own Spike Wire at its encounter usage, the wand\'s copy at the item daily usage under its own id', () => {
    assert.equal(wire.length, 2, built.setup.powers.map(p => `${p.name}:${p.id}`).join(', '));
    const own = wire.find(p => p.name === 'Spike Wire')!;
    const wand = wire.find(p => p.name === 'Spike Wire (Diamond Wand +1)')!;
    assert.ok(own && wand, wire.map(p => p.name).join(', '));
    assert.equal(own.usage.kind, 'encounter');
    assert.deepEqual(wand.usage, { kind: 'itemDaily' });
    assert.notEqual(own.id, wand.id);
    assert.equal(wand.fromItem, 'Diamond Wand +1');
    assert.ok(!built.setup.powers.some(p => /Diamond Wand \+1 \(power\)/.test(p.name)), 'the empty item card is gone');
  });

  it('the wand\'s power line is no longer noted', () => {
    assert.ok(!built.lines.some(l => l.source === 'Diamond Wand +1' && l.verdict === 'noted' && /reproduced below/i.test(`${l.text} ${l.note ?? ''}`)));
  });

  it('the race\'s vision rides into the setup', () => {
    assert.equal(built.setup.vision, 'lowLight');
  });
});

describe('raceVision: the Vision field of the race (or racial variant) root', () => {
  const bundle = [
    { internalId: 'ID_FMP_RACE_2', name: 'Dwarf', elementType: 'Race', specifics: { Size: 'Medium', Vision: 'Low-light' } },
    { internalId: 'ID_FMP_RACE_16', name: 'Drow', elementType: 'Race', specifics: { Size: 'Medium', Vision: 'Darkvision' } },
    { internalId: 'ID_FMP_RACE_1', name: 'Human', elementType: 'Race', specifics: { Size: 'Medium', Vision: 'Normal' } },
  ];
  it('Low-light → lowLight; Darkvision → darkvision; Normal → none', () => {
    assert.equal(raceVision(bundle as never, ['ID_FMP_RACE_2']), 'lowLight');
    assert.equal(raceVision(bundle as never, ['ID_FMP_RACE_16']), 'darkvision');
    assert.equal(raceVision(bundle as never, ['ID_FMP_RACE_1']), undefined);
  });
});
