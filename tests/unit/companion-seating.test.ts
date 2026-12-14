/**
 * Companion seating across the level ladder (GAP-2, tracker
 * zV0zQJ0kRwL2Y9BovH42 — "did not start with either my Ranger companion or my
 * Sentinel companion, of which all my powers center around").
 *
 * The report was filed at adventurer level 3, where both companions DID seat.
 * Rebuilding the same family higher showed the loss is level-dependent: the
 * beast went at 10 and the Sentinel animal at 14. Two refusals caused it, and
 * both refused the whole creature over a detail:
 *
 *   1. `deriveCompanionSetupFields` demanded that every discretionary ability
 *      increase the beast earns (levels 4, 8, 14, 18, 24, 28) be attributed to
 *      it — but the save-time stamp deliberately omits `abilityIncreases`, so
 *      no beast above level 3 could ever satisfy it.
 *   2. The Sentinel Bear was refused outright from 13th level because its two
 *      printings of the tier damage bonus disagree (+3/+5 against +2/+4).
 *
 * Both are now derivations that fall short, not refusals: the creature seats
 * and the shortfall is stated beside it, named.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  companionAbilityIncreasesFrom,
  companionAbilityIncreaseLevels,
  deriveCompanionSetupFields,
  type CompanionSourceFields,
  type SelectedCompanionProvider,
} from '../../packages/client/src/utils/companionProviders.ts';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

/** The retained Wolf row (ID_FMP_COMPANION_8), field for field. */
const WOLF: CompanionSourceFields = {
  internalId: 'ID_FMP_COMPANION_8',
  name: 'Wolf',
  fields: {
    Size: 'Medium', Speed: '7', Attack: 'Bite', Damage: '1d8',
    Strength: '14', Constitution: '14', Dexterity: '14', Intelligence: '6', Wisdom: '14', Charisma: '6',
    'Armor Class': '14', 'Fortitude Defense': '12', 'Reflex Defense': '12', 'Will Defense': '13',
    'Attack Bonus': '4', 'Ability Score': 'Strength',
    'Hit Points at 1st Level': '14', 'Hit Points per Level Gained': '8',
  },
};

/** The retained Bear Companion row (ID_WOG_COMPANION_2). */
const BEAR: CompanionSourceFields = {
  internalId: 'ID_WOG_COMPANION_2',
  name: 'Bear Companion',
  fields: {
    Size: 'Medium', Speed: '6', Attack: 'Claw', Damage: '1d12',
    Strength: '20', Constitution: '17', Dexterity: '12', Intelligence: '2', Wisdom: '16', Charisma: '6',
    'Armor Class': '13', 'Fortitude Defense': '15', 'Reflex Defense': '11', 'Will Defense': '15',
    'Attack Bonus': '5', 'Ability Score': 'your Wisdom + your Constitution',
    Power: 'Guardian Companion (Aura 1): Allies gain a +2 power bonus to all defenses while in aura.',
  },
};

const beastProvider = (increases?: Partial<Record<'Str' | 'Con' | 'Dex' | 'Int' | 'Wis' | 'Cha', number>>): SelectedCompanionProvider => ({
  selectionKey: 'Companion:ID_FMP_CLASS_FEATURE_1030',
  companionId: 'ID_FMP_COMPANION_8',
  providerFeatureId: 'ID_FMP_CLASS_FEATURE_2448',   // hybrid Beast Mastery: -1 attacks/defenses
  family: 'ranger-beast',
  ...(increases ? { abilityIncreases: increases } : {}),
});

const animalProvider = (bloodied: number): SelectedCompanionProvider => ({
  selectionKey: 'Companion:ID_WOG_SENTINEL_CLASS_FEATURE_2B',
  companionId: 'ID_WOG_COMPANION_2',
  providerFeatureId: 'ID_WOG_SENTINEL_CLASS_FEATURE_2',
  family: 'sentinel-animal',
  hpDependency: { sourceId: 'ID_WOG_SENTINEL_CLASS_FEATURE_2', stat: 'Pet Hit Points', value: bloodied },
});

/** The character's own "Companion Ability Increase (Level N)" picks. */
function choicesThrough(level: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of companionAbilityIncreaseLevels(level)) {
    out[`Companion Ability Increase (Level ${l}):ID_FMP_CLASS_FEATURE_1030:0`] = 'Str';
    out[`Companion Ability Increase (Level ${l}):ID_FMP_CLASS_FEATURE_1030:1`] = 'Con';
  }
  return out;
}

