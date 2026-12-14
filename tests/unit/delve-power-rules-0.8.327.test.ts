/**
 * 0.8.327: the delve's seat reads the build's size and damage-retype rules from the save
 * (cachedStats.powerRules — shared/rules/powerRules.ts). Before this the sheet showed Marjam's Dream (5)'s
 * larger aegis burst and Power of Poison's switch (Hs28wVKe8PUgbbCDNss4) and the delve played
 * the printed card. Bucket names are verbatim from migration 078 and Power of Poison's compendium rules.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { exportPowerRules } from '../../packages/shared/src/rules/powerRules.ts';
import type { TypedBonus } from '../../packages/shared/src/rules/types.ts';
import type { Effect, PowerDef } from '../../packages/shared/src/combat/types.ts';

const POISON = 'if you change the damage type to poison';
const b = (source: string, value: number, conditional: string | null = null): TypedBonus => ({ value, type: 'untyped', source, conditional });
const powerRules = exportPowerRules(new Map<string, TypedBonus[]>([
  ['Aegis of Assault,close:size', [b("Marjam's Dream (5)", 1)]],
  ['ID_FMP_FEAT_1455 association:damage', [b('Power of Poison', 2, POISON)]],
  ['divine:damage', [b('Widow of Arach-Tinilith', 0, POISON)]],
]), () => null, id => (id === 'ID_FMP_FEAT_1455' ? ['Overwhelming Strike', 'Enfeebling Strike', 'Grasping Shards', 'Righteous Brand'] : null));

const stamp: HeroStamp = {
  maxHp: 30, surgesPerDay: 8, surgeValue: 7, speed: 5,
  abilities: { Str: 16, Con: 12, Dex: 10, Int: 14, Wis: 16, Cha: 10 },
  trainedSkills: ['Religion'], initiative: 0,
  grantedPowers: [{ id: 'aegis', name: 'Aegis of Assault' }],
  defenses: { ac: 18, fortitude: 14, reflex: 12, will: 15 },
  savingThrowBonus: 0, attackRiders: [],
  powerRules,
};
const payload = {
  version: 3, level: 1,
  selectedPowers: {
    'atwill-1': { id: 'brand', name: 'Righteous Brand' },
    'encounter-1': { id: 'light', name: 'Avenging Light' },
    'daily-1': { id: 'radiance', name: 'Radiant Judgment' },
    'atwill-2': { id: 'missile', name: 'Magic Missile' },
  },
  selectedEquipment: [{ id: 'eq-1', name: 'Mace', equippedSlot: 'mainHand', weaponGroup: 'Mace' }],
  trainedSkills: ['Religion'],
};
const details = new Map([
  ['aegis', { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 2', Keywords: 'Arcane', Target: 'One creature in burst', Effect: 'You mark the target.', Class: 'Swordmage' } }],
  ['brand', { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Divine, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.', Class: 'Cleric' } }],
  ['light', { fields: { 'Power Usage': 'Encounter', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged 10', Keywords: 'Divine, Implement, Radiant', Target: 'One creature', Attack: 'Wisdom vs. Fortitude', Hit: '1d10 + Wisdom modifier radiant damage.', Class: 'Cleric' } }],
  ['radiance', { fields: { 'Power Usage': 'Daily', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged 10', Keywords: 'Divine, Implement, Radiant', Target: 'One creature', Attack: 'Wisdom vs. Will', Hit: '3d8 + Wisdom modifier radiant damage.', Miss: 'Half damage.', Class: 'Cleric' } }],
  ['missile', { fields: { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged 20', Keywords: 'Arcane, Force, Implement', Target: 'One creature', Effect: '2 + Intelligence modifier force damage.', Class: 'Wizard' } }],
]);
const seat = { id: 'tok-hero', characterId: 'char-1', ownerUid: 'u1', pos: { x: 5, y: 5, elev: 0 }, controller: 'host' as const };
const built = buildHeroSetup({ name: 'Ilvara', level: 1, className: 'Cleric', payload }, stamp, details as never, seat, { features: [], items: [] });
const card = (name: string): PowerDef | undefined => built.setup.powers.find(p => p.name === name);
const damageTypes = (p: PowerDef | undefined): string[] => {
  const e = [...(p?.hit ?? []), ...(p?.effect ?? [])].find((x: Effect) => x.kind === 'damage') as (Effect & { kind: 'damage' }) | undefined;
  return e?.damage.type ?? [];
};

describe("Marjam's Dream (5) in the delve", () => {
  it('plays the aegis burst one size larger', () => {
    assert.deepEqual(card('Aegis of Assault')?.area, { kind: 'closeBurst', size: 3 });
  });
});

describe('Power of Poison and the Widow of Arach-Tinilith in the delve', () => {
  it('an associated at-will is offered both ways, the poison card with the switch\'s extra damage', () => {
    const printed = card('Righteous Brand');
    const poison = card('Righteous Brand (Poison)');
    assert.ok(printed && poison, JSON.stringify(built.setup.powers.map(p => p.name)));
    assert.deepEqual(damageTypes(poison), ['poison']);
    assert.ok(poison!.keywords.map(k => k.toLowerCase()).includes('poison'));
    assert.equal(poison!.variantGroup, undefined, 'an at-will is simply offered both ways');
    const extra = built.setup.modifiers.find(m => m.applies === 'damage' && m.source === 'Power of Poison');
    assert.ok(extra, 'the extra damage rides the poison card');
    assert.equal(extra!.value, 2);
    assert.deepEqual(extra!.predicate, { kind: 'keyword', any: ['righteous brand (poison)'] });
  });

  it('a divine encounter and a divine daily get a poison card that is the same power', () => {
    for (const name of ['Avenging Light', 'Radiant Judgment']) {
      const printed = card(name);
      const poison = card(`${name} (Poison)`);
      assert.ok(printed && poison, name);
      assert.deepEqual(damageTypes(printed), ['radiant']);
      assert.deepEqual(damageTypes(poison), ['poison']);
      assert.ok(printed!.variantGroup, `${name} carries a variant group`);
      assert.equal(poison!.variantGroup, printed!.variantGroup);
      assert.deepEqual(poison!.usage, printed!.usage);
    }
    // The Widow's +0 adds no damage modifier.
    assert.equal(built.setup.modifiers.filter(m => m.source === 'Widow of Arach-Tinilith').length, 0);
  });

  it('an arcane card neither rule names is offered once', () => {
    assert.ok(card('Magic Missile'));
    assert.equal(card('Magic Missile (Poison)'), undefined);
  });

  it('a save without the stamp plays the printed cards, as before', () => {
    const old = buildHeroSetup({ name: 'Ilvara', level: 1, className: 'Cleric', payload }, { ...stamp, powerRules: undefined }, details as never, seat, { features: [], items: [] });
    assert.deepEqual(old.setup.powers.find(p => p.name === 'Aegis of Assault')?.area, { kind: 'closeBurst', size: 2 });
    assert.equal(old.setup.powers.some(p => p.name.endsWith('(Poison)')), false);
  });
});
