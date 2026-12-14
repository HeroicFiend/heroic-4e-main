/**
 * pass69 gap hunt — BUILD 1: the two-weapon Ranger.
 *
 * Human Ranger 8, Two-Blade Fighting Style, Twin Strike, Hunter's Quarry with
 * Lethal Hunter, Two-Weapon Fighting, Weapon Focus (Light Blade), a Bloodclaw
 * Weapon +2 short sword in the main hand and a plain dagger in the off hand,
 * Iron Armbands of Power on the arms. The `-bracers` seat is the same character
 * with Bracers of Mighty Striking in that arms slot instead.
 *
 * The synergies under test, and the 4e typed-bonus stacking they turn on:
 *   enhancement (+2) + untyped (Two-Weapon Fighting +1) + feat (Weapon Focus +1)
 *   + item (Iron Armbands +2) all stack; two ITEM bonuses would not, and the
 *   arms slot only holds one of them anyway.
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import {
  build, citeField, gap, mod, powerOf, seat, sheetRow, tier, usePower,
} from './gap-synergy.js';

const RANGER = build('twin-ranger-8');
const BRACERS = build('twin-ranger-8-bracers');

// ── the expected component table, computed from the printed source ───────
const LEVEL = RANGER.level;                       // 8
const HALF = Math.floor(LEVEL / 2);               // 4
const STR = mod(RANGER.abilities.Str);            // Str 20 → +5
const PROF = Number(citeField('ID_FMP_WEAPON_20', 'Proficiency Bonus'));   // short sword +3
const MAIN_DIE = citeField('ID_FMP_WEAPON_20', 'Damage');                  // 1d6
const OFF_DIE = citeField('ID_FMP_WEAPON_3', 'Damage');                    // dagger 1d4
const ENH = 2;                                     // Bloodclaw Weapon +2
const TWF = 1;                                     // untyped, "+1 to weapon damage"
const FOCUS = 1 * tier(LEVEL);                     // feat, "+1 damage per tier"
const ARMBANDS = 2;                                // item, "+2 item bonus to melee damage rolls"

describe('pass69 build 1 — two-weapon Ranger 8 (Twin Strike / Quarry / Iron Armbands)', () => {
  it('the seat is the build we meant: two light blades, the arms item, the four feats', () => {
    assert.equal(RANGER.level, 8);
    assert.equal(RANGER.setup.weapon?.name, 'Short sword');
    assert.equal(RANGER.setup.offHand?.name, 'Dagger');
    assert.equal(RANGER.setup.weapon?.enhancement, ENH, 'Bloodclaw Weapon +2 composed onto the main hand');
    assert.equal(RANGER.setup.offHand?.enhancement, 0, 'the off-hand dagger is unenchanted');
    const feats = RANGER.feats.map(f => f.name);
    for (const name of ['Lethal Hunter', 'Two-Weapon Fighting', 'Weapon Focus (Light Blade)']) {
      assert.ok(feats.includes(name), `${name} is on the build (has ${feats.join(', ')})`);
    }
    assert.ok(RANGER.setup.features?.includes('quarry'), 'the Ranger carries the quarry feature');
  });

  it('Twin Strike attack = half level + Str + proficiency + enhancement, on the sheet and in the engine', () => {
    // "Strength vs. AC (melee; main weapon and off-hand weapon) … two attacks"
    assert.match(citeField('ID_FMP_POWER_87', 'Attack'), /Strength vs\. AC/);
    const expected = HALF + STR + PROF + ENH;                 // 4 + 5 + 3 + 2 = 14
    assert.equal(sheetRow(RANGER, 'Twin Strike').attackBonus, expected, 'sheet');
    assert.equal(powerOf(RANGER, 'Twin Strike').attack?.bonus, expected, 'engine');
    const t = usePower(seat(RANGER), powerOf(RANGER, 'Twin Strike'), ['foe0']);
    assert.ok(t.legal, t.reasons.join('; '));
    // 0.8.317 (E1): "one with each weapon" — the second swing is the OFF-HAND dagger's, and it pays the dagger's
    // own enhancement (+0) rather than the Bloodclaw short sword's +2 the card's total was built on (both blades
    // are +3 proficient, so only the enhancement differs).
    const [main, off] = t.attacks;
    assert.equal(main.total, 15 + expected, 'main-hand swing on a scripted 15');
    assert.equal(off.total, 15 + expected - ENH, 'off-hand swing on a scripted 15: the unenchanted dagger');
  });

  it('Twin Strike is two swings, and only two, against one target', () => {
    // "two attacks" — one with each weapon; targeting one creature does not double them again.
    assert.match(citeField('ID_FMP_POWER_87', 'Attack'), /two attacks/);
    const t = usePower(seat(RANGER), powerOf(RANGER, 'Twin Strike'), ['foe0']);
    assert.equal(t.attacks.length, 2);
  });

  it('Twin Strike main-hand damage stacks enhancement + untyped + feat + item (no ability mod)', () => {
    // Hit: "1[W] damage per attack" — Twin Strike adds NO ability modifier.
    assert.match(citeField('ID_FMP_POWER_87', 'Hit'), /^1\[W\] damage per attack/);
    assert.equal(citeField('ID_FMP_MAGIC_ITEM_3234', 'Property'), 'Gain a +2 item bonus to melee damage rolls.');
    const expected = `${MAIN_DIE}+${ENH + TWF + FOCUS + ARMBANDS}`;   // 1d6+6
    assert.equal(sheetRow(RANGER, 'Twin Strike').damage, expected, 'sheet');
    const s = seat(RANGER).fix(15, 1);
    const t = usePower(s, powerOf(RANGER, 'Twin Strike'), ['foe0']);
    // Both swings land on the same target: main hand 1d6+2 enh, off hand 1d4+0,
    // each then picking up the three damage modifiers (+4) at runtime.
    assert.equal(t.damageTo.foe0, (1 + ENH + TWF + FOCUS + ARMBANDS) + (1 + TWF + FOCUS + ARMBANDS),
      'two minimum-roll swings: main (die 1 + 2 enh + 4) and off-hand (die 1 + 4)');
  });

  // GAP: the off-hand weapon inherits the MAIN weapon's damage die — a dagger swings 1d6, not its printed 1d4.
  it('Twin Strike off-hand swing rolls the OFF-HAND weapon\'s own die', () => {
    assert.equal(OFF_DIE, '1d4', 'the printed dagger damage');
    assert.equal(RANGER.setup.offHand?.dieExpr, OFF_DIE,
      `observed ${RANGER.setup.offHand?.dieExpr} — the off-hand carries the main weapon's 1d6`);
    const s = seat(RANGER).fix(15, 1);
    const t = usePower(s, powerOf(RANGER, 'Twin Strike'), ['foe0']);
    const exprs = t.rolls.filter(r => r.kind === 'damage').map(r => r.expr);
    assert.ok(exprs.some(e => e.startsWith('1d4')), `expected an off-hand 1d4 roll; saw ${exprs.join(', ')}`);
  });

  it("Hunter's Quarry designates the nearest enemy and its dice are Lethal Hunter's d8s", () => {
    assert.equal(citeField('ID_FMP_FEAT_273', 'Short Description'), "Hunter's Quarry damage dice increase to d8s");
    const quarry = powerOf(RANGER, "Hunter's Quarry");
    assert.equal(quarry.action, 'minor');
    const s = seat(RANGER, { foes: 2 }).fix(15, 1);
    const designate = usePower(s, quarry, ['foe0']);
    assert.ok(designate.legal, designate.reasons.join('; '));
    s.fix(15, 1);
    const t = usePower(s, powerOf(RANGER, 'Twin Strike'), ['foe0']);
    assert.equal(t.designationDice.length, 1, 'the quarry dice land once');
    assert.equal(t.designationDice[0].which, 'quarry');
    assert.equal(t.designationDice[0].expr, `${tier(LEVEL)}d8`, 'Lethal Hunter upgrades the tier dice to d8s');
  });

  it("the quarry dice land on the FIRST hit of the turn only, not on every swing", () => {
    const s = seat(RANGER, { foes: 2 }).fix(15, 1);
    usePower(s, powerOf(RANGER, "Hunter's Quarry"), ['foe0']);
    s.fix(15, 1);
    const t = usePower(s, powerOf(RANGER, 'Twin Strike'), ['foe0']);
    assert.equal(t.attacks.length, 2, 'both swings hit');
    assert.equal(t.designationDice.length, 1, 'but the extra dice are once per turn');
  });

  // GAP (same root as GAP-6/7/12, and the largest instance found): the synthesized melee basic
  // attack's damage expression already contains all three stamped damage riders, and the engine
  // restores all three again — the swing lands four points over the card.
  it('the melee basic attack pays its damage riders once', () => {
    const expected = `${MAIN_DIE}+${STR + ENH + TWF + FOCUS + ARMBANDS}`;   // 1d6+11
    assert.equal(sheetRow(RANGER, 'Melee Basic Attack').damage, expected, 'the sheet is right');
    assert.equal(sheetRow(RANGER, 'Melee Basic Attack').synthesized, true, 'the card the bar synthesizes');
    const s = seat(RANGER).fix(15, 1);
    const t = usePower(s, powerOf(RANGER, 'Melee Basic Attack'), ['foe0']);
    assert.equal(t.damageTo.foe0, 1 + STR + ENH + TWF + FOCUS + ARMBANDS,
      'die 1 + Str + enhancement + Two-Weapon Fighting + Weapon Focus + Iron Armbands, each once');
  });

  // GAP-14 (addressed): `addEquipmentByEntryId` used to reject a second copy by entry id, so
  // "short sword and short sword" — the archetypal Ranger loadout — was unreachable through the
  // builder and this seat had to use a dagger off-hand instead. Duplicate detection is the
  // inventory ROW now; the probe's second short sword is accepted and carried (both of this
  // seat's hands are already full), and the seat itself is unchanged.
  it('the builder lets a two-weapon build wield two of the same weapon', () => {
    const probe = RANGER.duplicateWeaponProbe;
    assert.ok(probe, 'the probe ran');
    assert.equal(probe.ok, true, `observed refusal: ${probe.error}`);
  });

  it('the Bloodclaw self-damage clause is refused loudly, not silently swallowed', () => {
    // KNOWN-DEFERRED: the item power is on the bar; its three clauses are noted.
    assert.match(citeField('ID_FMP_MAGIC_ITEM_1965', 'Power'), /You take damage up to a maximum of the weapon's enhancement bonus/);
    const noted = RANGER.notAutomated.filter(n => n.power.startsWith('Bloodclaw'));
    assert.ok(noted.length >= 3, `Bloodclaw's clauses are declared unautomated (saw ${noted.length})`);
    assert.ok(noted.some(n => /Increase the damage your target takes by double/.test(n.text)));
  });
});

describe('pass69 build 1b — the same Ranger with Bracers of Mighty Striking', () => {
  const B_STR = mod(BRACERS.abilities.Str);
  const B_PROF = PROF;

  it('the arms slot holds one item: swapping in the Bracers drops the Armbands rider', () => {
    assert.equal(BRACERS.setup.weapon?.enhancement, 0, 'this seat carries no weapon enchantment');
    assert.ok(!BRACERS.attackRiders.some(r => /Iron Armbands/.test(String(r.src))), 'no Armbands rider');
    assert.equal(citeField('ID_FMP_MAGIC_ITEM_964', 'Item Slot'), 'Arms');
    assert.equal(citeField('ID_FMP_MAGIC_ITEM_3234', 'Item Slot'), 'Arms');
  });

  it('Twin Strike is NOT a basic attack, so the Bracers must not touch its damage', () => {
    assert.equal(citeField('ID_FMP_MAGIC_ITEM_964', 'Property'),
      'When you hit with a melee basic attack, you gain a +2 item bonus to the damage roll.');
    const expected = `1d6+${TWF + FOCUS}`;                  // 1d6+2
    assert.equal(sheetRow(BRACERS, 'Twin Strike').damage, expected, 'sheet');
    const s = seat(BRACERS).fix(15, 1);
    const t = usePower(s, powerOf(BRACERS, 'Twin Strike'), ['foe0']);
    assert.equal(t.damageTo.foe0, (1 + TWF + FOCUS) * 2, 'two minimum swings, no item bonus');
  });

  // GAP: the Bracers' +2 is compiled to a MANUAL predicate, so the sheet's melee basic attack
  // never shows it and the engine cannot apply it on its own — even though PowerDef.basic === 'melee'
  // is exactly the condition the printed property names.
  it('the Bracers add +2 item damage to a melee BASIC attack', () => {
    const mba = powerOf(BRACERS, 'Melee Basic Attack');
    assert.equal(mba.basic, 'melee', 'the engine already knows this card is a melee basic attack');
    // pass69 fix lane: the ENGINE half is fixed — the property compiles to the condition the engine already
    // has (`{kind:'basic', which:'melee'}`, and `PowerDef.basic` is set on this very card) instead of a manual
    // prompt, so it applies itself on a melee basic attack and stays off Twin Strike (the test above).
    const modifier = BRACERS.setup.modifiers?.find(m => /Bracers/.test(m.source));
    assert.ok(modifier, 'the property reaches the seat');
    assert.deepEqual(modifier?.predicate, { kind: 'basic', which: 'melee' },
      'a basic-attack condition should not need a human to confirm it');
    assert.equal(modifier?.applies, 'damage');
    assert.equal(modifier?.value, 2);
    assert.equal(modifier?.type, 'item');
    const s = seat(BRACERS).fix(15, 1);
    const t = usePower(s, powerOf(BRACERS, 'Melee Basic Attack'), ['foe0']);
    assert.equal(t.damageTo.foe0, 1 + B_STR + TWF + FOCUS + 2, 'die 1 + Str + the two feat riders + the Bracers');
    // RESIDUAL, stated plainly: the SHEET still reads 1d6+7. The card's number comes from the builder's saved
    // rider stamp, and the rider export fails closed on a bonus whose occasion is the roll ("situational
    // bonuses never stamp"), so nothing stamps this one. That is a builder-side change this lane did not make.
    assert.equal(sheetRow(BRACERS, 'Melee Basic Attack').damage, `1d6+${B_STR + TWF + FOCUS}`,
      'the card still omits the item bonus — the stamp, not the compiler');
    void B_PROF;
  });
});