describe('companion ability-increase attribution', () => {
  it('reads the build’s own picks, by the provider’s own source id', () => {
    const at14 = companionAbilityIncreasesFrom(choicesThrough(14), beastProvider(), 14);
    assert.deepEqual(at14.increases, { Str: 3, Con: 3 });      // levels 4, 8, 14
    assert.deepEqual(at14.attributed, [4, 8, 14]);
    assert.deepEqual(at14.missing, []);
  });

  it('reports which earned levels it could NOT attribute', () => {
    const partial = companionAbilityIncreasesFrom(
      { 'Companion Ability Increase (Level 4):ID_FMP_CLASS_FEATURE_1030:0': 'Str' }, beastProvider(), 14);
    assert.deepEqual(partial.increases, { Str: 1 });
    assert.deepEqual(partial.missing, [8, 14]);
  });

  it('ignores another provider’s picks', () => {
    const other = companionAbilityIncreasesFrom(
      { 'Companion Ability Increase (Level 4):ID_SOME_OTHER_FEATURE:0': 'Str' }, beastProvider(), 10);
    assert.deepEqual(other.increases, {});
    assert.deepEqual(other.missing, [4, 8]);
  });
});

describe('a beast companion seats at every level it exists at', () => {
  // Levels 3 (the level the report used), 10 and 14 (where the loss showed),
  // and 22 (past the +1-to-everything bands at 11 and 21).
  for (const [level, str, atk] of [[3, 14, 4], [10, 16, 4], [14, 18, 4], [22, 20, 4]] as const) {
    it(`level ${level}: hit points, defenses and attack scale with the level`, () => {
      const out = deriveCompanionSetupFields(beastProvider(companionAbilityIncreasesFrom(choicesThrough(level), beastProvider(), level).increases), WOLF, level);
      assert.equal(out.status, 'resolved', out.status === 'unresolved' ? out.reasons.join(' ') : '');
      if (out.status !== 'resolved') return;
      assert.deepEqual(out.notes, [], 'a fully attributed beast has nothing left to note');
      assert.equal(out.value.maxHp, 14 + 8 * level);
      assert.equal(out.value.defenses.ac, 14 + level - 1, 'hybrid Beast Mastery takes -1 to defenses');
      assert.equal(out.value.basicAttack.attackBonus, atk + level - 1);
      assert.equal(out.value.abilities.Str, str);
      assert.equal(out.value.basicAttack.damage.bonus, Math.floor((str - 10) / 2));
    });
  }

  it('an unattributed increase costs the ability points, never the creature', () => {
    const out = deriveCompanionSetupFields(beastProvider(), WOLF, 14);
    assert.equal(out.status, 'resolved', 'the creature must still be seated');
    if (out.status !== 'resolved') return;
    assert.equal(out.value.abilities.Str, 14 + 1, 'only the level-11 all-abilities bump applies');
    assert.equal(out.notes.length, 1);
    assert.match(out.notes[0], /0 of 6 earned points attributed/);
  });

  it('an OVER-attributed increase is still refused — malformed data is not a shortfall', () => {
    const out = deriveCompanionSetupFields(beastProvider({ Str: 4, Con: 4 }), WOLF, 10);
    assert.equal(out.status, 'unresolved');
  });
});

