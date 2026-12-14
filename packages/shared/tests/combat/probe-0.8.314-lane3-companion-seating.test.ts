/**
 * 0.8.314, lane 3 — adversarial probes against the companion-seating claims for release 0.8.314.
 *
 * fix-0.8.314-fey-beast-companion.test.ts pins `animalCompanionCardFrom`'s reading of the card (stats,
 * attack, aura, scaling) and confirms `buildHeroSetup` seats the beast in `built.setup.companions`.
 * tests/unit/companion-seating.test.ts pins the `selectedCompanionProviders` (ranger/sentinel) path in
 * isolation.
 *
 * This file goes three places neither reaches:
 *   1. The companion actually appearing in a RUNNING encounter (createEncounter folds `PcSetup.companions`
 *      into the combatant table — packages/shared/src/combat/setup.ts:497-501), following its owner while
 *      exploring (`followOwnerSpots`/`bringCompanionsAlong`), and acting on the owner's turn (its budget is
 *      the owner's, via `normalActionPayer`).
 *   2. A hero with NO companion card seating nothing extra — including near-miss card shapes (a Familiar
 *      marker, a "Summoned Creature" block) that a looser reader might mistake for a companion.
 *   3. A ranger beast that has BOTH a `selectedCompanionProviders` entry and a legacy stat-block card on
 *      its sheet seating exactly once — the two paths are meant to be mutually exclusive
 *      (heroSetup.ts:1705, 1714 both gate on `sources.companionProviders`).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { animalCompanionCardFrom, buildHeroSetup, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import type { SelectedCompanionProvider, CompanionSourceFields } from '../../../client/src/utils/companionProviders.js';
import type { AbilityKey } from '../../src/combat/types.js';
import { arena, encounter, monster, runner } from './harness.js';

const ABILITIES: Record<AbilityKey, number> = { str: 12, con: 14, dex: 18, int: 10, wis: 16, cha: 14 };

/** ID_TIV_FEY_BEAST_COMPANION-1-2, "Trained Blink Dog" — verbatim from prod (see the fix test). */
const BLINK_DOG: Record<string, string> = {
  'Skills': 'See Below:\rStr 14 * Dex 20 * Wis 14\rCon 17 * Int 2 * Cha 6',
  'Defenses': 'AC 16; Fortitude 14, Reflex 14, Will 14',
  'Hit Points': '(your bloodied value)',
  'Statistics': 'Medium Fey Beast, Low-light vision, Speed: 7\rInitiative (equal to yours); Senses Perception (equal to yours + 2)',
  'Power Usage': 'At-Will',
  'Blinking Bite': '(At-Will * Teleportation) Standard Action.\rAttack: Melee 1 (one creature); your level + 5 vs. AC\rHit: 1d8 + one-half your level damage, and the blink dog teleports up to 2 squares.',
  'Animal Companion': 'Trained Blink Dog - Fey Beast Companion',
};

const stamp: HeroStamp = {
  maxHp: 42, surgesPerDay: 8, surgeValue: 10, speed: 6,
  abilities: ABILITIES, defenses: { ac: 18, fortitude: 15, reflex: 18, will: 15 },
  attackRiders: [], proficiencies: [],
};

function heroWithFeyBeast(pos = { x: 3, y: 4, elev: 0 }) {
  return buildHeroSetup(
    {
      name: 'Kaevaris', level: 3, className: 'Avenger',
      payload: {
        version: 3, level: 3, selectedEquipment: [],
        selectedPowers: { 'theme:0': { id: 'pw-blink', name: 'Trained Blink Dog', internalId: 'ID_TIV_FEY_BEAST_COMPANION-1-2' } },
      },
    },
    stamp,
    new Map([['pw-blink', { fields: BLINK_DOG }]]),
    { id: 'hero', characterId: 'h', ownerUid: 'u', pos, controller: 'host' as const },
    { features: [], items: [] },
  );
}

