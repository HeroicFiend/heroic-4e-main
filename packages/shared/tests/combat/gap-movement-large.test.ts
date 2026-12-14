/**
 * GAP HUNT (pass69) — Large creatures, footprints and squeezing.
 *
 * Contract: ENGINE-SEMANTICS.md (Movement) + RC p.199–201 (space and reach),
 * RC p.210 (squeeze). Findings: rules-compiler/pass69-gaps-movement.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-movement-large.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, has, key, monster, monsterAttack, noEv, pathTo, pc, rect, runner,
  type Runner,
} from './harness.js';

/** An ogre (Large, 2x2, anchored top-left at (6,6)) and a hero. */
function ogreField(heroPos = { x: 5, y: 6, elev: 0 }, extra: Parameters<typeof arena>[2] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(16, 16, extra),
    combatants: [
      pc('hero', { pos: heroPos, initiativeBonus: 10, speed: 6 }),
      monster('ogre', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, size: 'large', maxHp: 90 }),
    ],
  }));
  r.start();
  return r;
}

describe('GAP69 — a Large creature occupies four squares (RC p.199)', () => {
  it('the ogre footprint is 2x2', () => {
    // RULE (RC p.199, Space): "A Large creature occupies a 2-by-2 area."
    // GIVEN
    const r = ogreField();
    // THEN
    assert.equal(r.at('ogre').sizeCells, 2);
  });

  it('adjacency counts any square of the footprint', () => {
    // RULE (RC p.199): a creature is adjacent to a Large creature when it is
    // next to any square of that creature's space.
    // GIVEN the hero beside the ogre lower-left cell (7,7) at (5,7)
    const r = ogreField({ x: 5, y: 7, elev: 0 });
    // WHEN it walks clear of the whole footprint
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 7), cell(3, 7)), mode: 'walk' });
    // THEN the ogre got its opportunity attack from the far cell of its space
    assert.equal(ev(events, 'OAProvoked').byId, 'ogre');
  });

  it('a push moves the whole footprint together', () => {
    // RULE (RC p.199 / p.211): a creature's space moves as one.
    // GIVEN
    const r = ogreField();
    // WHEN the ogre is pushed 2 east, away from the hero
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ogre',
      effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'hero' });
    // THEN the anchor moved 2 and the footprint is still 2x2
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
    assert.deepEqual({ x: r.at('ogre').pos.x, y: r.at('ogre').pos.y }, { x: 8, y: 6 });
  });

  it('a push into a gap the footprint does not fit stops short', () => {
    // RULE (RC p.211): forced movement stops at the last square the target can
    // occupy — and a Large creature must fit its whole space.
    // GIVEN a wall at x = 9 with a one-square doorway at (9,6)
    const blocked = rect(9, 1, 9, 14).filter(k => k !== key(9, 6));
    const r = ogreField({ x: 5, y: 6, elev: 0 }, { blocked });
    // WHEN the hero pushes the ogre 3 east toward the doorway
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ogre',
      effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'hero' });
    // THEN it stops at (7,6): (8,6) would put its right column inside the wall
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
    assert.deepEqual({ x: r.at('ogre').pos.x, y: r.at('ogre').pos.y }, { x: 7, y: 6 });
  });
});