describe('a sentinel animal seats at every level it exists at', () => {
  for (const [level, bloodied] of [[3, 15], [10, 37], [14, 50], [22, 78]] as const) {
    it(`level ${level}: the owner’s bloodied value is its hit point total`, () => {
      const out = deriveCompanionSetupFields(animalProvider(bloodied), BEAR, level, { bloodiedValue: bloodied, Wis: 18, Con: 14 });
      assert.equal(out.status, 'resolved', out.status === 'unresolved' ? out.reasons.join(' ') : '');
      if (out.status !== 'resolved') return;
      assert.equal(out.value.maxHp, bloodied);
      assert.equal(out.value.basicAttack.attackBonus, 5 + level, 'no hybrid penalty on the Sentinel animal');
      // Wis 18 (+4) + Con 14 (+2) + the tier bonus the imported row carries.
      assert.equal(out.value.basicAttack.damage.bonus, 4 + 2 + (level >= 23 ? 4 : level >= 13 ? 2 : 0));
      assert.deepEqual(out.notes, [], 'the Bear’s ladder is printed on its own power card — nothing is left uncertain');
    });
  }

  it('the tier damage bonus is the one the Bear’s own power card prints, with nothing left to warn about', () => {
    // ID_WOG_ANIMAL_ATTACK_2: "Increase damage to 1d12 + 2 + … at 13th level.
    // Increase damage to 2d12 + 4 + … at 23rd level." pass69 adjudication: the
    // old "+3/+5 versus +2/+4" note had no second printing behind it.
    const owner = { bloodiedValue: 50, Wis: 18, Con: 14 };
    const at12 = deriveCompanionSetupFields(animalProvider(50), BEAR, 12, owner);
    const at14 = deriveCompanionSetupFields(animalProvider(50), BEAR, 14, owner);
    const at23 = deriveCompanionSetupFields(animalProvider(50), BEAR, 23, owner);
    assert.equal(at12.status, 'resolved'); assert.equal(at14.status, 'resolved'); assert.equal(at23.status, 'resolved');
    if (at12.status !== 'resolved' || at14.status !== 'resolved' || at23.status !== 'resolved') return;
    assert.equal(at12.value.basicAttack.damage.bonus, 4 + 2 + 0, 'below 13th: Wis + Con only');
    assert.equal(at14.value.basicAttack.damage.bonus, 4 + 2 + 2, 'from 13th: +2');
    assert.equal(at23.value.basicAttack.damage.bonus, 4 + 2 + 4, 'from 23rd: +4');
    assert.equal(at23.value.basicAttack.damage.count, 2, 'and the die doubles to 2d12');
    assert.deepEqual(at14.notes, [], 'no warning: the ladder is printed');
  });

  it('a wrong Pet Hit Points dependency is still refused', () => {
    const out = deriveCompanionSetupFields(animalProvider(49), BEAR, 14, { bloodiedValue: 50, Wis: 18, Con: 14 });
    assert.equal(out.status, 'unresolved');
  });
});

describe('Hero Setup never drops a companion silently', () => {
  const stamp: HeroStamp = {
    maxHp: 100, surgesPerDay: 9, surgeValue: 25, speed: 6,
    abilities: { Str: 12, Con: 14, Dex: 20, Int: 10, Wis: 18, Cha: 10 },
    defenses: { ac: 24, fortitude: 20, reflex: 24, will: 22 },
    proficiencies: [],
  };
  const seat = { id: 'tok-1', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
  const build = (companionProviders: NonNullable<Parameters<typeof buildHeroSetup>[4]>['companionProviders']) => buildHeroSetup(
    { name: 'Hybrid', level: 14, className: 'Hybrid', payload: { version: 3, level: 14, selectedEquipment: [] } },
    stamp, new Map(), seat, { features: [], items: [], companionProviders });

  it('seats both providers and names each one in its own lines', () => {
    const built = build([
      { provider: beastProvider(companionAbilityIncreasesFrom(choicesThrough(14), beastProvider(), 14).increases), source: WOLF },
      { provider: animalProvider(50), source: BEAR },
    ]);
    assert.deepEqual((built.setup.companions ?? []).map(c => c.name).sort(), ['Bear Companion', 'Wolf']);
    assert.ok(built.notAutomated.some(n => n.text.startsWith('Wolf: ')), 'the beast’s lines name it');
    assert.ok(built.notAutomated.some(n => n.text.startsWith('Bear Companion: ')), 'the animal’s lines name it');
  });

  it('a companion that genuinely cannot be read is refused BY NAME, with the reason', () => {
    const broken: CompanionSourceFields = { ...WOLF, fields: { ...WOLF.fields, 'Armor Class': '', Damage: 'a bite' } };
    const built = build([{ provider: beastProvider({ Str: 3, Con: 3 }), source: broken }]);
    assert.deepEqual(built.setup.companions ?? [], [], 'an unreadable row seats nothing');
    const refusal = built.notAutomated.filter(n => /^Wolf: not seated at level 14/.test(n.text));
    assert.equal(refusal.length, 1, `expected one named refusal, saw ${JSON.stringify(built.notAutomated.map(n => n.text))}`);
    assert.match(refusal[0].text, /defense, speed or basic attack source is missing/);
    assert.equal(refusal[0].family, 'companion');
  });

  it('a provider whose source never arrived is refused BY ID, not in silence', () => {
    const built = build([{ provider: beastProvider({ Str: 3, Con: 3 }), source: null }]);
    assert.deepEqual(built.setup.companions ?? [], []);
    assert.ok(built.notAutomated.some(n => n.text.startsWith('ID_FMP_COMPANION_8: ')),
      `expected the provider id in the line, saw ${JSON.stringify(built.notAutomated.map(n => n.text))}`);
  });
});
