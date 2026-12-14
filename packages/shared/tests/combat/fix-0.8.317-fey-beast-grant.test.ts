/**
 * 0.8.317 — (bT8RJh1XBBVZHnZ1gs15), Grunk the Wilden Skald with the Fey Beast Tamer theme: "the fey beast
 * companion still does not show up … two gold cards under my Feats list that say 'Fey Beast Companion: Displacer
 * Beast 2' and 'Fey Beast Companion: Displacer Beast 3'."
 *
 * The reporter's save (read-only): resolvedChoices["Class Feature:ID_FMP_CLASS_FEATURE_4191"] =
 * "ID_INTERNAL_CLASS_FEATURE_FEY_BEAST_TAMER_STARTING_FEATURE_(DISPLACER_BEAST)", whose prod rulesText is
 *   Grant: ID_TIV_FEY_BEAST_COMPANION-1 (Power); Grant: ID_TIV_FEAT_FEY_BEAST_COMPANION-2 (Companion); … -30 (Companion)
 * and the stamp's grantedPowers had no Trained Displacer Beast in it: the builder kept a granted id as a power only
 * when the id contained `POWER_`, and kept one as a feat when it contained `_FEAT_`. 0.8.314 read the card right,
 * but its test handed the card in as a SELECTED power, which is not how a real build carries it.
 *
 * These rows pin the sheet's feat list reading the grant node's own type, and the seat finding the card by walking
 * the grant graph itself (`grantedPowerCards`) and seating the beast from it. The stamp's power list is left as it
 * was on purpose: widening it to every `(Power)` grant would also hand every Paladin a "Divine Sanction" rules-item
 * card (ID_WOG_DIVINE_SANCTION_RULES_ITEM is granted `(Power)` by Ardent Vow and 35 other powers).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, grantedPowerCards, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import { grantTypesById, isGrantedFeatId } from '../../../client/src/utils/grantKinds.js';
import type { AbilityKey } from '../../src/combat/types.js';

/** ID_TIV_FEY_BEAST_COMPANION-1, "Trained Displacer Beast" — the prod entry's `fields`, verbatim. */
const DISPLACER: Record<string, string> = {
  'Skills': 'See Below:\rStr 15 * Dex 20 * Wis 16\rCon 16 * Int 2 * Cha 6',
  'Defenses': 'AC 16; Fortitude 12, Reflex 16, Will 16',
  'Tentacle': '(At-Will * Illusion) Standard Action.\rAttack: Melee 1 (one creature); your level + 5 vs. AC\rHit: 1d8 + one-half your level damage, and the displacer beast gains partial concealment until the end of its next turn.\rLevel 21: 2d8 + one-half your level damage.',
  'Hit Points': '(your bloodied value)',
  'Statistics': 'Medium Fey Beast, Low-light vision, Speed: 8\rInitiative (equal to yours); Senses Perception (equal to yours + 2)',
  'Power Usage': 'At-Will',
  'Displacement': '(Illusion * Aura 1)\rAllies gain a +1 power bonus to all defenses while in the aura.',
  'Animal Companion': 'Trained Displacer Beast - Fey Beast Companion',
};

/** The applied starting-feature choice, as the interpreter records its grant effects. */
const APPLIED = [{
  entryId: 'ID_INTERNAL_CLASS_FEATURE_FEY_BEAST_TAMER_STARTING_FEATURE_(DISPLACER_BEAST)',
  entryName: 'Fey Beast Tamer Companion (Displacer Beast)',
  effects: [
    { type: 'grant', targetId: 'ID_TIV_FEY_BEAST_COMPANION-1', targetType: 'Power' },
    { type: 'grant', targetId: 'ID_TIV_FEAT_FEY_BEAST_COMPANION-2', targetType: 'Companion', levelReq: 2 },
    { type: 'grant', targetId: 'ID_TIV_FEAT_FEY_BEAST_COMPANION-3', targetType: 'Companion', levelReq: 3 },
  ],
}, {
  entryId: 'ID_FMP_CLASS_FEATURE_TEMPEST', entryName: 'Tempest Technique',
  effects: [{ type: 'grant', targetId: 'ID_FMP_FEAT_172', targetType: 'Feat' }],
}];

describe('granted ids are classified by the grant node that granted them (0.8.317)', () => {
  const types = grantTypesById(APPLIED);

  it('the per-level (Companion) markers are not feats; a (Feat) grant and an untyped _FEAT_ id still are', () => {
    assert.equal(isGrantedFeatId('ID_TIV_FEAT_FEY_BEAST_COMPANION-2', types), false);
    assert.equal(isGrantedFeatId('ID_TIV_FEAT_FEY_BEAST_COMPANION-3', types), false);
    assert.equal(isGrantedFeatId('ID_FMP_FEAT_172', types), true);
    assert.equal(isGrantedFeatId('ID_FMP_FEAT_999', types), true);
    assert.equal(isGrantedFeatId('ID_INTERNAL_FEAT_WEAPON_PROFICIENCY_(URGROSH)', types), false);
  });
});

