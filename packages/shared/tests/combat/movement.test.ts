/**
 * Rules battery — movement: costs, the speed cap, blocked geometry, the
 * movement modes, the conditions that stop movement, hazards and charges.
 * Contract: ENGINE-SEMANTICS.md (Movement) + RC p.200–207, p.240 charge.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, has, key, monster, noEv, pathTo, pc, runner,
  type Runner,
} from './harness.js';
import type { Battlefield } from '../../src/combat/index.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** A wall-less field, so an off-map step is reachable in one move. */
const openField = (w = 10, h = 10): Battlefield => ({
  width: w, height: h, blocked: [], difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: [],
});

describe('Movement cost (RC p.200)', () => {
  it('diagonals cost one square (Chebyshev distance)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const path = pathTo(cell(2, 2), cell(5, 5));   // three diagonal steps
    // WHEN
    const preview = r.check({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    const events = r.do({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    // THEN
    assert.equal(path.length, 3);
    assert.equal(preview.cost.squares, 3);
    assert.equal(ev(events, 'Moved').squares, 3);
    assert.deepEqual(r.at('hero').pos, { x: 5, y: 5, elev: 0 });
  });

  it('entering difficult terrain costs one extra square (RC p.206)', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { difficult: [key(3, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    const path = pathTo(cell(2, 2), cell(5, 2));   // 3 steps, one of them difficult
    // WHEN
    const preview = r.check({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    const events = r.do({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    // THEN
    assert.equal(preview.cost.squares, 4);
    assert.equal(ev(events, 'Moved').squares, 4);
    const costs = preview.preview?.pathCosts ?? [];
    assert.equal(costs.length, 3);
    assert.equal(costs.some(c => c.difficult === true && c.cost === 2), true);
  });

  it('a path longer than the speed is illegal without allowDoubleMove', () => {
    // GIVEN — speed 5, six squares asked for
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const path = pathTo(cell(1, 2), cell(7, 2));
    // WHEN
    const preview = r.check({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.equal(preview.preview?.needsDoubleMove, true);
    assert.deepEqual(r.at('hero').pos, { x: 1, y: 2, elev: 0 });
  });

  it('allowDoubleMove spends the standard action as a second move', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(7, 2)), mode: 'walk', allowDoubleMove: true });
    // THEN
    assert.equal(ev(events, 'Moved').squares, 6);
    assert.equal(r.at('hero').actions.move, 0);
    assert.equal(r.at('hero').actions.standard, 0);
  });

  it('a move action may be split across two Move commands', () => {
    // GIVEN — speed 5: two squares, then three more
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(3, 2)), mode: 'walk' });
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' });
    // THEN
    assert.deepEqual(r.at('hero').pos, { x: 6, y: 2, elev: 0 });
    assert.equal(r.at('hero').actions.standard, 1, 'only the move action was spent');
  });

  it('a sixth square is illegal once the move action is used up and the standard is gone', () => {
    // GIVEN — the standard is spent on an attack first
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'TotalDefense', actorId: 'hero' });
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(3, 2)), mode: 'walk' });
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(6, 2), cell(7, 2)), mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
  });
});

describe('Blocked geometry (RC p.201)', () => {
  it('a diagonal step may not cut the corner of a blocked square', () => {
    // GIVEN — (3,2) is solid, so (2,2) → (3,3) cuts its corner
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(3, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(3, 3)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /corner/i);
  });

  it('stepping into a blocked square is illegal', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(3, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /blocked|wall|solid/i);
  });

  it('stepping off the map is illegal', () => {
    // GIVEN — a wall-less 10x10 field: x runs 0..9
    const r = runner(encounter({
      battlefield: openField(10, 10),
      combatants: [
        pc('hero', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(9, 4), cell(10, 4)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /map|bounds|off/i);
  });

  it('a square occupied by an enemy may not be entered', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(4, 2)), mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /occupied|enemy/i);
  });

  it('an ally square may be moved through (RC p.205)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(4, 2)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'Moved').squares, 2);
    assert.deepEqual(r.at('hero').pos, { x: 4, y: 2, elev: 0 });
  });

  it('a move may not end in an ally square (RC p.205)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /occupied|ally|end/i);
  });

  it('a closed door blocks movement and an opened one does not', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { doors: [{ id: 'door-a', cells: [{ x: 4, y: 2 }], state: 'closed' }] }),
      combatants: [
        pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const closed = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(4, 2)], mode: 'walk' });
    const opened = r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-a' });
    const after = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(4, 2)], mode: 'walk' });
    // THEN
    assert.equal(closed.legality.legal, false);
    assert.equal(ev(opened, 'DoorOpened').doorId, 'door-a');
    assert.equal(after.legality.legal, true);
    assert.deepEqual(r.at('hero').pos, { x: 4, y: 2, elev: 0 });
  });
});

