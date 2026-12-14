/**
 * Phase 3 correctness pass — grabs and escapes (PLAYABLE-NOTES-PLAN)
 *
 * Adversarial checks of the grab family — the Grab action, what holding a creature does and what ends it, the Escape
 * action and moving a grabbed creature — looking for automation that fires WIDER or EARLIER than its printed rule, or
 * silently not at all (wrong automation is worse than none). Each case asserts the rule as printed; one the engine
 * still gets wrong stays a `todo` naming the defect. What earlier suites already pin is cited, not re-tested:
 *   - the Grab action: a standard action, Strength vs Reflex, a creature more than one size larger refused, an
 *     adjacent target, a hand free (a shield or a two-handed weapon refuses it); a grabbed creature cannot walk or
 *     shift; walking away ends the grab; a stunned grabber lets go: gap-movement-grab.test.ts
 *   - Escape: a move action, Acrobatics vs the grabber's Reflex or Athletics vs its Fortitude, a failure leaves the
 *     creature grabbed, a success offers the free shift of 1 (declinable), a printed escape DC: gap-movement-grab,
 *     grab-range-and-escape.test.ts
 *   - moving a grabbed creature: a standard action, Strength vs Fortitude, half speed, a longer drag refused:
 *     gap-movement-grab.test.ts
 *   - a power's grab holds at the power's printed reach; an immune creature is not held: grab-range-and-escape
 *   - "you grab the target" grabs the target, never the user: hotfix-0.8.319-grab.test.ts
 *   - KNOWN: a grabbed creature pushed out of the grabber's reach is released, slid within it it stays held
 *     (gap-movement-forced.test.ts); the grabber pushed out of reach ends the grab (phase3-forced.test.ts); a pull
 *     that keeps the grabber in range keeps the grab (grab-range-and-escape.test.ts)
 *   - NOTED-RULING: a DAZED grabber keeps its grab — the engine reads the Rules Compendium's Grabbed ("ends … if the
 *     grabber is subjected to an effect that prevents it from taking actions", wording from memory), not the PHB's
 *     "a condition that prevents you from taking opportunity actions (such as dazed …)": grab-range-and-escape.test.ts
 *   - NOTED: one Escape check frees a creature from EVERY grabber, against the highest DC + 2 per extra grabber (max
 *     +8) — pinned by grab-range-and-escape.test.ts, not written in ENGINE-SEMANTICS. RAW (wording from memory) has
 *     no such rule: each grab is its own escape.
 *   - NOTED (untested, read in the code): a 1×1 creature held by a REACH grab is dragged into the grabber's vacated
 *     square (it jumps to adjacent); a seat's opportunity-attack window during a drag (table mode, no auto reactions)
 *     is opened and not waited on — MoveGrabbed ignores `provokeOpportunityAttacks`'s `pending` (as before).
 *
 * Verdicts: WRONG → fixed (MoveGrabbed, commands.ts): the drag's opportunity attacks are asked before each step,
 * from the square the grabber leaves; a Large grabber or dragged creature moves by the grabber's own offset and the
 * drag stops where its space cannot follow. WRONG → fixed in 0.8.325 (were `todo`): a second grab in the hand that
 * holds the first is refused (`freeHandsForGrab`); a grabber's shift that stays in reach keeps the grab (the move no
 * longer releases at its start — `checkGrabs` per step decides); the grabber ends its grab as a free action
 * (`EndEffect` → `releaseGrab`; the seat's "Holding …" chip); a dominated grabber lets go.
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-grab.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { footprintCells, footprintDistance } from '../../src/combat/geometry.js';
import type { Combatant, PowerDef } from '../../src/combat/types.js';
import {
  arena, cell, encounter, ev, evs, has, key, monster, pathTo, pc, power, runner,
  type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const at = (x: number, y: number) => ({ x, y, elev: 0 });
const xy = (c: { x: number; y: number }) => ({ x: c.x, y: c.y });

/** A fight on an open 16×16 floor; the first listed acts first when its initiative says so. */
function field(combatants: Parameters<typeof encounter>[0]['combatants'], battlefield = arena(16, 16)): Runner {
  const r = runner(encounter({ battlefield, combatants }));
  r.start();
  return r;
}

