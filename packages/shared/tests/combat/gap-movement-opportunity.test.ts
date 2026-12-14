/**
 * GAP HUNT (pass69) — opportunity attacks.
 *
 * Area: what provokes, who may take one, how reach interacts with the
 * trigger, and what the opportunity action costs.
 * Contract: ENGINE-SEMANTICS.md (Movement / Action economy) + PHB p.290,
 * RC p.246. Findings are reported in rules-compiler/pass69-gaps-movement.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-movement-opportunity.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, monster, monsterAttack, noEv, pathTo, pc, power, runner,
  type Runner,
} from './harness.js';

/** Hero at (2,2) with one orc adjacent at (3,2); the hero acts first. */
function adjacentField(over: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...over }),
  ] }));
  r.start();
  return r;
}

describe('GAP69 — the trigger is "leaves a square adjacent", not "leaves your reach"', () => {
  it('walking from one adjacent square to another adjacent square provokes', () => {
    // RULE (PHB p.290, "Opportunity Attacks — Moving"): "If you move out of a
    // square that is adjacent to an enemy, that enemy can make an opportunity
    // attack against you. Shifting and teleporting do not provoke opportunity
    // attacks." Sidestepping around a foe leaves a square adjacent to it, so it
    // provokes; the shift action exists precisely to avoid that (RC p.210).
    // GIVEN the orc at (3,2) and the hero at (2,2)
    const r = adjacentField();
    // WHEN the hero WALKS one square to (2,3) — still adjacent to the orc
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    // THEN the orc gets its opportunity attack
    assert.equal(evs(events, 'OAProvoked').length, 1, 'leaving an adjacent square provokes even while staying adjacent');
  });

  it('walking around an enemy to reach its far side provokes', () => {
    // RULE (PHB p.290): each step out of a square adjacent to the orc provokes;
    // one opportunity action per turn caps it at a single attack (RC p.246).
    // GIVEN
    const r = adjacentField();
    // WHEN the hero circles (2,2) → (3,3) → (4,2), never leaving the orc's side
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 3), cell(4, 2)], mode: 'walk' });
    // THEN exactly one opportunity attack (one opportunity action per turn)
    assert.equal(evs(events, 'OAProvoked').length, 1);
  });

  it('walking clear out of the enemy reach provokes (regression guard)', () => {
    // RULE (PHB p.290): moving out of an adjacent square provokes.
    // GIVEN
    const r = adjacentField();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
    assert.equal(ev(events, 'OAProvoked').byId, 'orc');
  });
});

describe('GAP69 — reach and the opportunity trigger (RC p.246)', () => {
  it('a reach-2 enemy gets no opportunity attack against a creature leaving a square 2 away', () => {
    // RULE (RC p.246): the trigger is an enemy leaving a square ADJACENT to the
    // creature. Reach alone does not extend it; "Threatening Reach" is a
    // separate monster trait precisely because of that.
    // GIVEN an ogre with reach 2 at (5,5) and the hero at (5,3) — two squares off
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('ogre', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, reach: 2, size: 'large' }),
    ] }));
    r.start();
    // WHEN the hero walks further away
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 3), cell(5, 1)), mode: 'walk' });
    // THEN no opportunity attack
    noEv(events, 'OAProvoked');
  });

  it('Threatening Reach does extend the opportunity trigger to the creature reach', () => {
    // RULE (MM / RC p.246, the Threatening Reach trait): "can make opportunity
    // attacks against all enemies within its reach".
    // GIVEN the same ogre, now with the trait
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('ogre', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, reach: 2, passives: { traits: ['threateningReach'] } }),
    ] }));
    r.start();
    // WHEN the hero walks out of the ogre reach
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 2), cell(5, 1)), mode: 'walk' });
    // THEN the ogre attacks
    assert.equal(evs(events, 'OAProvoked').length, 1);
    assert.equal(ev(events, 'OAProvoked').byId, 'ogre');
  });
});

