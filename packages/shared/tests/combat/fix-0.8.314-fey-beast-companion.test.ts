/**
 * 0.8.314 — (ticket EGKysUogBIiqltiAmDmk): "find how to summon my fey beast companion from the feat
 * that allowed me to take a fey beast companion."
 *
 * There was nothing to summon and nothing to find. The Fey Beast Tamer theme's starting feature grants a
 * POWER card whose fields hold the beast's stat block plus one `(Companion)` entry per level — and those
 * `(Companion)` entries carry NO statistics at all (checked against prod: `ID_TIV_FEAT_FEY_BEAST_COMPANION-2-2`
 * has `fields: { "Short Description": "Fey Beast Companion: Blink Dog 1" }` and an empty description). The
 * block is on the card, and the card's marker field is "Animal Companion", which the old reader did not know,
 * with hit points printed as "(your bloodied value)", which it could not parse.
 *
 * The printed rules are the Sentinel animal's word for word — the beast is simply present, commanded with the
 * owner's actions, recalled for a minor and a surge. So it is SEATED, from the delve's start.
 *
 * The fields below are verbatim from prod: `ID_TIV_FEY_BEAST_COMPANION-1-2` ("Trained Blink Dog").
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { animalCompanionCardFrom, buildHeroSetup, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import type { AbilityKey } from '../../src/combat/types.js';

const ABILITIES: Record<AbilityKey, number> = { str: 12, con: 14, dex: 18, int: 10, wis: 16, cha: 14 };

/** ID_TIV_FEY_BEAST_COMPANION-1-2, "Trained Blink Dog" — the prod entry's `fields`, verbatim. */
const BLINK_DOG: Record<string, string> = {
  'Skills': 'See Below:\rStr 14 * Dex 20 * Wis 14\rCon 17 * Int 2 * Cha 6',
  'Defenses': 'AC 16; Fortitude 14, Reflex 14, Will 14',
  'Hit Points': '(your bloodied value)',
  'Statistics': 'Medium Fey Beast, Low-light vision, Speed: 7\rInitiative (equal to yours); Senses Perception (equal to yours + 2)',
  'Power Usage': 'At-Will',
  'Blinking Bite': '(At-Will * Teleportation) Standard Action.\rAttack: Melee 1 (one creature); your level + 5 vs. AC\rHit: 1d8 + one-half your level damage, and the blink dog teleports up to 2 squares.\rLevel 21: 2d8 + one-half your level damage.',
  'Blinking Pack': '(Teleportation * Aura 1)\rThe blink dog or any ally in the aura can use a move action to teleport to another square in the aura.',
  'Animal Companion': 'Trained Blink Dog - Fey Beast Companion',
};

const seat = { id: 'hero', controller: 'host' as const, pos: { x: 3, y: 4, elev: 0 }, roomId: null };