/** The `grabbed` condition `byId` holds on `targetId`, if any. */
const holdOn = (r: Runner, targetId: string, byId: string) =>
  r.at(targetId).conditions.find(x => x.kind === 'grabbed' && x.sourceId === byId);

/** `actorId`'s Grab action, hitting. */
function grab(r: Runner, actorId: string, targetId: string): void {
  r.d20(19);
  r.do({ type: 'Grab', actorId, targetId });
  assert.ok(holdOn(r, targetId, actorId), `${actorId} holds ${targetId}`);
}

/** The squares of a creature's space, as keys. */
const space = (c: Combatant): Set<string> => new Set(footprintCells(c.pos, c.sizeCells).map(q => key(q.x, q.y)));
const overlap = (a: Combatant, b: Combatant): string[] => [...space(a)].filter(k => space(b).has(k));
const gap = (a: Combatant, b: Combatant) => footprintDistance(a.pos, a.sizeCells, b.pos, b.sizeCells);

// ── Making a grab ─────────────────────────────────────────────────────────

describe('Making a grab', () => {
  it('a Medium creature may grab a Large one; a Small one may not', () => {
    // RULE (PHB p.290 / RC p.243, Grab): the target is "no more than one size category larger than you".
    // GIVEN — a Large ogre with a Medium fighter on its east side and a Small halfling on its south side
    const r = field([
      pc('fighter', { pos: at(6, 5), initiativeBonus: 20 }),
      pc('halfling', { pos: at(4, 7), size: 'small', initiativeBonus: 10 }),
      monster('ogre', { pos: at(4, 5), size: 'large', initiativeBonus: 0, maxHp: 90 }),
    ]);
    // THEN — one size larger is in bounds, two is not
    const medium = r.check({ type: 'Grab', actorId: 'fighter', targetId: 'ogre' });
    assert.equal(medium.legal, true, medium.reasons.join('; '));
    r.endTurn();
    const small = r.check({ type: 'Grab', actorId: 'halfling', targetId: 'ogre' });
    assert.equal(small.legal, false);
    assert.ok(small.reasons.some(x => /more than one size larger/.test(x)), small.reasons.join('; '));
  });

  it('a grab is a melee attack: it provokes nothing from the other enemy beside the grabber', () => {
    // RULE (PHB p.290, Opportunity Attacks): ranged and area attacks provoke; a melee attack does not.
    // GIVEN — the fighter between an orc (east) and a goblin (west)
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
      monster('goblin', { pos: at(4, 5), initiativeBonus: 0 }),
    ]);
    // WHEN — the fighter grabs the orc
    r.d20(19);
    const events = r.do({ type: 'Grab', actorId: 'fighter', targetId: 'orc' });
    // THEN — held, and no opportunity attack from the goblin
    assert.ok(holdOn(r, 'orc', 'fighter'));
    assert.deepEqual(evs(events, 'OAProvoked'), []);
    assert.deepEqual(evs(events, 'OATaken'), []);
  });

  it('the hand that holds a grab is not free: a sword and one empty hand can hold only one creature', () => {
    // RULE (PHB p.290 / RC p.243, Grab): "Requirement: You must have a hand free."
    // GIVEN — a fighter with a longsword (one hand) grabbing the orc east of it; a goblin south of it
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
      monster('goblin', { pos: at(5, 6), initiativeBonus: 0 }),
    ]);
    grab(r, 'fighter', 'orc');
    r.endTurn();
    r.untilTurn('fighter');
    r.do({ type: 'Sustain', actorId: 'fighter', effectId: holdOn(r, 'orc', 'fighter')!.id });
    // WHEN — it tries to grab the goblin with the hand that holds the orc
    const leg = r.check({ type: 'Grab', actorId: 'fighter', targetId: 'goblin' });
    // THEN — refused: no hand is free
    assert.equal(leg.legal, false, 'the only free hand is holding the orc');
    assert.ok(leg.reasons.some(x => /hand free/.test(x)), leg.reasons.join('; '));
  });

  it('with both hands empty a creature may hold two', () => {
    // RULE (PHB p.290 / RC p.243): one hand holds the orc, the other is still free — the requirement is met.
    // GIVEN — an unarmed fighter grabbing the orc
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20, weapon: null }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
      monster('goblin', { pos: at(5, 6), initiativeBonus: 0 }),
    ]);
    grab(r, 'fighter', 'orc');
    r.endTurn();
    r.untilTurn('fighter');
    r.do({ type: 'Sustain', actorId: 'fighter', effectId: holdOn(r, 'orc', 'fighter')!.id });
    // WHEN — it grabs the goblin too
    grab(r, 'fighter', 'goblin');
    // THEN — both held
    assert.deepEqual([...r.at('fighter').status.grabbing].sort(), ['goblin', 'orc']);
  });

  it('NOTED-RULING: a monster power that grabs holds every creature it hits — the hand rule is the Grab command\'s', () => {
    // RULE (ENGINE-SEMANTICS, Grab): "The requirement is on the command only: a `grab` EFFECT printed on a power is
    // the power's own rule and is unaffected." A card that limits its holds prints it; none is read here.
    // GIVEN — a monster whose claw grabs, a hero on each side of it
    const claw: PowerDef = power({
      id: 'pw-claw', name: 'Grasping Claw', action: 'standard', area: { kind: 'melee', reach: 1 },
      targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 30, kind: 'melee' },
      hit: [{ kind: 'grab', who: 'target' }],
    });
    const r = field([
      monster('troll', { pos: at(5, 5), initiativeBonus: 20, powers: [claw] }),
      pc('west', { pos: at(4, 5), initiativeBonus: 0 }),
      pc('east', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    // WHEN — it claws both (an action point's second standard action)
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'troll', powerId: claw.id, targetIds: ['west'] });
    r.at('troll').actions.standard = 1;
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'troll', powerId: claw.id, targetIds: ['east'] });
    // THEN — both held
    assert.ok(holdOn(r, 'west', 'troll') && holdOn(r, 'east', 'troll'));
  });
});

