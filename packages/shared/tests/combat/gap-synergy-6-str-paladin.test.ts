/**
 * pass69 gap hunt — BUILD 6: the Strength Paladin.
 *
 * Human Paladin 9 in plate and a heavy shield, a Magic Longsword +2, a Magic
 * Holy Symbol +2 worn as the implement, an Amulet of Protection +2, Weapon
 * Focus (Heavy Blade), Valiant Strike and Ardent Vow.
 *
 * The two defender synergies under test are conditional in opposite directions:
 * Divine Challenge punishes the marked enemy for attacking SOMEONE ELSE, and
 * Valiant Strike rewards being surrounded.
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { build, citeField, gap, mod, powerOf, seat, sheetRow, tier, usePower } from './gap-synergy.js';

const PAL = build('str-paladin-9');
const LEVEL = PAL.level;                            // 9
const HALF = Math.floor(LEVEL / 2);                 // 4
const STR = mod(PAL.abilities.Str);                 // Str 20 → +5
const CHA = mod(PAL.abilities.Cha);                 // Cha 16 → +3
const PROF = Number(citeField('ID_FMP_WEAPON_19', 'Proficiency Bonus'));   // longsword +3
const ENH = 2;                                      // Magic Longsword +2
const FOCUS = 1 * tier(LEVEL);                      // heroic → +1

describe('pass69 build 6 — Strength Paladin 9 (Divine Challenge, Valiant Strike, plate + shield)', () => {
  it('the seat is the build we meant: plate, heavy shield, enchanted longsword, worn holy symbol', () => {
    const slots = Object.fromEntries(PAL.equipment.map(e => [e.slot, e.name]));
    assert.equal(slots.armor, 'Plate Armor');
    assert.equal(slots.shield, 'Heavy Shield');
    assert.equal(slots.mainHand, 'Longsword');
    assert.equal(slots.implement, 'Magic Holy Symbol +2');
    assert.equal(slots.neck, 'Amulet of Protection +2');
    assert.equal(PAL.setup.weapon?.enhancement, ENH, 'the enchantment composed onto the blade');
    assert.equal(PAL.setup.implement?.enhancement, 2);
  });

  it('AC is 10 + half level + plate + heavy shield, and the neck slot stays out of it', () => {
    const plate = Number(citeField('ID_FMP_ARMOR_6', 'Armor Bonus'));
    const shield = Number(citeField('ID_FMP_ARMOR_8', 'Shield Bonus'));
    assert.equal(PAL.defenses.ac, 10 + HALF + plate + shield);          // 10+4+8+2 = 24
    // The amulet is an item bonus to Fortitude/Reflex/Will, never to AC.
    assert.equal(citeField('ID_FMP_MAGIC_ITEM_1048', 'Enhancement'), '+2 Fortitude, Reflex, and Will');
  });

  it('Valiant Strike attack = half level + Str + proficiency + enhancement', () => {
    const expected = HALF + STR + PROF + ENH;                            // 4+5+3+2 = 14
    assert.equal(sheetRow(PAL, 'Valiant Strike').attackBonus, expected, 'sheet');
    assert.equal(powerOf(PAL, 'Valiant Strike').attack?.bonus, expected, 'engine base');
  });

  // GAP: Valiant Strike's printed attack line is "Strength + 1 per enemy adjacent to you vs. AC".
  // The compiled power keeps a flat bonus and carries no per-adjacent-enemy term, and the clause is
  // not declared unautomated either — the headline synergy of the build is silently dropped, and the
  // card the player reads shows the same flat number.
  it('Valiant Strike gains +1 to the attack for each enemy adjacent to the Paladin', () => {
    assert.equal(citeField('ID_FMP_POWER_835', 'Attack'), 'Strength + 1 per enemy adjacent to you vs. AC');
    // pass69 fix lane (expectation corrected, with the fix): the clause is now AUTOMATED, so there is nothing
    // to declare — the test said "at minimum the dropped clause should be declared" while it was dropped.
    assert.equal(PAL.notAutomated.some(n => n.power === 'Valiant Strike'), false,
      'the clause is read, so it is not a note');
    // Three enemies in CONTACT: the arena lines its foes up in a row, of which only the first is adjacent, so
    // the other two are stepped into contact before the swing — the count is read at roll time.
    const s = seat(PAL, { foes: 3 }).fix(15, 1);
    s.r.state.combatants['foe1'].pos = { x: 3, y: 1, elev: 0 };
    s.r.state.combatants['foe2'].pos = { x: 3, y: 3, elev: 0 };
    const t = usePower(s, powerOf(PAL, 'Valiant Strike'), ['foe0']);
    assert.equal(t.attacks[0].total, 15 + HALF + STR + PROF + ENH + 3,
      'the adjacency bonus reaches the roll, once per adjacent enemy');
    // …and with ONE enemy in contact it is worth exactly one: the count is read at ROLL time, not baked into
    // the card. (A melee power always has at least its own target in contact, so one is the floor here.)
    const one = seat(PAL, { foes: 1 }).fix(15, 1);
    const u = usePower(one, powerOf(PAL, 'Valiant Strike'), ['foe0']);
    assert.equal(u.attacks[0].total, 15 + HALF + STR + PROF + ENH + 1, 'one adjacent enemy, one point');
    assert.equal(u.attacks[0].terms.filter(x => x.label.startsWith('Valiant Strike (')).length, 1,
      'the per-enemy bonus is named once, with its count');
  });

  it('Divine Challenge punishes the marked enemy for attacking someone else, once per round', () => {
    assert.match(citeField('ID_FMP_POWER_805', 'Effect'),
      /the target takes radiant damage the first time each round when it targets any of your allies/);
    const trigger = (PAL.setup.triggers ?? []).find(t => t.feature === 'divineChallenge');
    assert.ok(trigger, 'the class feature reaches the seat');
    assert.equal(trigger.when, 'markedEnemyAttacksOther');
    assert.equal(trigger.filter?.onlyIfMarkedByMe, true);
    assert.equal(trigger.filter?.onlyIfNotIncludingMe, true, 'attacking the Paladin is not punished');
    assert.equal(trigger.filter?.oncePerRound, true);
    const dmg = trigger.then.effects?.[0];
    assert.equal(dmg?.kind, 'damage');
    assert.deepEqual(dmg?.damage?.type, ['radiant']);
    assert.equal(dmg?.damage?.auto, true, 'no attack roll');
    // PHB: 3 + Charisma modifier at heroic tier.
    assert.equal(Number(dmg?.damage?.dice), 3 + CHA, `expected ${3 + CHA} radiant (3 + Cha ${CHA})`);
  });

  it('Divine Challenge is a minor-action mark, and the Ardent Vow daily reaches the bar', () => {
    const dc = powerOf(PAL, 'Divine Challenge');
    assert.equal(dc.action, 'minor');
    assert.ok(PAL.setup.powers.some(p => p.name === 'Ardent Vow'), 'the daily vow is seated');
  });

  // GAP (same root as GAP-6/GAP-7): the Weapon Focus damage rider is inside the compiled damage
  // expression AND restored as a runtime modifier, so a Paladin swing pays it twice.
  it('Weapon Focus (Heavy Blade) adds +1 to a longsword hit once, not twice', () => {
    const expected = `1d8+${STR + ENH + FOCUS}`;                         // 1d8+8
    assert.equal(sheetRow(PAL, 'Valiant Strike').damage, expected, 'the sheet is right');
    const s = seat(PAL).fix(15, 1);
    const t = usePower(s, powerOf(PAL, 'Valiant Strike'), ['foe0']);
    assert.equal(t.damageTo.foe0, 1 + STR + ENH + FOCUS,
      'die 1 + Str + enhancement + one Weapon Focus');
  });

  it('the worn holy symbol boosts the divine implement powers, not the sword swing', () => {
    // Crown of Glory is an implement power: half level + Cha + implement enhancement.
    assert.equal(sheetRow(PAL, 'Crown of Glory').attackBonus, HALF + CHA + 2);   // 4+3+2 = 9
    // Valiant Strike is a weapon power: it takes the WEAPON's enhancement only.
    assert.equal(sheetRow(PAL, 'Valiant Strike').attackBonus, HALF + STR + PROF + ENH);
  });
});
