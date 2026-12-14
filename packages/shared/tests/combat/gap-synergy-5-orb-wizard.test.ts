/**
 * pass69 gap hunt — BUILD 5: the Orb Wizard.
 *
 * Human Wizard 8, Arcane Implement Mastery → Orb of Imposition, Dual Implement
 * Spellcaster, Enlarge Spell, Ray of Frost / Thunderwave / Icy Rays / Sleep.
 * The build wants a Staff of Ruin +2 in one hand and an Orb of Inevitable
 * Continuance +1 in the other — that is the whole point of the feat.
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { build, citeField, mod, powerOf, seat, sheetRow, usePower } from './gap-synergy.js';

const WIZ = build('orb-wizard-8');
const LEVEL = WIZ.level;                            // 8
const HALF = Math.floor(LEVEL / 2);                 // 4
const INT = mod(WIZ.abilities.Int);                 // Int 20 → +5
const WIS = mod(WIZ.abilities.Wis);                 // Wis 16 → +3
const STAFF_ENH = 2;                                // Staff of Ruin +2, the main-hand implement
const STAFF_ITEM = 2;                               // its Property: item bonus to damage = its enhancement
const ORB_ENH = 1;                                  // Orb of Inevitable Continuance +1, the OFF-HAND implement
const QSTAFF_PROF = 2;                              // PHB p. 209: a staff implement is also a quarterstaff

describe('pass69 build 5 — Orb Wizard 8 (implements, Orb of Imposition, Enlarge Spell)', () => {
  it('the seat is the build we meant: a staff and an orb in hand, the mastery choice, the two feats', () => {
    const feats = WIZ.feats.map(f => f.name);
    for (const name of ['Dual Implement Spellcaster', 'Enlarge Spell']) {
      assert.ok(feats.includes(name), `${name} is on the build (has ${feats.join(', ')})`);
    }
    // One implement in each hand — the build is unreachable without both
    // (GAP-9: the orb used to replace the staff on the way in).
    assert.equal(WIZ.setup.implement?.name, 'Staff of Ruin +2');
    assert.equal(WIZ.setup.implement?.enhancement, STAFF_ENH);
    assert.equal(WIZ.setup.offHand?.name, 'Orb of Inevitable Continuance +1');
    assert.equal(WIZ.setup.offHand?.enhancement, ORB_ENH);
    assert.ok(WIZ.setup.powers.some(p => p.name === 'Orb of Imposition'), 'the mastery power is on the bar');
  });

  it('an implement power takes the MAIN implement enhancement in attack AND damage', () => {
    // Ray of Frost: "Intelligence vs. Fortitude", "1d6 + Intelligence modifier cold damage".
    assert.equal(citeField('ID_FMP_POWER_1167', 'Attack'), 'Intelligence vs. Fortitude');
    assert.equal(citeField('ID_FMP_MAGIC_ITEM_2983', 'Enhancement'), '+2 attack rolls and damage rolls');
    assert.equal(citeField('ID_FMP_MAGIC_ITEM_845', 'Enhancement'), '+1 attack rolls and damage rolls');
    // "Whenever you make an attack using this staff, you gain an item bonus to
    // the attack's damage rolls equal to the staff's enhancement bonus."
    assert.match(citeField('ID_FMP_MAGIC_ITEM_2983', 'Property'), /item bonus to the attack's damage rolls equal to the staff's enhancement bonus/);
    const expectedAttack = HALF + INT + STAFF_ENH;            // 4 + 5 + 2 = 11
    assert.equal(sheetRow(WIZ, 'Ray of Frost').attackBonus, expectedAttack, 'sheet');
    assert.equal(powerOf(WIZ, 'Ray of Frost').attack?.bonus, expectedAttack, 'engine');
    assert.equal(sheetRow(WIZ, 'Ray of Frost').damage, `1d6+${INT + STAFF_ENH + STAFF_ITEM}`);
    const s = seat(WIZ).fix(15, 1);
    const t = usePower(s, powerOf(WIZ, 'Ray of Frost'), ['foe0']);
    assert.equal(t.attacks[0].total, 15 + expectedAttack);
    // The OFF-HAND implement's +1 is the feat's business and must not ride the
    // attack on its own.
    assert.notEqual(sheetRow(WIZ, 'Ray of Frost').attackBonus, expectedAttack + ORB_ENH);
  });

  // GAP-13, a second instance, newly reachable: with the staff finally staying on the character
  // its "item bonus to damage equal to its enhancement" is STAMPED into the card's expression
  // (the sheet's 1d6+9 above is right) and then restored AGAIN at runtime, so the swing lands
  // two points over the card. Same root as GAP-6/7/12/13 — the sheet is right, the engine
  // disagrees with it — and unrelated to which hand the implements are in.
  it('an implement at-will pays the staff\'s item damage bonus once', () => {
    const s = seat(WIZ).fix(15, 1);
    const t = usePower(s, powerOf(WIZ, 'Ray of Frost'), ['foe0']);
    assert.equal(t.damageTo.foe0, 1 + INT + STAFF_ENH + STAFF_ITEM,
      `observed ${t.damageTo.foe0} — die 1 + Int + the staff's enhancement + its item bonus is ${1 + INT + STAFF_ENH + STAFF_ITEM}; the item bonus is paid twice`);
  });

  it('Orb of Imposition is an encounter free action whose penalty is the live Wisdom modifier', () => {
    assert.match(citeField('ID_FMP_CLASS_FEATURE_769', 'Short Description'), /penalize foe's next saving throw against your spell/);
    const orb = powerOf(WIZ, 'Orb of Imposition');
    assert.equal(orb.action, 'free');
    assert.equal(orb.usage.kind, 'encounter');
    const save = orb.effect?.find(e => e.kind === 'saveModifier');
    assert.ok(save, `expected a save penalty; saw ${JSON.stringify(orb.effect)}`);
    assert.equal(save.value, -WIS, 'Wisdom modifier as a penalty');
    assert.equal(save.once, true, 'one saving throw, not every one');
  });

  it("Orb of Imposition's second mode is declared unautomated rather than quietly lost", () => {
    const noted = WIZ.notAutomated.filter(n => n.power === 'Orb of Imposition');
    assert.ok(noted.length >= 2, `expected the alternative modes to be declared; saw ${JSON.stringify(noted)}`);
  });

  it('Dual Implement Spellcaster is declared unautomated, clause by clause', () => {
    // KNOWN-DEFERRED: "trigger not understood: When you use an arcane attack power and you are
    // wielding a magic implement in each hand".
    assert.match(citeField('ID_FMP_FEAT_1127', 'Short Description'), /Add off-hand implement's enhancement bonus to damage of arcane attacks/);
    const noted = WIZ.notAutomated.filter(n => n.power === 'Dual Implement Spellcaster');
    assert.ok(noted.some(n => /trigger not understood/.test(n.text)), JSON.stringify(noted));
    assert.ok(noted.some(n => /off-hand implement's enhancement bonus to damage rolls/.test(n.text)));
  });

  // GAP-9 (addressed): the builder held ONE implement slot, so adding the orb silently replaced
  // the Staff of Ruin +2 added first — `addEquipmentByEntryId` answered ok for both — and the
  // seat ended up one enhancement point lower than the player's shopping list, with no warning
  // and no off-hand implement for Dual Implement Spellcaster to read. A second implement now
  // takes the off hand when the hands allow it.
  it('a Wizard can hold two implements at once, which is what the feat is for', () => {
    const added = WIZ.equippedLog.filter(e => e.ok).map(e => e.name);
    assert.ok(added.includes('Staff of Ruin +2') && added.includes('Orb of Inevitable Continuance +1'),
      'both implements were accepted by the builder');
    const seated = WIZ.equipment.map(e => e.name);
    assert.ok(seated.includes('Staff of Ruin +2'),
      `observed equipment ${seated.join(', ')} — the staff was dropped without a warning`);
    // pass69 review lane (expectation corrected, not this lane's fix): the assertion was written while the staff
    // was DROPPED in silence, so "nothing told the player" meant the silence was the defect. Both implements are
    // seated now, and the one warning the seat carries is a TRUE statement about that wield — a two-handed staff
    // with an orb in the off hand cannot be swung, so there is no melee basic attack (PHB p.215). Telling the
    // player that is the point; the silence was not.
    assert.equal(WIZ.warnings.length, 1, `observed ${JSON.stringify(WIZ.warnings)}`);
    assert.match(WIZ.warnings[0], /two-handed and your .* occupies your off hand/,
      'the only warning is the wield consequence, not a dropped item');
    // One in each hand: the feat reads the OFF-HAND implement's enhancement.
    const slotOf = (name: string) => WIZ.equipment.find(e => e.name === name)?.slot;
    assert.equal(slotOf('Staff of Ruin +2'), 'implement');
    assert.equal(slotOf('Orb of Inevitable Continuance +1'), 'offHand');
  });

  // GAP: Enlarge Spell's headline clause — "increase the size of the blast or burst by 1" — leaves
  // no trace on the compiled power. Thunderwave is still Close blast 3 and there is no second size
  // to choose, the way an enlarged Dragon Breath offers blast 3 or 5.
  it('Enlarge Spell offers the bigger blast on a wizard at-will', () => {
    assert.match(citeField('ID_FMP_FEAT_1134', 'Short Description'), /increase size of blast or burst by 1/);
    assert.equal(citeField('ID_FMP_POWER_1169', 'Attack Type'), 'Close blast 3');
    const tw = powerOf(WIZ, 'Thunderwave');
    const sizes = WIZ.setup.powers.filter(p => p.name.startsWith('Thunderwave')).map(p => p.area?.size);
    assert.deepEqual(sizes.sort(), [3, 4],
      `observed blast sizes ${JSON.stringify(sizes)} — the feat's larger blast is nowhere on the seat`);
    void tw;
  });

  it("Enlarge Spell's restriction clause is at least declared", () => {
    const noted = WIZ.notAutomated.filter(n => n.power === 'Enlarge Spell');
    assert.ok(noted.some(n => /doesn't roll dice for damage/.test(n.text)), JSON.stringify(noted));
  });

  it("the Wizard's melee basic attack swings the staff itself, and the ORB's bonus stays out of it", () => {
    // PHB p. 209: a staff implement is also a quarterstaff (1d8, staff group), and a wizard is
    // proficient with it — so the melee basic IS an attack made with this staff and takes its
    // enhancement and its own item bonus. The guard that matters is the other hand: the orb is
    // an implement, never a weapon, and its +1 must not reach a weapon attack.
    const STR = mod(WIZ.abilities.Str);                                   // Str 10 → +0
    const expected = HALF + STR + QSTAFF_PROF + STAFF_ENH;                // 4 + 0 + 2 + 2 = 8
    assert.equal(sheetRow(WIZ, 'Melee Basic Attack').attackBonus, expected);
    assert.equal(sheetRow(WIZ, 'Melee Basic Attack').damage, `1d8+${STR + STAFF_ENH + STAFF_ITEM}`);
    assert.notEqual(sheetRow(WIZ, 'Melee Basic Attack').attackBonus, expected + ORB_ENH);
  });
});