// ── What a grab does, and what ends it ───────────────────────────────────

describe('What a grab does and what ends it', () => {
  it('a grabbed creature is immobilized, not disarmed: it can still attack', () => {
    // RULE (RC p.231, Grabbed, wording from memory): "The creature is immobilized." Immobilized (PHB p.277) takes
    // away moving from its space — nothing else.
    // GIVEN — the fighter holds the orc
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    grab(r, 'fighter', 'orc');
    r.endTurn();
    r.untilTurn('orc');
    // THEN — the orc may swing at the creature holding it
    const slam = r.at('orc').powers[0].def;
    const leg = r.check({ type: 'Attack', actorId: 'orc', powerId: slam.id, targetIds: ['fighter'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('a grabbed creature that teleports away is free, and its grabber holds nobody', () => {
    // RULE (PHB p.286, Teleportation, wording from memory): being immobilized doesn't prevent a teleport; a creature
    // that teleports away from a grasp is no longer immobilized by it.
    // GIVEN — the fighter holds the orc
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0, speeds: { teleport: 5 } }),
    ]);
    grab(r, 'fighter', 'orc');
    r.endTurn();
    r.untilTurn('orc');
    // WHEN — the orc teleports 4 squares
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(10, 5)], mode: 'teleport' });
    // THEN
    assert.ok(evs(events, 'Teleported').length === 1 || evs(events, 'Moved').some(m => m.mode === 'teleport'));
    assert.equal(has(r.at('orc'), 'grabbed'), false);
    assert.deepEqual(r.at('fighter').status.grabbing, []);
  });

  it('a grabbed creature is not moved by an ally\'s "shift" either', () => {
    // RULE (PHB p.277, Immobilized; RC p.231 Grabbed): an immobilized creature cannot move from its space except by
    // teleportation or forced movement — a shift an ally's power grants is still the creature's own move.
    // GIVEN — the orc holds the fighter; the cleric beside them grants the fighter a shift of 2
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      pc('cleric', { pos: at(5, 7), initiativeBonus: 10 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'fighter', effect: { kind: 'grab', who: 'target' } });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'cleric', targetId: 'fighter', effect: { kind: 'shift', squares: 2, who: 'target' } });
    // THEN — it stays where it is, still held
    assert.deepEqual(xy(r.at('fighter').pos), { x: 5, y: 5 });
    assert.ok(holdOn(r, 'fighter', 'orc'));
  });

  it('the grabber that shifts to another square still beside the creature keeps its grab', () => {
    // RULE (RC p.231, Grabbed, wording from memory): the condition ends "if the creature ends up outside the range of
    // the grabbing power or effect"; ENGINE-SEMANTICS (Grab): it ends when the grabber "is no longer adjacent".
    // GIVEN — the fighter at (5,5) holds the orc at (6,5)
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    grab(r, 'fighter', 'orc');
    // WHEN — it shifts north to (5,4), still adjacent to the orc
    r.do({ type: 'Move', actorId: 'fighter', path: [cell(5, 4)], mode: 'shift' });
    assert.equal(gap(r.at('fighter'), r.at('orc')), 1);
    // THEN — the orc is still held
    assert.ok(holdOn(r, 'orc', 'fighter'), 'still in reach: the grab holds');
    assert.deepEqual(r.at('fighter').status.grabbing, ['orc']);
  });

  it('the grabber may end its grab as a free action', () => {
    // RULE (PHB p.290, Grab): "the enemy is immobilized until it escapes or you end the grab"; "You can end a grab as a
    // free action" (wording from memory).
    // GIVEN — the fighter holds the orc
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    grab(r, 'fighter', 'orc');
    const effectId = holdOn(r, 'orc', 'fighter')!.id;
    // WHEN — it lets go
    const leg = r.check({ type: 'EndEffect', actorId: 'fighter', effectId });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'free');
    const events = r.do({ type: 'EndEffect', actorId: 'fighter', effectId });
    // THEN — the orc is free, the fighter holds nobody, and the log has the release
    assert.equal(has(r.at('orc'), 'grabbed'), false);
    assert.deepEqual(r.at('fighter').status.grabbing, []);
    assert.ok(evs(events, 'GrabReleased').some(g => g.targetId === 'orc' && g.byId === 'fighter'));
  });

  it('the Grab action\'s hold is sustained with a minor action; unsustained it ends at the end of the grabber\'s next turn', () => {
    // RULE (ENGINE-SEMANTICS, Player verbs: `Grab`'s grabbed condition is "sustain minor by the grabber — `Sustain`
    // keeps it, an unsustained grab ends at the end of the grabber's next turn"; the Compendium's Grab, wording from
    // memory). A power's grab is not the Grab action's and needs no sustaining (grab-range-and-escape.test.ts).
    // GIVEN — the fighter grabs the orc in round 1
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    grab(r, 'fighter', 'orc');
    const effectId = holdOn(r, 'orc', 'fighter')!.id;
    assert.equal(holdOn(r, 'orc', 'fighter')!.duration.kind, 'sustain');
    r.endTurn();
    assert.ok(holdOn(r, 'orc', 'fighter'), 'the round it is made the grab needs nothing');
    r.untilTurn('fighter');
    // WHEN — round 2: sustained with a minor action
    const sustained = r.do({ type: 'Sustain', actorId: 'fighter', effectId });
    assert.equal(ev(sustained, 'Sustained').effectId, effectId);
    assert.equal(r.at('fighter').actions.minor, 0);
    r.endTurn();
    assert.ok(holdOn(r, 'orc', 'fighter'), 'sustained: it holds through round 2');
    r.untilTurn('fighter');
    // WHEN — round 3: not sustained
    const ended = r.endTurn();
    // THEN — it lapses at the end of that turn
    assert.equal(has(r.at('orc'), 'grabbed'), false);
    assert.deepEqual(r.at('fighter').status.grabbing, []);
    assert.ok(evs(ended, 'ConditionEnded').some(x => x.effectId === effectId && x.reason === 'notSustained'));
  });

  it('a dominated grabber lets go', () => {
    // RULE: see the todo.
    // GIVEN — the orc holds the fighter; a wizard dominates the orc
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20 }),
      pc('wizard', { pos: at(9, 5), initiativeBonus: 10 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'fighter', effect: { kind: 'grab', who: 'target' } });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'wizard', targetId: 'orc', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' } });
    // THEN — the fighter is free
    assert.equal(has(r.at('fighter'), 'grabbed'), false);
    assert.deepEqual(r.at('orc').status.grabbing, []);
  });
});