describe('the fey beast companion is seated from the card (0.8.314)', () => {
  it('reads the block: name, size, speed, abilities, defenses and hit points', () => {
    const built = animalCompanionCardFrom(BLINK_DOG, 'Trained Blink Dog', seat, 3, 21);
    assert.ok(built, 'the card seats a companion');
    const c = built!.setup;
    assert.equal(c.name, 'Trained Blink Dog');
    assert.equal(c.size, 'medium');
    assert.equal(c.speed, 7);
    // "(your bloodied value)" — the owner's, not a number the card prints.
    assert.equal(c.maxHp, 21);
    assert.deepEqual(c.abilities, { str: 14, con: 17, dex: 20, int: 2, wis: 14, cha: 6 });
    // The card prints the level-1 line; the compendium's own row says "Add your level to each defense".
    assert.deepEqual(c.defenses, { ac: 18, fort: 16, ref: 16, will: 16 });
    assert.equal(c.ownerId, 'hero');
    assert.equal(c.companion?.acts, 'ownersTurn');
    assert.equal(c.companion?.label, 'Trained Blink Dog');
    // The printed action rules ARE the Sentinel's, so it follows while exploring and is commanded.
    assert.equal(c.companion?.sharedMovement, 'sentinel-animal');
    // "Your companion shares your healing surge total" — none of its own.
    assert.equal(c.surges, 0);
  });

  it('builds the printed attack: "your level + 5 vs. AC", "1d8 + one-half your level damage"', () => {
    const c = animalCompanionCardFrom(BLINK_DOG, 'Trained Blink Dog', seat, 3, 21)!.setup;
    assert.equal(c.powers.length, 1, JSON.stringify(c.powers));
    const p = c.powers[0];
    assert.equal(p.name, 'Blinking Bite');
    assert.equal(p.attack?.bonus, 8, 'level 3 + 5');
    assert.equal(p.attack?.vs, 'ac');
    assert.equal(p.basic, 'melee');
    assert.deepEqual(p.hit?.[0], { kind: 'damage', damage: { dice: '1d8', flat: 1, type: [] } });
  });

  it('scales with the level: the defenses, the bonus and the epic damage line', () => {
    const c = animalCompanionCardFrom(BLINK_DOG, 'Trained Blink Dog', seat, 21, 60)!.setup;
    assert.deepEqual(c.defenses, { ac: 36, fort: 34, ref: 34, will: 34 });
    assert.equal(c.powers[0].attack?.bonus, 26);
    assert.deepEqual(c.powers[0].hit?.[0], { kind: 'damage', damage: { dice: '2d8', flat: 10, type: [] } });
    assert.equal(c.maxHp, 60);
  });

  it('the printed aura reaches the aura machinery in the card\'s own dialect', () => {
    const built = animalCompanionCardFrom(BLINK_DOG, 'Trained Blink Dog', seat, 3, 21)!;
    // "(Teleportation * Aura 1)\r<sentence>" is normalised to the "<Label> (Aura N): <sentence>" the
    // printed-benefit grammar reads.
    assert.match(built.printed['Blinking Pack'], /^Blinking Pack \(Aura 1\): The blink dog/);
  });

  it('the attack FORM is read, never assumed: a ranged card is not seated as a melee swing', () => {
    const ranged = { ...BLINK_DOG, 'Blinking Bite': '(At-Will) Standard Action.\rAttack: Ranged 10 (one creature); your level + 4 vs. Reflex\rHit: 1d6 + one-half your level damage.' };
    const p = animalCompanionCardFrom(ranged, 'Trained Blink Dog', seat, 5, 21)!.setup.powers[0];
    assert.deepEqual(p.area, { kind: 'ranged', range: 10 });
    assert.equal(p.attack?.kind, 'ranged');
    assert.equal(p.attack?.vs, 'ref');
    // A ranged card is not a melee BASIC attack: marking it one would offer it for OAs and charges.
    assert.equal(p.basic, undefined);
  });

  it('a close blast keeps its own shape', () => {
    const blast = { ...BLINK_DOG, 'Blinking Bite': '(At-Will) Standard Action.\rAttack: Close blast 3 (each creature in blast); your level + 3 vs. Fortitude\rHit: 1d6 + one-half your level damage.' };
    const p = animalCompanionCardFrom(blast, 'Trained Blink Dog', seat, 5, 21)!.setup.powers[0];
    assert.deepEqual(p.area, { kind: 'closeBlast', size: 3 });
    assert.equal(p.attack?.kind, 'close');
    assert.equal(p.targets?.count, 'each');
  });

  it('an attack form the grammar does not read seats NO attack, and says so', () => {
    const odd = { ...BLINK_DOG, 'Blinking Bite': '(At-Will) Standard Action.\rAttack: Area burst 2 within 20 (each enemy); your level + 5 vs. AC\rHit: 1d8 damage.' };
    const built = animalCompanionCardFrom(odd, 'Trained Blink Dog', seat, 5, 21)!;
    assert.deepEqual(built.setup.powers, [], 'nothing invented');
    assert.ok(built.notes.some(n => /attack form the grammar does not read/.test(n)), built.notes.join(' | '));
  });

  it('a defense the card does not print is named, not invented quietly', () => {
    const thin = { ...BLINK_DOG, 'Defenses': 'AC 16' };
    const built = animalCompanionCardFrom(thin, 'Trained Blink Dog', seat, 1, 21)!;
    assert.equal(built.setup.defenses.ac, 16);
    assert.equal(built.setup.defenses.fort, 10);
    for (const w of ['Fortitude', 'Reflex', 'Will']) {
      assert.ok(built.notes.some(n => n.includes(`prints no ${w}`)), `${w}: ${built.notes.join(' | ')}`);
    }
  });

  it('a card that carries "Add your level to each defense" takes the whole level', () => {
    // The compendium's own row for this family prints the BASE with that instruction; the TIV cards print
    // the level-1 line without it. Both readings land on the same number at the same level.
    const official = { ...BLINK_DOG, 'Defenses': 'Defenses (Add your level to each defense) AC 15, Fortitude 13, Reflex 13, Will 13' };
    const built = animalCompanionCardFrom(official, 'Trained Blink Dog', seat, 3, 21)!;
    assert.deepEqual(built.setup.defenses, { ac: 18, fort: 16, ref: 16, will: 16 });
    assert.equal(built.notes.some(n => /does not say how they rise/.test(n)), false, 'it does say: no note');
  });

  it('two such cards on one sheet get two creature ids', () => {
    const a = animalCompanionCardFrom(BLINK_DOG, 'Trained Blink Dog', seat, 3, 21, 'pw-dog')!.setup;
    const b = animalCompanionCardFrom({ ...BLINK_DOG, 'Animal Companion': 'Unicorn Destrier - Companion' }, 'Unicorn Destrier', seat, 3, 21, 'pw-horse')!.setup;
    assert.notEqual(a.id, b.id);
    assert.equal(a.powers[0].id.startsWith(a.id), true);
    assert.equal(b.powers[0].id.startsWith(b.id), true);
  });

  it('a card with no companion marker is not a companion', () => {
    assert.equal(animalCompanionCardFrom({ Hit: '2[W] + Strength modifier damage.' }, 'Cleave', seat, 3, 21), null);
  });

  it('a sheet carrying the theme\'s card seats the beast at the delve\'s start', () => {
    const stamp: HeroStamp = {
      maxHp: 42, surgesPerDay: 8, surgeValue: 10, speed: 6,
      abilities: ABILITIES, defenses: { ac: 18, fortitude: 15, reflex: 18, will: 15 },
      attackRiders: [], proficiencies: [],
    };
    const built = buildHeroSetup(
      {
        name: 'Kaevaris', level: 3, className: 'Avenger',
        payload: {
          version: 3, level: 3, selectedEquipment: [],
          selectedPowers: { 'theme:0': { id: 'pw-blink', name: 'Trained Blink Dog', internalId: 'ID_TIV_FEY_BEAST_COMPANION-1-2' } },
        },
      },
      stamp,
      new Map([['pw-blink', { fields: BLINK_DOG }]]),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [] },
    );
    const pet = built.setup.companions?.[0];
    assert.ok(pet, `not seated — ${built.lines.map(l => l.text).join(' | ')}`);
    assert.equal(pet!.name, 'Trained Blink Dog');
    assert.equal(pet!.maxHp, 21, 'the owner\'s bloodied value');
    assert.equal(pet!.ownerId, 'hero');
    assert.ok(built.lines.some(l => /Trained Blink Dog is seated beside Kaevaris/.test(l.text)),
      built.lines.map(l => l.text).join(' | '));
  });

  it('an empty descriptor snapshot still supersedes the LEGACY card path', () => {
    // 0.8.314 review: the relaxed reading belongs to the new card family only. An empty
    // `companionProviders` is a live builder answer — "this sheet makes Companion selections and has made
    // none yet" (a Ranger with Beast Mastery who never picked a beast) — and the legacy "Companion:" card
    // must stay off for it, or the delve seats a creature the builder says is not chosen.
    const legacyCard: Record<string, string> = {
      'Companion': 'Wolf 1st Level',
      'Hit Points': '26',
      'Defenses': 'AC 16; Fortitude 14, Reflex 14, Will 13',
      'Statistics': 'Medium natural beast, Speed: 8',
      'Attack': "Beast's attack bonus vs. AC",
      'Strength': '17', 'Constitution': '14', 'Dexterity': '17',
      'Intelligence': '2', 'Wisdom': '13', 'Charisma': '10',
    };
    const stamp: HeroStamp = {
      maxHp: 42, surgesPerDay: 8, surgeValue: 10, speed: 6,
      abilities: ABILITIES, defenses: { ac: 18, fortitude: 15, reflex: 18, will: 15 },
      attackRiders: [], proficiencies: [],
    };
    const build = (providers: [] | undefined) => buildHeroSetup(
      {
        name: 'Ranger', level: 3, className: 'Ranger',
        payload: {
          version: 3, level: 3, selectedEquipment: [],
          selectedPowers: { 'class:0': { id: 'pw-wolf', name: 'Companion: Wolf' } },
        },
      },
      stamp,
      new Map([['pw-wolf', { fields: legacyCard }]]),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [], ...(providers === undefined ? {} : { companionProviders: providers }) },
    );
    // An empty snapshot: nothing seated.
    assert.equal(build([]).setup.companions?.length ?? 0, 0,
      'an empty Companion snapshot must not re-enable the legacy card');
    // No snapshot at all (an old save with no builder answer): the legacy card still seats, as before.
    const legacy = build(undefined).setup.companions ?? [];
    assert.equal(legacy.length, 1, 'the legacy path is untouched when the sheet made no snapshot');
    assert.equal(legacy[0].name, 'Wolf');
  });
});