describe('a card-seated companion in a RUNNING encounter (0.8.314 lane 3)', () => {
  it('exists as a real combatant at combat start, owned by the hero', () => {
    const built = heroWithFeyBeast();
    const companion = built.setup.companions?.[0];
    assert.ok(companion, `not seated — ${built.lines.map(l => l.text).join(' | ')}`);
    const r = runner(encounter({ combatants: [built.setup, monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 })] }));
    r.start();
    const seated = r.state.combatants[companion!.id];
    assert.ok(seated, `companion id ${companion!.id} never made it into the running encounter`);
    assert.equal(seated.ownerId, 'hero');
    assert.equal(seated.companion?.acts, 'ownersTurn');
    assert.equal(seated.side, 'party');
  });

  it('follows its owner while exploring, once it falls more than 2 squares behind', () => {
    const built = heroWithFeyBeast({ x: 3, y: 4, elev: 0 });
    const companion = built.setup.companions![0];
    // No monster in this scenario: an open arena with nothing to alert would still convert the
    // exploration move to combat on contact (pausable movement) the moment the party sees anything,
    // which is not what this probe is about — only whether the companion keeps up while exploring.
    const r = runner(encounter({
      battlefield: arena(20, 20),
      combatants: [built.setup],
      options: { exploration: true },
    }));
    r.start();
    assert.equal(r.state.phase, 'exploration');
    const before = { ...r.state.combatants[companion.id].pos };
    // A long straight walk, far past the 2-square keep-up leash.
    const path = Array.from({ length: 8 }, (_, i) => ({ x: 3 + i + 1, y: 4, elev: 0 }));
    r.do({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    const after = r.state.combatants[companion.id].pos;
    const owner = r.state.combatants['hero'].pos;
    assert.notDeepEqual(after, before, 'the companion never moved at all');
    const dist = Math.max(Math.abs(after.x - owner.x), Math.abs(after.y - owner.y));
    assert.ok(dist <= 2, `the companion should have kept up; it is ${dist} squares from its owner`);
  });

  it('acts on the owner\'s turn, paid from the owner\'s own action budget', () => {
    const built = heroWithFeyBeast();
    const companion = built.setup.companions![0];
    const r = runner(encounter({ combatants: [
      built.setup,
      monster('orc', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'hero', 'the companion never gets its own initiative slot');
    r.d20(19);
    const before = r.at('hero').actions.standard;
    // The companion's own basic attack, commanded from the owner's turn.
    const power = r.at(companion.id).powers[0];
    assert.ok(power, 'the companion carries its printed attack');
    const leg = r.check({ type: 'Attack', actorId: companion.id, powerId: power.def.id, targetIds: ['orc'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    r.do({ type: 'Attack', actorId: companion.id, powerId: power.def.id, targetIds: ['orc'] });
    // THEN — the OWNER's standard action paid for it, not a phantom budget of the companion's own.
    assert.equal(r.at('hero').actions.standard, before - 1);
  });
});

describe('a hero WITHOUT a companion card seats nothing extra (0.8.314 lane 3)', () => {
  it('an ordinary attack card is not read as a companion', () => {
    assert.equal(animalCompanionCardFrom({ Hit: '2[W] + Strength modifier damage.' }, 'Cleave', { id: 'hero', controller: 'host', pos: { x: 0, y: 0, elev: 0 }, roomId: null }, 3, 21), null);
  });

  it('a Familiar-marker card (not "Animal Companion") does not seat, even with a full stat block beside it', () => {
    const familiarFields: Record<string, string> = {
      'Familiar': 'Raven Familiar',
      'Hit Points': '1',
      'Defenses': 'AC 14; Fortitude 10, Reflex 14, Will 12',
      'Statistics': 'Tiny Fey Beast, Speed: 2, fly 6',
      'Skills': 'Str 4 * Dex 16 * Wis 12\rCon 8 * Int 2 * Cha 6',
    };
    assert.equal(
      animalCompanionCardFrom(familiarFields, 'Raven', { id: 'hero', controller: 'host', pos: { x: 0, y: 0, elev: 0 }, roomId: null }, 3, 21),
      null,
      'a "Familiar" field is not the "Animal Companion" marker the reader keys on',
    );
  });

  it('a "Summoned Creature" stat block (a wizard\'s conjuration, not a companion) does not seat', () => {
    const summonFields: Record<string, string> = {
      'Summoned Creature': 'Spectral Ram',
      'Hit Points': '1',
      'Defenses': 'AC 15; Fortitude 13, Reflex 13, Will 13',
      'Statistics': 'Medium Conjured Creature, Speed: 8',
    };
    assert.equal(
      animalCompanionCardFrom(summonFields, 'Conjure Spectral Ram', { id: 'hero', controller: 'host', pos: { x: 0, y: 0, elev: 0 }, roomId: null }, 3, 21),
      null,
      'a summon shaped like a stat block is still not an "Animal Companion" card',
    );
  });

  it('buildHeroSetup with only an ordinary power on the sheet seats no companions at all', () => {
    const built = buildHeroSetup(
      {
        name: 'Plain Fighter', level: 3, className: 'Fighter',
        payload: {
          version: 3, level: 3, selectedEquipment: [],
          selectedPowers: { 'at-will:0': { id: 'pw-cleave', name: 'Cleave', internalId: 'ID_SOME_CLEAVE' } },
        },
      },
      stamp,
      new Map([['pw-cleave', { fields: { Hit: '2[W] + Strength modifier damage.' } }]]),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [] },
    );
    assert.deepEqual(built.setup.companions ?? [], []);
  });
});

describe('a ranger beast companion seats exactly once — never twice from the two paths (0.8.314 lane 3)', () => {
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
  const beastProvider: SelectedCompanionProvider = {
    selectionKey: 'Companion:ID_FMP_CLASS_FEATURE_1030',
    companionId: 'ID_FMP_COMPANION_8',
    providerFeatureId: 'ID_FMP_CLASS_FEATURE_1030',
    family: 'ranger-beast',
  };
  /** A legacy "<Name> <N>th Level" stat-block card for the SAME wolf, the shape `beastCompanionFrom` reads. */
  const WOLF_CARD_FIELDS: Record<string, string> = {
    Companion: 'Wolf 3rd Level',
    'Hit Points': '38',
    Defenses: 'AC 17; Fortitude 15, Reflex 15, Will 14',
    Statistics: 'Medium natural beast, Speed: 7',
    Strength: '17', Constitution: '17', Dexterity: '17', Intelligence: '6', Wisdom: '15', Charisma: '6',
    Attack: "Beast's attack bonus vs. AC",
  };

  it('with both a selected provider and a matching legacy card on the sheet, only the provider seats', () => {
    const built = buildHeroSetup(
      {
        name: 'Rana', level: 3, className: 'Ranger',
        payload: {
          version: 3, level: 3, selectedEquipment: [],
          selectedPowers: { 'class:0': { id: 'pw-wolf-card', name: 'Wolf Companion Card', internalId: 'ID_LEGACY_WOLF_CARD' } },
        },
      },
      stamp,
      new Map([['pw-wolf-card', { fields: WOLF_CARD_FIELDS }]]),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [], companionProviders: [{ provider: beastProvider, source: WOLF }] },
    );
    const companions = built.setup.companions ?? [];
    assert.equal(companions.length, 1, `expected exactly one companion, saw ${companions.length}: ${JSON.stringify(companions.map(c => ({ id: c.id, name: c.name })))}`);
    // …and it is the PROVIDER's creature (name "Wolf", from WOLF.name), not the legacy card's
    // ("Wolf Companion Card"'s own id shape is `${seat.id}-beast`).
    assert.equal(companions[0].name, 'Wolf');
    assert.ok(companions[0].id.includes(':companion:'), `expected a provider-shaped id, saw ${companions[0].id}`);
    assert.ok(!companions.some(c => c.id === 'hero-beast'), 'the legacy card path must not also seat');
  });

  it('with ONLY the provider (no matching card), it still seats exactly once', () => {
    const built = buildHeroSetup(
      { name: 'Rana', level: 3, className: 'Ranger', payload: { version: 3, level: 3, selectedEquipment: [] } },
      stamp, new Map(),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [], companionProviders: [{ provider: beastProvider, source: WOLF }] },
    );
    assert.equal((built.setup.companions ?? []).length, 1);
  });
});