// ── Escaping ─────────────────────────────────────────────────────────────

describe('Escaping a grab', () => {
  it('a successful escape ends the grab; the free shift does not happen while another effect still immobilizes', () => {
    // RULE (PHB p.288 / RC p.243, Escape): success — the grab ends and the creature "can shift 1 square"; a shift is
    // still a move, and an immobilized creature cannot make it (PHB p.277).
    // GIVEN — the orc holds the fighter, and a separate effect immobilizes it (save ends)
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20, skills: { Athletics: 10 } }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'fighter', effect: { kind: 'grab', who: 'target' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'fighter', effect: { kind: 'condition', condition: 'immobilized', duration: 'saveEnds' } });
    // WHEN — it escapes
    r.d20(20);
    const events = r.do({ type: 'EscapeGrab', actorId: 'fighter', skill: 'athletics' });
    // THEN — free of the grab, still immobilized, still in its square, and no square asked of the seat
    assert.equal(ev(events, 'GrabEscaped').success, true);
    assert.equal(has(r.at('fighter'), 'grabbed'), false);
    assert.equal(has(r.at('fighter'), 'immobilized'), true);
    assert.deepEqual(xy(r.at('fighter').pos), { x: 5, y: 5 });
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'moveDestination').length, 0);
  });
});

// ── Moving a grabbed creature ────────────────────────────────────────────