describe('GAP69 — who may take an opportunity attack (RC p.246)', () => {
  it('a dazed enemy cannot take an opportunity attack', () => {
    // RULE (RC p.229, Dazed): "The creature can't take immediate actions or
    // opportunity actions."
    // GIVEN
    const r = adjacentField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'eont' } });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OAProvoked');
    noEv(events, 'OATaken');
  });

  it('a stunned enemy cannot take an opportunity attack', () => {
    // RULE (RC p.232, Stunned): "The creature can't take actions."
    // GIVEN
    const r = adjacentField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'stunned', duration: 'eont' } });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OATaken');
  });

  it('an enemy that cannot see the mover takes no opportunity attack', () => {
    // RULE (RC p.246, Requirement): "The creature must be able to see the
    // triggering enemy."
    // GIVEN a blinded orc
    const r = adjacentField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'blinded', duration: 'eont' } });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OATaken');
  });

  it('an enemy with no melee basic attack takes no opportunity attack', () => {
    // RULE (RC p.246, Requirement): the opportunity attack IS a melee basic
    // attack; a creature with no melee basic attack has none to make.
    // GIVEN an archer whose only power is a ranged basic attack
    const shot = monsterAttack('Longbow', 6, 'ac', '1d10+3', { basic: 'ranged', area: { kind: 'ranged', range: 20, long: 40 } });
    const r = adjacentField({ powers: [shot] });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OATaken');
  });
});

describe('GAP69 — what the opportunity action costs (RC p.246, p.106)', () => {
  it('an opportunity attack does not spend the immediate-action allowance', () => {
    // RULE (RC p.106): opportunity actions and immediate actions are separate
    // allowances — "a creature can take one immediate action per ROUND" and
    // "one opportunity action per TURN"; one never pays for the other.
    // GIVEN
    const r = adjacentField();
    const roundBefore = r.state.round;
    // WHEN the orc takes its opportunity attack
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN the OA happened, and the orc immediate allowance is untouched
    assert.equal(evs(events, 'OATaken').length, 1);
    assert.notEqual(r.at('orc').actions.immediateUsedRound, roundBefore, 'the OA must not burn the immediate action');
    assert.ok(evs(events, 'ActionSpent').some(a => a.combatantId === 'orc' && a.action === 'opportunity'), 'the OA is paid with an opportunity action');
  });

  it('one opportunity action per turn: a second provoking move draws nothing', () => {
    // RULE (RC p.246 / p.106): "A creature can take only one opportunity action
    // per turn."
    // GIVEN a hero with room to move twice
    const r = adjacentField();
    // WHEN it walks away (provoking) and then walks back adjacent and away again
    r.d20(3, 3);
    const first = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'walk' });
    const second = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 4), cell(2, 6)), mode: 'walk', allowDoubleMove: true });
    // THEN only the first drew an attack
    assert.equal(evs(first, 'OATaken').length, 1);
    assert.equal(evs(second.events, 'OATaken').length, 0);
  });
});

describe('GAP69 — movement modes and the trigger', () => {
  it('shifting never provokes (regression guard, RC p.210)', () => {
    // RULE (RC p.210, Shift): "Shifting doesn't provoke opportunity attacks."
    // GIVEN
    const r = adjacentField();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    // THEN
    noEv(events, 'OAProvoked');
  });

  it('a prone creature crawling out of an adjacent square provokes', () => {
    // RULE (RC p.209, Crawl): crawling is movement and is not a shift, so it
    // provokes opportunity attacks like a walk.
    // GIVEN a prone hero beside the orc
    const r = adjacentField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'prone', duration: 'permanent' } });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'crawl' });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
  });

  it('running out of an adjacent square provokes', () => {
    // RULE (RC p.209, Run): running is ordinary movement — it provokes.
    // GIVEN
    const r = adjacentField();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'run' });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
  });

  it('a ranged attack while adjacent provokes (regression guard)', () => {
    // RULE (PHB p.290): "using a ranged or an area power while adjacent to an
    // enemy" provokes.
    // GIVEN
    const bolt = power({
      id: 'pw-bolt', name: 'Magic Missile', keywords: ['implement'],
      area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 6, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '2d4', type: ['force'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [bolt] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('far', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(3, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['far'] });
    // THEN
    assert.equal(ev(events, 'OAProvoked').why, 'rangedAdjacent');
  });
});