describe('the seat finds the card on the grant graph and seats the beast (0.8.317)', () => {
  const bundle = [{
    internalId: 'ID_INTERNAL_CLASS_FEATURE_FEY_BEAST_TAMER_STARTING_FEATURE_(DISPLACER_BEAST)',
    name: 'Fey Beast Tamer Companion (Displacer Beast)', elementType: 'Class Feature',
    rules: [
      { tag: 'grant', attrs: { name: 'ID_TIV_FEY_BEAST_COMPANION-1', type: 'Power' } },
      { tag: 'grant', attrs: { name: 'ID_TIV_FEAT_FEY_BEAST_COMPANION-2', type: 'Companion', Level: '2' } },
      { tag: 'grant', attrs: { name: 'ID_TIV_FEAT_FEY_BEAST_COMPANION-4', type: 'Companion', Level: '4' } },
      { tag: 'grant', attrs: { name: 'ID_FMP_POWER_15881', type: 'Power' } },
    ],
  }] as never;

  it('the walk names the creature card, and nothing the stamp already carries', () => {
    const roots = [{ id: 'ID_INTERNAL_CLASS_FEATURE_FEY_BEAST_TAMER_STARTING_FEATURE_(DISPLACER_BEAST)', type: 'class' }];
    assert.deepEqual(grantedPowerCards(bundle, roots, 3), ['ID_TIV_FEY_BEAST_COMPANION-1']);
  });

  const ABILITIES: Record<AbilityKey, number> = { str: 10, con: 14, dex: 16, int: 10, wis: 12, cha: 18 };
  const stamp: HeroStamp = {
    maxHp: 38, surgesPerDay: 8, surgeValue: 9, speed: 6,
    abilities: ABILITIES, defenses: { ac: 17, fortitude: 14, reflex: 16, will: 17 },
    attackRiders: [], proficiencies: [],
    // The real stamp: the card is NOT here (the builder keeps `POWER_` ids only).
    grantedPowers: [{ id: 'ID_FMP_POWER_15849', name: "Skald's Aura" }],
  };

  it('Grunk\'s displacer beast sits beside him at the delve\'s start', () => {
    const built = buildHeroSetup(
      { name: 'Grunk', level: 3, className: 'Skald (Bard)', payload: { version: 3, level: 3, selectedEquipment: [], selectedPowers: {} } },
      stamp,
      new Map(),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [], companionProviders: [],
        grantedPowerCards: [{ id: 'ID_TIV_FEY_BEAST_COMPANION-1', name: 'Trained Displacer Beast', fields: DISPLACER }] },
    );
    const pet = built.setup.companions?.[0];
    assert.ok(pet, `not seated — ${built.lines.map(l => l.text).join(' | ')}`);
    assert.equal(pet!.name, 'Trained Displacer Beast');
    assert.equal(pet!.maxHp, 19, 'the owner\'s bloodied value');
    assert.equal(pet!.speed, 8);
    assert.equal(pet!.ownerId, 'hero');
    assert.ok(built.lines.some(l => /Trained Displacer Beast is seated beside Grunk/.test(l.text)),
      built.lines.map(l => l.text).join(' | '));
    // The card seats a creature; it is not a power on Grunk's own bar.
    assert.ok(!built.setup.powers.some(p => p.name === 'Trained Displacer Beast'),
      built.setup.powers.map(p => p.name).join(', '));
  });

  it('a granted card that is not a creature\'s seats nothing and adds nothing to the bar', () => {
    const built = buildHeroSetup(
      { name: 'Paladin', level: 3, className: 'Paladin', payload: { version: 3, level: 3, selectedEquipment: [], selectedPowers: {} } },
      { maxHp: 40, surgesPerDay: 10, surgeValue: 10, speed: 5, abilities: { str: 16, con: 12, dex: 10, int: 8, wis: 12, cha: 16 },
        defenses: { ac: 20, fortitude: 15, reflex: 12, will: 15 }, attackRiders: [], proficiencies: [] },
      new Map(),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [], grantedPowerCards: [{ id: 'ID_WOG_DIVINE_SANCTION_RULES_ITEM', name: 'Divine Sanction',
        fields: { 'Class': 'Paladin', 'Power Type': 'Class Feature', 'Rules Item': 'Divine Sanction', 'Power Usage': 'At-Will' } }] },
    );
    assert.equal(built.setup.companions?.length ?? 0, 0);
    assert.ok(!built.setup.powers.some(p => p.name === 'Divine Sanction'));
  });
});