describe('Moving a grabbed creature', () => {
  it('the drag provokes from the grabber\'s other enemies, never from the creature it drags', () => {
    // RULE (PHB p.290, Move a Grabbed Target, wording from memory): the grabber's own movement provokes as usual;
    // the grabbed creature is pulled — forced movement — and gets no opportunity attack of its own (ENGINE-SEMANTICS,
    // doctrine notes: "never gets an opportunity attack of its own — other adjacent enemies do").
    // WAS WRONG (silent), fixed here: the grabber stepped into the next square BEFORE the square it left was asked
    // for opportunity attacks, and the taker's melee basic attack was checked against the NEW square — a reach-1
    // enemy beside the old one was out of reach, so the drag provoked from nobody.
    // GIVEN — the fighter at (5,5) holds the orc at (6,5); a goblin at (5,6) is beside it too
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20, speed: 6 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0 }),
      monster('goblin', { pos: at(5, 6), initiativeBonus: 0, maxHp: 60 }),
    ]);
    grab(r, 'fighter', 'orc');
    r.endTurn();
    r.untilTurn('fighter');
    // WHEN — it drags the orc 2 squares north (up to half of speed 6)
    r.d20(19, 5, 5);
    const events = r.do({ type: 'MoveGrabbed', actorId: 'fighter', targetId: 'orc', path: pathTo(cell(5, 5), cell(5, 3)) });
    // THEN — the goblin provoked once; the orc never did
    const provoked = evs(events, 'OAProvoked');
    assert.deepEqual(provoked.map(p => p.byId), ['goblin'], JSON.stringify(provoked));
    assert.ok(!evs(events, 'OATaken').some(o => o.attackerId === 'orc'));
    assert.deepEqual(xy(r.at('fighter').pos), { x: 5, y: 3 });
    assert.equal(gap(r.at('fighter'), r.at('orc')), 1, 'the orc followed');
    assert.ok(holdOn(r, 'orc', 'fighter'));
  });

  it('a missed drag moves nobody, spends the standard action and keeps the grab', () => {
    // RULE (PHB p.290, Move a Grabbed Target): the move happens on a hit; a miss changes nothing else.
    const r = field([
      pc('fighter', { pos: at(5, 5), initiativeBonus: 20, speed: 6 }),
      monster('orc', { pos: at(6, 5), initiativeBonus: 0, defenses: { ac: 17, fort: 25, ref: 13, will: 12 } }),
    ]);
    grab(r, 'fighter', 'orc');
    r.endTurn();
    r.untilTurn('fighter');
    // WHEN — the Strength vs Fortitude roll misses
    r.d20(2);
    const events = r.do({ type: 'MoveGrabbed', actorId: 'fighter', targetId: 'orc', path: pathTo(cell(5, 5), cell(3, 5)) });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.deepEqual(xy(r.at('fighter').pos), { x: 5, y: 5 });
    assert.deepEqual(xy(r.at('orc').pos), { x: 6, y: 5 });
    assert.equal(r.at('fighter').actions.standard, 0);
    assert.ok(holdOn(r, 'orc', 'fighter'));
  });

  it('a dragged Large creature follows without sharing a square with its grabber', () => {
    // RULE (PHB p.290, Move a Grabbed Target): "you move up to half your speed and pull the grabbed target with you";
    // two creatures never share a space (PHB p.283, wording from memory — an enemy's space is blocked).
    // WAS WRONG, fixed here: the dragged creature's top-left square was set on the square the grabber's top-left had
    // left (`tg.pos = before`) — a Large creature dragged away from its west or north side landed on the grabber.
    // GIVEN — the fighter at (6,5) holds the Large ogre on its west, (4,5)–(5,6)
    const r = field([
      pc('fighter', { pos: at(6, 5), initiativeBonus: 20, speed: 6 }),
      monster('ogre', { pos: at(4, 5), size: 'large', initiativeBonus: 0, maxHp: 90 }),
    ]);
    grab(r, 'fighter', 'ogre');
    r.endTurn();
    r.untilTurn('fighter');
    // WHEN — it drags the ogre 2 squares east
    r.d20(19);
    r.do({ type: 'MoveGrabbed', actorId: 'fighter', targetId: 'ogre', path: pathTo(cell(6, 5), cell(8, 5)) });
    // THEN — the fighter moved, the ogre is beside it, not on it
    const f = r.at('fighter'), o = r.at('ogre');
    assert.deepEqual(xy(f.pos), { x: 8, y: 5 });
    assert.deepEqual(overlap(f, o), [], `ogre at ${JSON.stringify(xy(o.pos))}`);
    assert.equal(gap(f, o), 1);
    assert.ok(holdOn(r, 'ogre', 'fighter'));
  });

  it('a Large grabber drags a Medium creature beside its space, never into it', () => {
    // RULE: as above. WAS WRONG, fixed here: the fighter was set on the ogre's old top-left square, inside its new space.
    // GIVEN — the ogre (4,5)–(5,6) holds the fighter at (6,5)
    const r = field([
      monster('ogre', { pos: at(4, 5), size: 'large', initiativeBonus: 20, maxHp: 90, speed: 6 }),
      pc('fighter', { pos: at(6, 5), initiativeBonus: 0 }),
    ]);
    grab(r, 'ogre', 'fighter');
    r.endTurn();
    r.untilTurn('ogre');
    // WHEN — it drags the fighter 1 square west
    r.d20(19);
    r.do({ type: 'MoveGrabbed', actorId: 'ogre', targetId: 'fighter', path: [cell(3, 5)] });
    // THEN
    const f = r.at('fighter'), o = r.at('ogre');
    assert.deepEqual(xy(o.pos), { x: 3, y: 5 });
    assert.deepEqual(overlap(f, o), [], `fighter at ${JSON.stringify(xy(f.pos))}`);
    assert.equal(gap(f, o), 1);
    assert.ok(holdOn(r, 'fighter', 'ogre'));
  });

  it('the drag stops where the dragged Large creature\'s space cannot follow', () => {
    // RULE: as above — the pulled creature moves with the grabber, and no creature moves into a solid square (PHB
    // p.283, wording from memory). The grabber's own path is clear; the ogre's would run into a pillar at (7,6).
    // GIVEN — the fighter at (6,5) holds the Large ogre on its west, (4,5)–(5,6)
    const r = field([
      pc('fighter', { pos: at(6, 5), initiativeBonus: 20, speed: 6 }),
      monster('ogre', { pos: at(4, 5), size: 'large', initiativeBonus: 0, maxHp: 90 }),
    ], arena(16, 16, { blocked: [key(7, 6)] }));
    grab(r, 'fighter', 'ogre');
    r.endTurn();
    r.untilTurn('fighter');
    // WHEN — it drags the ogre 3 squares east
    r.d20(19);
    const events = r.do({ type: 'MoveGrabbed', actorId: 'fighter', targetId: 'ogre', path: pathTo(cell(6, 5), cell(9, 5)) });
    // THEN — one square: the next would put the ogre's space on the pillar; both stop together, still a grab
    const f = r.at('fighter'), o = r.at('ogre');
    assert.deepEqual(xy(f.pos), { x: 7, y: 5 });
    assert.deepEqual(xy(o.pos), { x: 5, y: 5 });
    assert.equal(ev(events, 'Moved').interrupted, true);
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
    assert.deepEqual(overlap(f, o), []);
    assert.ok(holdOn(r, 'ogre', 'fighter'));
  });
});
