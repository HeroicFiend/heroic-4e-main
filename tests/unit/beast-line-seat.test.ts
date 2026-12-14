/**
 * 0.8.318 (round 3) — a card's " Beast" line reaches the delve keyed to the ranger's own seated beast.
 *
 * "Beast: If your companion is a cat, a spider, or a wolf, the attack deals extra damage equal to your Wisdom modifier."
 * (Enclose the Prey) was neither read nor reported. Hero Setup now hands the compiler the kind of the beast it seated
 * (`PcPowerCtx.beastKind`): a wolf gets the ranger's Wisdom modifier on the attack; a companion the line does not name
 * gets nothing (and owes nothing); a ranger with no beast seated has the line reported whole.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { companionAbilityIncreasesFrom, companionAbilityIncreaseLevels, type CompanionSourceFields, type SelectedCompanionProvider } from '../../packages/client/src/utils/companionProviders.ts';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

/** The retained Wolf row (ID_FMP_COMPANION_8). */
const WOLF: CompanionSourceFields = {
  internalId: 'ID_FMP_COMPANION_8', name: 'Wolf',
  fields: {
    Size: 'Medium', Speed: '7', Attack: 'Bite', Damage: '1d8',
    Strength: '14', Constitution: '14', Dexterity: '14', Intelligence: '6', Wisdom: '14', Charisma: '6',
    'Armor Class': '14', 'Fortitude Defense': '12', 'Reflex Defense': '12', 'Will Defense': '13',
    'Attack Bonus': '4', 'Ability Score': 'Strength', 'Hit Points at 1st Level': '14', 'Hit Points per Level Gained': '8',
  },
};
const provider = (increases?: SelectedCompanionProvider['abilityIncreases']): SelectedCompanionProvider => ({
  selectionKey: 'Companion:ID_FMP_CLASS_FEATURE_1030', companionId: 'ID_FMP_COMPANION_8',
  providerFeatureId: 'ID_FMP_CLASS_FEATURE_1030', family: 'ranger-beast', ...(increases ? { abilityIncreases: increases } : {}),
});
function choicesThrough(level: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of companionAbilityIncreaseLevels(level)) {
    out[`Companion Ability Increase (Level ${l}):ID_FMP_CLASS_FEATURE_1030:0`] = 'Str';
    out[`Companion Ability Increase (Level ${l}):ID_FMP_CLASS_FEATURE_1030:1`] = 'Con';
  }
  return out;
}

const stamp: HeroStamp = {
  maxHp: 100, surgesPerDay: 9, surgeValue: 25, speed: 6,
  abilities: { Str: 16, Con: 14, Dex: 14, Int: 10, Wis: 18, Cha: 10 },
  defenses: { ac: 24, fortitude: 20, reflex: 22, will: 22 },
  proficiencies: [],
};
const payload = {
  version: 3, level: 6,
  selectedPowers: { 'enc-1': { id: 'p-enclose', name: 'Enclose the Prey' } },
  selectedEquipment: [{ id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }],
};
/** Prod: Enclose the Prey (Ranger Attack 1). */
const details = new Map([
  ['p-enclose', { fields: {
    'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon (beast 1)', Keywords: 'Beast, Martial, Weapon',
    Target: 'One creature designated as your quarry', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.',
    ' Beast': 'If your companion is a cat, a spider, or a wolf, the attack deals extra damage equal to your Wisdom modifier.',
    Effect: 'Before the attack, both you and your beast companion can shift 2 squares.', Class: 'Ranger',
  } }],
]);
const seat = { id: 'tok-r', characterId: 'c-r', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const build = (withBeast: boolean) => buildHeroSetup(
  { name: 'Ranger', level: 6, className: 'Ranger', payload }, stamp, details as never, seat,
  { features: [], items: [], ...(withBeast
    ? { companionProviders: [{ provider: provider(companionAbilityIncreasesFrom(choicesThrough(6), provider(), 6).increases), source: WOLF }] }
    : {}) });
const enclose = (b: ReturnType<typeof build>) => b.setup.powers.find(p => p.name === 'Enclose the Prey')!;
const extras = (b: ReturnType<typeof build>) => enclose(b).hit.filter(e => e.kind === 'damage' && e.damage.extra).map(e => (e as { damage: { flat?: number } }).damage.flat);

describe('0.8.318 (round 3) — the " Beast" line at the seat', () => {
  it('a seated wolf: the attack deals the ranger\'s Wisdom modifier (+4) extra, and nothing about the line is noted', () => {
    const b = build(true);
    assert.deepEqual((b.setup.companions ?? []).map(c => c.name), ['Wolf']);
    assert.deepEqual(extras(b), [4]);
    assert.ok(!b.notAutomated.some(n => /^Beast:/.test(n.text)), JSON.stringify(b.notAutomated.map(n => n.text)));
  });

  it('no beast seated: the line is reported whole', () => {
    const b = build(false);
    assert.deepEqual(extras(b), []);
    assert.ok(b.notAutomated.some(n => /^Beast: If your companion is a cat, a spider, or a wolf/.test(n.text)), JSON.stringify(b.notAutomated.map(n => n.text)));
  });
});