describe('Movement modes', () => {
  it('a shift moves exactly one square and never provokes (RC p.203)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    // THEN
    noEv(events, 'OAProvoked');
    assert.equal(ev(events, 'Shifted').squares, 1);
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 3, elev: 0 });
    assert.equal(r.at('hero').history.shiftedThisTurn, true);
  });

  it('a shift of two squares is illegal', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(4, 2)), mode: 'shift' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('an immobilized creature cannot shift', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'encounter' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /immobilized|cannot move/i);
  });

  it('a restrained creature cannot shift', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'restrained', duration: 'encounter' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('a grabbed creature cannot shift (RC p.243)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('running adds two squares to the speed (RC p.205)', () => {
    // GIVEN — speed 5, so a run covers 7 squares
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(8, 2)), mode: 'run' });
    // THEN
    assert.equal(ev(events, 'Moved').squares, 7);
    assert.equal(has(r.at('hero'), 'running'), true);
    assert.equal(r.at('hero').actions.ran, true);
  });

  it('a run of speed plus three squares is illegal', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(9, 2)), mode: 'run' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('running gives the runner a −5 attack penalty (RC p.205)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(4, 2)), mode: 'run' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /run/i.test(t.label) && t.value === -5), true);
  });

  it('running grants combat advantage against the runner', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(4, 2)), mode: 'run' });
    r.endTurn();
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('running ends at the start of the runner next turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(4, 2)), mode: 'run' });
    r.endTurn();
    assert.equal(has(r.at('hero'), 'running'), true);
    // WHEN
    const events = r.untilTurn('hero');
    // THEN
    assert.equal(has(r.at('hero'), 'running'), false);
    assert.equal(evs(events, 'ConditionEnded').some(c => c.kind === 'running'), true);
  });

  it('a prone creature crawls at half speed (RC p.232)', () => {
    // GIVEN — speed 5 → two squares of crawl
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    const ok = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(4, 2)), mode: 'crawl' });
    // THEN
    assert.equal(ev(ok, 'Moved').squares, 2);
    assert.deepEqual(r.at('hero').pos, { x: 4, y: 2, elev: 0 });
  });

  it('a crawl longer than half speed is illegal', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'crawl' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('a prone creature cannot walk (RC p.232)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /prone|crawl/i);
  });

  it('StandUp spends the move action and ends prone (RC p.232)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    const events = r.do({ type: 'StandUp', actorId: 'hero' });
    // THEN
    assert.equal(ev(events, 'StoodUp').combatantId, 'hero');
    assert.equal(ev(events, 'ConditionEnded').reason, 'stoodUp');
    assert.equal(has(r.at('hero'), 'prone'), false);
    assert.equal(r.at('hero').actions.move, 0);
  });

  it('slowed caps the speed at two squares (RC p.232)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    // WHEN
    const two = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(4, 2)), mode: 'walk' });
    const three = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' });
    // THEN
    assert.equal(two.legal, true);
    assert.equal(three.legality.legal, false);
  });

  it('an immobilized creature cannot take a move action (RC p.231)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'encounter' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /immobilized|cannot move/i);
  });

  it('an immobilized creature may still teleport (RC p.231)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speeds: { teleport: 5 } }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(5, 2)], mode: 'teleport' });
    // THEN
    assert.deepEqual(ev(events, 'Teleported').to, { x: 5, y: 2, elev: 0 });
    assert.deepEqual(r.at('hero').pos, { x: 5, y: 2, elev: 0 });
  });

  it('a restrained creature cannot take a move action but may teleport (RC p.233)', () => {
    // CONTRACT GAP: ENGINE-SEMANTICS.md says "teleport allowed for
    // immobilized only"; RC p.233 restrained = immobilized + cannot be
    // force-moved, so teleport (voluntary, not movement across squares)
    // stays legal. The battery follows RC.
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speeds: { teleport: 5 } }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'restrained', duration: 'encounter' } });
    // WHEN
    const walk = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    const port = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(5, 2)], mode: 'teleport' });
    // THEN
    assert.equal(walk.legality.legal, false);
    assert.equal(port.legality.legal, true);
  });

  it('a teleport never provokes an opportunity attack (RC p.207)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speeds: { teleport: 5 } }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(6, 5)], mode: 'teleport' });
    // THEN
    noEv(events, 'OAProvoked');
    assert.equal(ev(events, 'Teleported').combatantId, 'hero');
  });

  it('a teleport needs line of sight to its destination (RC p.207)', () => {
    // GIVEN — a solid pillar wall between the hero and the far side
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(4, 1), key(4, 2), key(4, 3), key(4, 4), key(4, 5)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, speeds: { teleport: 5 } }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(6, 3)], mode: 'teleport' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /sight|see/i);
  });

  it('a teleport may not land on an occupied square', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speeds: { teleport: 5 } }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(5, 2)], mode: 'teleport' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /occupied/i);
  });

  it('flying uses the fly speed', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5, speeds: { fly: 8 } }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const eight = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(9, 2)), mode: 'fly' });
    const nine = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(10, 2)), mode: 'fly' });
    // THEN
    assert.equal(eight.legal, true);
    assert.equal(nine.legal, false);
  });

  it('climbing without a climb speed costs half speed (RC p.202)', () => {
    // GIVEN — speed 6 → three squares of climb
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const three = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(4, 2)), mode: 'climb' });
    const four = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 2), cell(5, 2)), mode: 'climb' });
    // THEN
    assert.equal(three.legal, true);
    assert.equal(four.legal, false);
  });

  it('two squares of elevation break melee adjacency (RC p.204)', () => {
    // GIVEN — the orc stands on a two-square-high ledge
    const r = runner(encounter({
      battlefield: arena(12, 12, { elevation: { [key(3, 2)]: 2 } }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 2 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /reach|range|adjacent/i);
  });
});

describe('Hazardous terrain (RC p.210)', () => {
  const hazardField = () => arena(12, 12, {
    hazard: [key(4, 2)],
    hazardDamage: { [key(4, 2)]: { amount: 5, type: 'fire' } },
  });

  it('walking into a hazard is illegal without acceptHazard', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: hazardField(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    const path = pathTo(cell(2, 2), cell(4, 2));
    // WHEN
    const preview = r.check({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path, mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.deepEqual(preview.preview?.entersHazard, { x: 4, y: 2 });
    assert.match(res.legality.reasons.join(' | '), /hazard/i);
  });

  it('acceptHazard lets the move through and applies the hazard damage', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: hazardField(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 31 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(4, 2)), mode: 'walk', acceptHazard: true });
    // THEN
    const entered = ev(events, 'HazardEntered');
    assert.deepEqual(entered.cell, { x: 4, y: 2 });
    assert.equal(entered.forced, false);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
    assert.equal(r.at('hero').hp, 26);
  });
});

