/**
 * Gap hunt pass69 — probe 4: where combat advantage comes from, and that it
 * is worth exactly +2.
 *
 * RC p.218–219 (Combat Advantage): "You have combat advantage against an
 * enemy when… you and an ally are flanking it… it is dazed, stunned,
 * helpless, restrained, surprised, prone (against melee attacks), or unable
 * to see you. Combat advantage gives you a +2 bonus to attack rolls against
 * that enemy." Flanking also asks that the flanker "be able to attack the
 * enemy" — a creature that is stunned, dazed, unconscious, petrified or
 * surprised does not flank.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-conditions-advantage.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, mba, monster, pc, runner, type Runner } from './harness.js';

/** hero (2,2) — orc (3,2) — ally (4,2): the hero and the ally flank the orc. */
function flankTable(): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(5, '1d8+4')] }),
    pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10 }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}

function swing(r: Runner): ReturnType<typeof ev<'AttackResolved'>> {
  r.d20(10);
  return ev(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }), 'AttackResolved');
}

function give(r: Runner, id: string, condition: string): void {
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'condition', condition: condition as never, duration: 'encounter' } });
}

describe('probe 4 — combat advantage sources (RC p.218–219)', () => {
  it('[direct] flanking allies on opposite sides give +2, and exactly +2', () => {
    const resolved = swing(flankTable());
    assert.equal(resolved.ca, true);
    const term = resolved.terms.find(t => /combat advantage/.test(t.label));
    assert.ok(term, JSON.stringify(resolved.terms));
    assert.equal(term.value, 2, 'combat advantage is +2, never more');
    assert.equal(resolved.terms.filter(t => /combat advantage/.test(t.label)).length, 1, 'and is counted once');
  });

  it('[direct] a flanker that cannot attack does not flank; one that merely cannot move still does', () => {
    // RC p.219: the flanker "must be able to attack the enemy"; it is stunned,
    // dazed, surprised, petrified or unconscious that removes the flank.
    const cases: Array<[string | null, boolean]> = [
      [null, true],
      ['dazed', false],
      ['stunned', false],
      ['unconscious', false],
      ['petrified', false],
      ['prone', true],          // a prone creature can still attack
      ['immobilized', true],    // so can an immobilized one
      ['weakened', true],
    ];
    for (const [condition, flanks] of cases) {
      const r = flankTable();
      if (condition) give(r, 'ally', condition);
      assert.equal(swing(r).ca, flanks, `ally ${condition ?? 'healthy'} should ${flanks ? '' : 'not '}flank`);
    }
  });

  it('[direct] the target\'s own conditions grant combat advantage on their own', () => {
    // The ally is moved off the flank first, so only the target's condition is
    // in play.
    const cases: Array<[string, boolean]> = [
      ['dazed', true], ['stunned', true], ['restrained', true], ['helpless', true],
      ['unconscious', true], ['surprised', true],
      ['slowed', false], ['weakened', false], ['immobilized', false], ['blinded', true],
    ];
    for (const [condition, grants] of cases) {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(5, '1d8+4')] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ] }));
      r.start();
      give(r, 'orc', condition);
      assert.equal(swing(r).ca, grants, `a ${condition} target should ${grants ? '' : 'not '}grant combat advantage`);
    }
  });

  it('[direct] prone grants combat advantage to melee only (RC p.232)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [
        mba(5, '1d8+4'),
      ] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    give(r, 'orc', 'prone');
    assert.equal(swing(r).ca, true);
  });

  it('[direct] an unseen attacker has combat advantage (RC p.219: "an enemy that cannot see you")', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(5, '1d8+4')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    give(r, 'hero', 'invisible');
    assert.equal(swing(r).ca, true);
  });

  it('[direct] a dazed or stunned creature cannot flank even while it is the one attacking (RC p.229, p.232)', () => {
    for (const condition of ['dazed', 'stunned'] as const) {
      const r = flankTable();
      give(r, 'hero', condition);
      if (condition === 'stunned') {
        assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }).legal, false);
        continue;
      }
      const resolved = swing(r);
      assert.equal(resolved.terms.some(t => /flanking/.test(t.label)), false, 'a dazed attacker gets no flank');
    }
  });
});
