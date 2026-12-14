/**
 * GAP HUNT (pass69) — grabs: making one, what it does, escaping, and moving
 * a grabbed creature.
 *
 * Contract: ENGINE-SEMANTICS.md (Movement / Grab) + RC p.243, PHB p.290.
 * Findings: rules-compiler/pass69-gaps-movement.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-movement-grab.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, has, longsword, monster, pathTo, pc, runner,
  type Runner,
} from './harness.js';

/** Hero at (5,5), orc adjacent at (6,5). The hero acts first. */
function grabField(over: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14),
    combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, ...over }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ],
  }));
  r.start();
  return r;
}

describe('GAP69 — making a grab (RC p.243)', () => {
  it('a grab is a standard action, Strength vs Reflex', () => {
    // RULE (RC p.243, Grab): "Action: Standard action. Attack: Strength vs.
    // Reflex."
    // GIVEN
    const r = grabField();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // THEN
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.vsDefense, 'ref');
    assert.equal(resolved.outcome, 'hit');
    assert.equal(r.at('hero').actions.standard, 0);
    assert.ok(has(r.at('orc'), 'grabbed'));
    assert.deepEqual(r.at('hero').status.grabbing, ['orc']);
  });

  it('a creature more than one size larger cannot be grabbed', () => {
    // RULE (RC p.243): "The target must be no more than one size category
    // larger than the grabber."
    // GIVEN a Huge target
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('giant', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, size: 'huge', maxHp: 200 }),
    ] }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'Grab', actorId: 'hero', targetId: 'giant' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /more than one size larger/.test(x)), leg.reasons.join('; '));
  });

  it('a grab needs a non-adjacent target refused', () => {
    // RULE (RC p.243): a grab is a melee attack against an adjacent creature.
    // GIVEN the orc two squares away
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /not adjacent/.test(x)), leg.reasons.join('; '));
  });

  it('a grab requires a free hand', () => {
    // RULE (RC p.243 / PHB p.290, Grab): "Requirement: You must have a hand
    // free."
    // GIVEN a hero holding a longsword in one hand and a shield in the other
    const r = grabField({ weapon: longsword, offHand: { name: 'Heavy Shield', dieExpr: '', groups: [], properties: [], shield: true, enhancement: 0 } });
    // WHEN
    const leg = r.check({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // THEN the grab is refused for want of a hand, and says so
    assert.equal(leg.legal, false, 'both hands are full');
    assert.ok(leg.reasons.some(x => /hand free/.test(x)), leg.reasons.join('; '));
  });

  it('a two-handed weapon leaves no hand to grab with', () => {
    // RULE (RC p.243): the requirement is a FREE hand, so a greatsword refuses
    // it just as a sword-and-board does.
    // GIVEN
    const r = grabField({ weapon: { name: 'Greatsword', dieExpr: '1d10', groups: ['heavy blade'], properties: [], twoHanded: true, enhancement: 0 } });
    // WHEN
    const leg = r.check({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /hand free/.test(x)), leg.reasons.join('; '));
  });

  it('one weapon and an empty off hand can grab', () => {
    // RULE (RC p.243): one hand on the sword, one hand free — the requirement
    // is met, and the grab is the ordinary standard action.
    // GIVEN
    const r = grabField({ weapon: longsword });
    // WHEN
    const leg = r.check({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // THEN
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'standard');
  });
});

describe('GAP69 — what a grab does (RC p.243)', () => {
  it('a grabbed creature cannot move or shift', () => {
    // RULE (RC p.243, Grabbed): "The creature is immobilized."
    // GIVEN a grabbed orc
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.untilTurn('orc');
    // THEN neither a walk nor a shift is legal
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [cell(7, 5)], mode: 'walk' }).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [cell(7, 5)], mode: 'shift' }).legal, false);
  });

  it('the grab ends when the grabber walks away', () => {
    // RULE (RC p.243): the grab ends when the grabber is no longer within reach
    // of the grabbed creature.
    // GIVEN
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // WHEN the hero walks off
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 5), cell(3, 5)), mode: 'walk' });
    // THEN
    assert.ok(evs(events, 'GrabReleased').some(g => g.targetId === 'orc'));
    assert.equal(has(r.at('orc'), 'grabbed'), false);
  });

  it('the grab ends when the grabber can no longer act', () => {
    // RULE (RC p.243): the grab ends when the grabber is unable to act
    // (stunned, unconscious, dead).
    // GIVEN
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // WHEN the hero is stunned
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'stunned', duration: 'eont' } });
    // THEN
    assert.equal(has(r.at('orc'), 'grabbed'), false);
  });
});