describe('Charge (RC p.240)', () => {
  it('a charge moves at least two squares, ends adjacent and adds +1 to the attack', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)) });
    // THEN
    const charged = ev(events, 'Charged');
    assert.equal(charged.combatantId, 'hero');
    assert.equal(charged.targetId, 'orc');
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /charg/i.test(t.label) && t.value === 1), true);
    assert.deepEqual(r.at('hero').pos, { x: 5, y: 2, elev: 0 });
  });

  it('a charge attacks with the melee basic attack', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)) });
    // THEN
    assert.equal(ev(events, 'AttackDeclared').powerName, 'Melee Basic Attack');
  });

  it('a charge leaves the charger with no further actions', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(12);
    r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)) });
    // WHEN
    const attack = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    const move = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(5, 3)], mode: 'walk' });
    // THEN
    assert.equal(r.at('hero').actions.charged, true);
    assert.equal(attack.legality.legal, false);
    assert.equal(move.legality.legal, false);
  });

  it('a charge of one square is illegal', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: [cell(5, 2)] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /two|2|square|charge/i);
  });

  it('a charge that does not end adjacent to the target is illegal', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(4, 2)) });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /adjacent|reach|charge/i);
  });

  it('every charge step must end nearer the target', () => {
    // GIVEN — the drawn path sidesteps instead of closing, then goes round the orc to its far side
    // (0.8.330: a drawn path to a square that SOME closing route reaches is charged along that route — `chargeRouteTo`;
    // the far side of the orc is reached by no such route, so this charge is still refused.)
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: [cell(3, 3), cell(4, 3), cell(5, 3), cell(6, 3), cell(7, 3)] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /near|closer|charge/i);
    // AND the sidestepping path to (5,2) is charged by the straight route there
    const r2 = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r2.start();
    assert.equal(r2.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: [cell(2, 3), cell(3, 3), cell(4, 3), cell(5, 2)] }).legal, true);
  });
});

describe('Exploration commands in combat', () => {
  it('Explore is illegal during combat', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 2), cell(6, 2)) });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /combat|exploration|phase/i);
  });
});
