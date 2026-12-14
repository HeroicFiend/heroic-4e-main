/**
 * pass69 gap hunt — BUILD 4: the Tactical Warlord (paragon).
 *
 * Human Warlord 11, Battle Captain paragon path, Combat Leader, Tactical
 * Presence, Commander's Strike and Wolf Pack Tactics as at-wills, Inspiring
 * Word from the class. This is the leader build whose whole point is what it
 * hands to SOMEONE ELSE, so the arena seats an ally to receive the grants.
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { build, citeField, mod, powerOf, seat, sheetRow, usePower } from './gap-synergy.js';

const WARLORD = build('tactical-warlord-11');
const LEVEL = WARLORD.level;                        // 11
const HALF = Math.floor(LEVEL / 2);                 // 5
const STR = mod(WARLORD.abilities.Str);             // Str 21 → +5
const INT = mod(WARLORD.abilities.Int);             // Int 18 → +4
const PROF = Number(citeField('ID_FMP_WEAPON_19', 'Proficiency Bonus'));   // longsword +3

describe('pass69 build 4 — Tactical Warlord 11 / Battle Captain (what the leader hands out)', () => {
  it('the seat is the build we meant: longsword, paragon path, Tactical Presence', () => {
    assert.equal(WARLORD.level, 11);
    assert.equal(WARLORD.setup.weapon?.name, 'Longsword');
    assert.match(citeField('ID_FMP_CLASS_FEATURE_783', 'Short Description'), /spends an action point to attack gains bonus to attack: 1\/2 Int mod/);
    assert.ok((WARLORD.setup.triggers ?? []).some(t => t.feature === 'tacticalPresence'), 'the class feature is seated');
    assert.ok((WARLORD.setup.triggers ?? []).some(t => t.feature === 'battleAction'), 'the paragon path feature is seated');
  });

  it('Wolf Pack Tactics is a plain Strength weapon attack: half level + Str + proficiency', () => {
    assert.equal(citeField('ID_FMP_POWER_620', 'Attack'), 'Strength vs. AC');
    const expected = HALF + STR + PROF;                        // 5 + 5 + 3 = 13
    assert.equal(sheetRow(WARLORD, 'Wolf Pack Tactics').attackBonus, expected, 'sheet');
    assert.equal(powerOf(WARLORD, 'Wolf Pack Tactics').attack?.bonus, expected, 'engine');
    // This seat stamps no attack or damage riders, so the engine damage is the sheet damage.
    assert.equal(WARLORD.attackRiders.length, 0);
    const s = seat(WARLORD).fix(15, 1);
    const t = usePower(s, powerOf(WARLORD, 'Wolf Pack Tactics'), ['foe0']);
    assert.equal(t.attacks[0].total, 15 + expected);
    assert.equal(t.damageTo.foe0, 1 + STR, 'die 1 + Strength, exactly as the card reads');
  });

  it("Commander's Strike grants the ALLY a basic attack and adds the Warlord's Int to its damage", () => {
    assert.match(citeField('ID_FMP_POWER_1061', 'Effect'),
      /One of your allies can take a free action to make a melee basic attack against the target/);
    assert.match(citeField('ID_FMP_POWER_1061', 'Effect'), /bonus to the damage roll equal to your Intelligence modifier/);
    const cs = powerOf(WARLORD, "Commander's Strike");
    const grant = cs.effect?.find(e => e.kind === 'usePower');
    assert.ok(grant, `expected a granted power; saw ${JSON.stringify(cs.effect)}`);
    assert.equal(grant.power, '$mba', 'the grant is a melee basic attack');
    assert.equal(grant.by, 'ally', 'the ALLY makes it, not the Warlord');
    const bonus = cs.effect?.find(e => e.kind === 'modifier');
    assert.ok(bonus, 'the damage bonus rides along');
    assert.equal(bonus.modifier.applies, 'damage');
    assert.equal(bonus.modifier.value, INT, "the live Intelligence modifier, not a constant");
    assert.equal(bonus.who, 'ally');
    assert.equal(bonus.oneUse, true, 'the bonus is spent on that one attack');
  });

  it("Commander's Strike itself makes no attack roll for the Warlord", () => {
    // The card is an Effect line only: the Warlord spends the standard action, the ally swings.
    const cs = powerOf(WARLORD, "Commander's Strike");
    assert.equal(cs.attack, undefined);
    assert.equal(cs.kind, 'utility');
    assert.equal(cs.action, 'standard');
    const s = seat(WARLORD, { allies: 1 }).fix(15, 1);
    const t = usePower(s, cs, ['foe0']);
    assert.ok(t.legal, t.reasons.join('; '));
  });

  it('Tactical Presence is worth half the Warlord\'s Intelligence modifier, as a power bonus', () => {
    const trigger = (WARLORD.setup.triggers ?? []).find(t => t.feature === 'tacticalPresence');
    assert.ok(trigger);
    assert.equal(trigger.when, 'spendActionPoint');
    assert.equal(trigger.who, 'ally', 'it fires on the ALLY spending the point');
    const effect = trigger.then.effects?.[0];
    assert.equal(effect?.modifier?.applies, 'attack');
    assert.equal(effect?.modifier?.type, 'power');
    assert.equal(effect?.modifier?.value, Math.floor(INT / 2), 'half of Int mod 4 = +2');
  });

  it('Inspiring Word scales with tier and is capped twice per encounter, once per round', () => {
    const iw = powerOf(WARLORD, 'Inspiring Word');
    assert.equal(iw.action, 'minor');
    assert.equal(iw.usage.kind, 'encounter');
    assert.equal(iw.usage.uses, 2, 'twice per encounter at paragon');
    assert.equal(iw.oncePerRound, true);
    const heal = iw.effect?.find(e => e.kind === 'heal');
    assert.ok(heal, 'it spends a surge and adds dice');
    assert.equal(heal.surge, true);
    assert.equal(heal.dice, '3d6', 'PHB: 1d6 at 1st, 2d6 at 6th, 3d6 at 11th');
  });

  it('Combat Leader is an always-on initiative bonus, not an attack bonus', () => {
    const m = WARLORD.setup.modifiers?.find(x => x.source === 'Combat Leader');
    assert.ok(m, 'the class feature reaches the seat');
    assert.equal(m.applies, 'initiative');
    assert.equal(m.value, 2);
    assert.deepEqual(m.predicate, { kind: 'always' });
  });
});