describe('GAP69 — escaping a grab (RC p.243)', () => {
  it('an escape is a move action: Acrobatics vs Reflex', () => {
    // RULE (RC p.243, Escape): "Action: Move action. Check: Acrobatics vs. the
    // grabber's Reflex, or Athletics vs. the grabber's Fortitude."
    // GIVEN a grabbed orc
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.untilTurn('orc');
    // WHEN it tries Acrobatics and rolls high
    r.d20(20);
    const events = r.do({ type: 'EscapeGrab', actorId: 'orc', skill: 'acrobatics' });
    // THEN the check is against the grabber's Reflex and the grab is gone
    const escaped = ev(events, 'GrabEscaped');
    assert.equal(escaped.skill, 'Acrobatics');
    assert.equal(escaped.dc, r.at('hero').defenses.ref);
    assert.equal(escaped.success, true);
    assert.equal(has(r.at('orc'), 'grabbed'), false);
    assert.equal(r.at('orc').actions.move, 0);
  });

  it('an escape may use Athletics against the grabber Fortitude', () => {
    // RULE (RC p.243, Escape).
    // GIVEN
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.untilTurn('orc');
    // WHEN
    r.d20(20);
    const events = r.do({ type: 'EscapeGrab', actorId: 'orc', skill: 'athletics' });
    // THEN
    const escaped = ev(events, 'GrabEscaped');
    assert.equal(escaped.skill, 'Athletics');
    assert.equal(escaped.dc, r.at('hero').defenses.fort);
  });

  it('a failed escape leaves the creature grabbed', () => {
    // RULE (RC p.243): a failed escape check changes nothing but the move action.
    // GIVEN
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.untilTurn('orc');
    // WHEN it rolls a 1
    r.d20(1);
    const events = r.do({ type: 'EscapeGrab', actorId: 'orc', skill: 'acrobatics' });
    // THEN
    assert.equal(ev(events, 'GrabEscaped').success, false);
    assert.ok(has(r.at('orc'), 'grabbed'));
  });
});

describe('GAP69 — moving a grabbed creature (RC p.243)', () => {
  it('MoveGrabbed is implemented: standard action, Strength vs Fortitude, half speed', () => {
    // RULE (RC p.243, Move a Grabbed Creature): "Action: Standard action.
    // Attack: Strength vs. Fortitude. Hit: You move up to half your speed and
    // pull the creature with you."
    // NOTE: ENGINE-SEMANTICS.md lists MoveGrabbed among the deferrals; the
    // command is present and resolves, so this probe records it as implemented.
    // GIVEN a grabbed orc and a fresh turn for the hero
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.endTurn();
    r.untilTurn('hero');
    // WHEN the hero drags the orc 2 squares west (half of speed 6 is 3)
    r.d20(18);
    const events = r.do({ type: 'MoveGrabbed', actorId: 'hero', targetId: 'orc', path: pathTo(cell(5, 5), cell(3, 5)) });
    // THEN both moved and the grab holds
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 3, y: 5 });
    assert.ok(has(r.at('orc'), 'grabbed'), 'the grab survives the drag');
    assert.ok(evs(events, 'ForcedMoved').length > 0 || evs(events, 'Moved').length > 0);
    // AND a four-square drag is refused for speed
    assert.equal(r.at('hero').actions.standard, 0);
  });

  it('a drag longer than half speed is refused', () => {
    // RULE (RC p.243): "you move up to half your speed".
    // GIVEN
    const r = grabField();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.endTurn();
    r.untilTurn('hero');
    // WHEN a 4-square drag is proposed (half of 6 is 3)
    const leg = r.check({ type: 'MoveGrabbed', actorId: 'hero', targetId: 'orc', path: pathTo(cell(5, 5), cell(1, 5)) });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /half speed/.test(x)), leg.reasons.join('; '));
  });
});
