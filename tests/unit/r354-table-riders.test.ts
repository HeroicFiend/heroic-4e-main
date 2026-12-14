/**
 * 0.8.354 (tracker 25U2YC6UgT8F6Zx6wEbg "Astral Seal and Sacred Flame not working" and aYXnKVD8D6N5YMn73czW
 * "… when using phantasmal assault, it does not take into account the enemy should lose their opportunity attacks.
 * Neither does it apply the 'combat advantage' to them"): the by-hand table's rider readers.
 *
 * PROD text (the compendium's own rows, read 2026-11-11):
 *   Astral Seal (ID_FMP_POWER_8286) Hit: "Until the end of your next turn, the target takes a –2 penalty to all
 *     defenses. The next ally who hits it before the end of your next turn regains hit points equal to 2 + your
 *     Charisma modifier."
 *   Sacred Flame (ID_FMP_POWER_889) Hit: "1d6 + Wisdom modifier radiant damage, and one ally you can see chooses
 *     either to make a saving throw or to gain temporary hit points equal to your Charisma modifier + one–half your
 *     level.\rLevel 21: 2d6 + Wisdom modifier radiant damage."   (an EN DASH in "one–half")
 *   Phantasmal Assault (ID_FMP_POWER_12736) Hit: "1d8 + Intelligence modifier psychic damage, and the target grants
 *     combat advantage and can't make opportunity attacks until the end of your next turn.\rLevel 21: …"
 *
 * Run: node --import tsx --test tests/unit/r354-table-riders.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseHitEffects } from '../../packages/shared/src/rules/hitEffects.js';
import { parseTempHpGrants, tempHpAmount } from '../../packages/shared/src/rules/tempHpRiders.js';

const ASTRAL_SEAL = 'Until the end of your next turn, the target takes a –2 penalty to all defenses. The next ally who hits it before the end of your next turn regains hit points equal to 2 + your Charisma modifier.';
const SACRED_FLAME = '1d6 + Wisdom modifier radiant damage, and one ally you can see chooses either to make a saving throw or to gain temporary hit points equal to your Charisma modifier + one–half your level.\rLevel 21: 2d6 + Wisdom modifier radiant damage.';
const PHANTASMAL = "1d8 + Intelligence modifier psychic damage, and the target grants combat advantage and can't make opportunity attacks until the end of your next turn.\rLevel 21: 2d8 + Intelligence modifier psychic damage.";
const EONT = { type: 'untilEndOfNextTurn', whose: 'attacker' };

describe('0.8.354 — Phantasmal Assault: combat advantage granted, and no opportunity attacks', () => {
  it('reads both riders with the clause\'s clock', () => {
    const fx = parseHitEffects(PHANTASMAL);
    assert.deepEqual(fx.map(e => [e.kind, e.conditionId, e.duration]), [
      ['condition', 'grantingAdvantage', EONT],
      ['condition', 'noOpportunityAttacks', EONT],
    ]);
  });

  it('"grants combat advantage to you" says whose it is; a save-ends clock is read too', () => {
    const one = parseHitEffects('2d6 damage, and the target grants combat advantage to you until the end of your next turn.');
    assert.equal(one.length, 1);
    assert.match(one[0].text, /to the attacker/);
    assert.deepEqual(parseHitEffects('The target grants combat advantage (save ends).').map(e => [e.conditionId, e.duration?.type]), [['grantingAdvantage', 'saveEnds']]);
  });

  it('a clause with no clock stays the card\'s text (fail closed), and the caster\'s own state is not the target\'s', () => {
    assert.deepEqual(parseHitEffects('The target grants combat advantage.'), []);
    assert.deepEqual(parseHitEffects("You grant combat advantage and can't make opportunity attacks until the end of your next turn."), []);
  });
});

describe('0.8.354 — Astral Seal: the defense penalty and the next ally\'s heal', () => {
  it('reads "takes a –2 penalty to all defenses" with the clock that LEADS the sentence', () => {
    const fx = parseHitEffects(ASTRAL_SEAL);
    const pen = fx.find(e => e.conditionId === 'powerDefPenalty')!;
    assert.deepEqual(pen.bonuses, { all: -2 });
    assert.deepEqual(pen.duration, EONT);
    const heal = fx.find(e => e.kind === 'allyHitHeal')!;
    assert.equal(heal.amountText, '2 + your Charisma modifier');
    assert.deepEqual(heal.duration, EONT);
    assert.equal(fx.length, 2);
  });

  it('one or two named defenses, a plain hyphen, a trailing clock', () => {
    assert.deepEqual(parseHitEffects('The target takes a -2 penalty to AC until the end of your next turn.')[0].bonuses, { ac: -2 });
    assert.deepEqual(parseHitEffects('2d8 damage, and the target takes a -2 penalty to Fortitude and Will (save ends).')[0].bonuses, { fortitude: -2, will: -2 });
  });

  it('a penalty that is not to a defense is not this rider', () => {
    assert.deepEqual(parseHitEffects('The target takes a -2 penalty to attack rolls until the end of your next turn.'), []);
    assert.deepEqual(parseHitEffects('The target takes a -2 penalty to all defenses.'), [], 'no clock: the card\'s text');
  });

  it('the heal\'s amount is the caster\'s own number', () => {
    assert.equal(tempHpAmount('2 + your Charisma modifier', { level: 5, abilities: { Charisma: 16 } }), 5);
  });
});

describe('0.8.354 — Sacred Flame: the ally\'s temporary hit points (or its saving throw)', () => {
  it('reads the grant, its sum of two terms across the en dash, and that it is one of two choices', () => {
    const g = parseTempHpGrants(SACRED_FLAME, { level: 5, abilities: { Charisma: 16, Wisdom: 18 } });
    assert.equal(g.length, 1);
    assert.equal(g[0].who, 'ally');
    assert.equal(g[0].amount, 3 + 2, 'Charisma modifier + half level');
    assert.equal(g[0].range, null, 'an ally you can see: no distance named');
    assert.equal(g[0].orSave, true);
  });

  it('sums read term by term; one unreadable term and the amount is not a number', () => {
    const ctx = { level: 11, abilities: { Cha: 20, Con: 14 } };
    assert.equal(tempHpAmount('your Charisma modifier + one-half your level', ctx), 5 + 5);
    assert.equal(tempHpAmount('5 + your Constitution modifier', ctx), 7);
    assert.equal(tempHpAmount('your Charisma modifier + your Constitution modifier', ctx), 7);
    assert.equal(tempHpAmount('3 + your level', ctx), 14);
    assert.equal(tempHpAmount('your Charisma modifier + the damage dealt', ctx), null);
  });

  it('grants that were read before read the same', () => {
    const ctx = { level: 5, abilities: { Charisma: 16 } };
    const hope = parseTempHpGrants('One ally within 5 squares of you gains temporary hit points equal to your Charisma modifier. If the ally is bloodied, the temporary hit points increase by 5.', ctx);
    assert.deepEqual(hope.map(g => [g.who, g.amount, g.range, g.bloodiedBonus, g.orSave ?? false]), [['ally', 3, 5, 5, false]]);
    assert.deepEqual(parseTempHpGrants('You gain 5 temporary hit points.', ctx).map(g => [g.who, g.amount]), [['self', 5]]);
  });
});