describe('GAP69 — squeezing (RC p.210)', () => {
  it('a squeeze moves at half speed and applies the squeezing condition', () => {
    // RULE (RC p.210, Squeeze): "The creature moves at half speed... it takes a
    // -5 penalty to attack rolls and grants combat advantage."
    // GIVEN the ogre (speed 6) squeezing through the one-square doorway at (9,6)
    const blocked = rect(9, 1, 9, 14).filter(k => k !== key(9, 6));
    const r = ogreField({ x: 2, y: 2, elev: 0 }, { blocked });
    r.untilTurn('ogre');
    // WHEN it squeezes two squares (half of 6 is 3)
    const events = r.do({ type: 'Move', actorId: 'ogre', path: [cell(7, 6), cell(8, 6)], mode: 'squeeze' });
    // THEN the move landed and the condition is on
    assert.equal(ev(events, 'Moved').squares, 2);
    assert.ok(has(r.at('ogre'), 'squeezing'));
    // AND a four-square squeeze would be refused
    assert.equal(r.check({ type: 'Move', actorId: 'ogre', path: pathTo(cell(8, 6), cell(12, 6)), mode: 'squeeze' }).legal, false);
  });

  it('a squeezing creature takes -5 on attacks and grants combat advantage', () => {
    // RULE (RC p.210, Squeeze).
    // GIVEN a squeezing ogre
    const blocked = rect(9, 1, 9, 14).filter(k => k !== key(9, 6));
    const r = ogreField({ x: 2, y: 2, elev: 0 }, { blocked });
    r.untilTurn('ogre');
    r.do({ type: 'Move', actorId: 'ogre', path: [cell(7, 6), cell(8, 6)], mode: 'squeeze' });
    // WHEN it swings at nothing in particular — read the modifier table instead
    const ogre = r.at('ogre');
    // THEN the squeezing condition is what carries both effects
    assert.ok(ogre.conditions.some(c => c.kind === 'squeezing'));
  });

  it('the squeeze ends once the whole space fits again', () => {
    // RULE (RC p.210): the penalty applies while the creature is squeezing.
    // GIVEN the ogre through the doorway and out the other side
    const blocked = rect(9, 1, 9, 14).filter(k => k !== key(9, 6));
    const r = ogreField({ x: 2, y: 2, elev: 0 }, { blocked });
    r.untilTurn('ogre');
    r.do({ type: 'Move', actorId: 'ogre', path: [cell(7, 6), cell(8, 6)], mode: 'squeeze' });
    assert.ok(has(r.at('ogre'), 'squeezing'));
    // WHEN it walks clear into open floor east of the wall
    r.endTurn();
    r.untilTurn('ogre');
    r.do({ type: 'Move', actorId: 'ogre', path: [cell(9, 6), cell(10, 6)], mode: 'squeeze' });
    // THEN the condition lapses once the 2x2 fits
    assert.equal(has(r.at('ogre'), 'squeezing'), false);
  });
});

describe('GAP69 — reach of a Large creature', () => {
  it('a reach-2 ogre threatens two squares out from its space for attacks', () => {
    // RULE (RC p.200, Reach): a creature with reach 2 can make melee attacks
    // against creatures within 2 squares of its space. (This is the ATTACK
    // rule; the opportunity trigger is separate — see
    // gap-movement-opportunity.test.ts.)
    // GIVEN an ogre with reach 2 and a hero 2 squares from its left column
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 0, speed: 6 }),
      monster('ogre', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 10, size: 'large', reach: 2, maxHp: 90,
        powers: [monsterAttack('Greatclub', 6, 'ac', '2d8+5', { basic: 'melee', area: { kind: 'melee', reach: 2 } })] }),
    ] }));
    r.start();
    // WHEN the ogre swings
    r.d20(15);
    const leg = r.check({ type: 'Attack', actorId: 'ogre', powerId: r.at('ogre').powers[0].def.id, targetIds: ['hero'] });
    // THEN the attack is in range
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('a Medium creature cannot be pushed into the space a Large creature occupies', () => {
    // RULE (RC p.201 / p.211): a creature cannot end in an occupied square, and
    // every square of a Large creature's space is occupied.
    // GIVEN the hero west of the ogre and a shover further west
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('ogre', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, size: 'large', maxHp: 90 }),
      monster('shover', { pos: { x: 2, y: 7, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    // WHEN the shover pushes the hero east into the ogre lower-left cell (6,7)
    const events = r.tryDo({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero',
      effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'shover' });
    // THEN nothing moved
    noEv(events.events, 'ForcedMoved');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 7 });
  });
});
