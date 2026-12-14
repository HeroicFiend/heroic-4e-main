/**
 * pass69 gap hunt — BUILD 7: the buffing Cleric.
 *
 * Human Cleric 7, Healer's Lore, Righteous Brand and Lance of Faith as
 * at-wills, Healing Strike, a plain longsword in hand and a Magic Holy Symbol
 * +2 worn as the implement. The build's point is the bonus it hands an ally,
 * so the arena seats one.
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { build, citeField, mod, powerOf, seat, sheetRow, usePower } from './gap-synergy.js';

const CLERIC = build('cleric-buffer-7');
const LEVEL = CLERIC.level;                         // 7
const HALF = Math.floor(LEVEL / 2);                 // 3
const STR = mod(CLERIC.abilities.Str);              // Str 17 → +3
const WIS = mod(CLERIC.abilities.Wis);              // Wis 18 → +4
const PROF = Number(citeField('ID_FMP_WEAPON_19', 'Proficiency Bonus'));   // longsword +3
const SYMBOL = 2;                                   // Magic Holy Symbol +2

describe('pass69 build 7 — buffing Cleric 7 (Righteous Brand, Healer\'s Lore)', () => {
  it('the seat is the build we meant: an unenchanted longsword and a +2 holy symbol', () => {
    assert.equal(CLERIC.setup.weapon?.name, 'Longsword');
    assert.equal(CLERIC.setup.weapon?.enhancement, 0, 'the blade carries no enchantment');
    assert.equal(CLERIC.setup.implement?.name, 'Magic Holy Symbol +2');
    assert.equal(CLERIC.setup.implement?.enhancement, SYMBOL);
    assert.equal(CLERIC.attackRiders.length, 0, 'no stamped riders on this build');
  });

  it('a worn implement does NOT boost a weapon power, and does boost an implement power', () => {
    // Righteous Brand: "Strength vs. AC", Weapon keyword → the longsword's own (zero) enhancement.
    assert.equal(citeField('ID_FMP_POWER_839', 'Attack'), 'Strength vs. AC');
    assert.match(citeField('ID_FMP_POWER_839', 'Keywords'), /Weapon/);
    assert.equal(sheetRow(CLERIC, 'Righteous Brand').attackBonus, HALF + STR + PROF);   // 3+3+3 = 9
    // Lance of Faith: "Wisdom vs. Reflex", Implement keyword → the symbol's +2.
    assert.equal(citeField('ID_FMP_POWER_841', 'Attack'), 'Wisdom vs. Reflex');
    assert.match(citeField('ID_FMP_POWER_841', 'Keywords'), /Implement/);
    assert.equal(sheetRow(CLERIC, 'Lance of Faith').attackBonus, HALF + WIS + SYMBOL);  // 3+4+2 = 9
    assert.equal(sheetRow(CLERIC, 'Lance of Faith').defense, 'Reflex');
  });

  it('Righteous Brand hands ONE ally a power bonus to attacks against that target', () => {
    assert.match(citeField('ID_FMP_POWER_839', 'Hit'),
      /one ally within 5 squares of you gains a \+3 power bonus to melee attack rolls against the target/);
    const rb = powerOf(CLERIC, 'Righteous Brand');
    const buff = rb.hit?.find(h => h.kind === 'modifier');
    assert.ok(buff, `expected the ally buff on the hit line; saw ${JSON.stringify(rb.hit)}`);
    assert.equal(buff.modifier.applies, 'attack');
    assert.equal(buff.modifier.type, 'power', 'a POWER bonus — it stacks with feat and item bonuses');
    assert.equal(buff.modifier.value, 3, 'the printed +3');
    assert.equal(buff.who, 'oneAllyWithin5', 'one ally, and only within 5 squares');
    assert.equal(buff.duration, 'eont');
    // It is scoped to the branded target, not to everything the ally swings at.
    assert.deepEqual(buff.modifier.against, { from: 'target' });
  });

  it('Righteous Brand damage is 1[W] + Strength, with no implement enhancement anywhere in it', () => {
    assert.equal(sheetRow(CLERIC, 'Righteous Brand').damage, `1d8+${STR}`);
    const s = seat(CLERIC, { allies: 1 }).fix(15, 1);
    const t = usePower(s, powerOf(CLERIC, 'Righteous Brand'), ['foe0']);
    assert.equal(t.attacks[0].total, 15 + HALF + STR + PROF);
    assert.equal(t.damageTo.foe0, 1 + STR, 'die 1 + Strength — the +2 symbol stays out of the weapon swing');
  });

  it("Healer's Lore adds the live Wisdom modifier to cleric healing powers only", () => {
    assert.match(citeField('ID_FMP_CLASS_FEATURE_395', 'Short Description'), /Add Wis modifier to hp healed on cleric healing powers/);
    const m = CLERIC.setup.modifiers?.find(x => x.source === "Healer's Lore");
    assert.ok(m, 'the class feature reaches the seat');
    assert.equal(m.applies, 'healing');
    assert.equal(m.value, WIS, 'the live modifier, not a constant');
    const pred = JSON.stringify(m.predicate);
    assert.match(pred, /"healing"/, 'scoped to healing-keyword powers');
    assert.match(pred, /cleric/, 'and to cleric powers');
  });

  it('Healing Strike is a radiant weapon attack with the cleric mark rider intact', () => {
    const hs = powerOf(CLERIC, 'Healing Strike');
    assert.equal(hs.usage.kind, 'encounter');
    const dmg = hs.hit?.find(h => h.kind === 'damage');
    assert.deepEqual(dmg?.damage?.type, ['radiant']);
    assert.equal(sheetRow(CLERIC, 'Healing Strike').damage, `2d8+${STR}`, '2[W] + Str at level 7');
  });
});
