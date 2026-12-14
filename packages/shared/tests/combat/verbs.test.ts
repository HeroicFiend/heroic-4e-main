/**
 * Rules battery — Session E player verbs: bull rush, grab, moving a grabbed
 * creature, hide, squeeze, jump, drop prone, ready an action, and attacking
 * (and attacking FROM) a conjuration.
 *
 * Contract: ENGINE-SEMANTICS.md (Session E verbs) + RC p.240–246 (the
 * "actions" chapter), p.152 (Stealth), p.182 (Athletics/jump), p.196 (ready).
 *
 *   npx tsx --test packages/shared/tests/combat/verbs.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, has, key, mba, monster, noEv, pathTo, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { Battlefield } from '../../src/combat/index.js';

/** The id of a combatant's nth power. */
const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** A straight-line jump/move path of `n` squares east of `from`. */
const east = (from: { x: number; y: number }, n: number): Array<{ x: number; y: number }> =>
  Array.from({ length: n }, (_, i) => ({ x: from.x + i + 1, y: from.y }));

// ── Bull rush (RC p.240) ─────────────────────────────────────────────────

describe('BullRush — Strength vs Fortitude, push 1 and follow', () => {
  const field = (over: Partial<Battlefield> = {}): Battlefield => arena(12, 12, over);

  function setup(over: { follow?: boolean } = {}) {
    void over;
    return runner(encounter({
      battlefield: field(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
  }

  it('a hit pushes the target one square and the attacker shifts into the vacated square', () => {
    // GIVEN — hero (Str 18, +4) beside an orc (Fort 15)
    const r = setup();
    r.start();
    // WHEN — 18 + 4 = 22 vs Fortitude 15
    r.d20(18);
    const events = r.do({ type: 'BullRush', actorId: 'hero', targetId: 'orc' });
    // THEN
    const push = ev(events, 'ForcedMoved');
    assert.equal(push.targetId, 'orc');
    assert.equal(push.move, 'push');
    assert.equal(push.squares, 1);
    const shift = ev(events, 'Shifted');
    assert.equal(shift.combatantId, 'hero');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 3, y: 2 });
    assert.equal(r.at('orc').pos.x, 4);
    assert.equal(ev(events, 'ActionSpent').action, 'standard');
  });

  it('follow: false leaves the attacker where it stands', () => {
    // GIVEN
    const r = setup();
    r.start();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'BullRush', actorId: 'hero', targetId: 'orc', follow: false });
    // THEN
    assert.equal(evs(events, 'ForcedMoved').length, 1);
    noEv(events, 'Shifted');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 2, y: 2 });
    assert.equal(r.at('orc').pos.x, 4);
  });

  it('a miss moves nobody', () => {
    // GIVEN
    const r = setup();
    r.start();
    // WHEN — 2 + 4 = 6 vs Fortitude 15
    r.d20(2);
    const events = r.do({ type: 'BullRush', actorId: 'hero', targetId: 'orc' });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    noEv(events, 'ForcedMoved');
    noEv(events, 'Shifted');
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 3, y: 2 });
  });

  it('refused against a target that is not adjacent', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: field(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'BullRush', actorId: 'hero', targetId: 'orc' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /not adjacent/.test(x)), leg.reasons.join('; '));
  });

  it('refused against a creature more than one size larger', () => {
    // GIVEN — a Huge giant beside a Medium hero
    const r = runner(encounter({
      battlefield: field(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('giant', { pos: { x: 3, y: 2, elev: 0 }, size: 'huge', initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'BullRush', actorId: 'hero', targetId: 'giant' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /too big to bull rush/.test(x)), leg.reasons.join('; '));
  });
});

// ── Grab (RC p.243) ──────────────────────────────────────────────────────

describe('Grab — Strength vs Reflex, sustained as a minor action', () => {
  function setup() {
    return runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
  }

  it('a hit grabs the target and the grab is sustained with a minor action', () => {
    // GIVEN
    const r = setup();
    r.start();
    // WHEN — 12 + 4 = 16 vs Reflex 13
    r.d20(12);
    const events = r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // THEN
    const grabbed = ev(events, 'Grabbed');
    assert.equal(grabbed.targetId, 'orc');
    assert.equal(grabbed.byId, 'hero');
    const inst = r.at('orc').conditions.find(c => c.kind === 'grabbed');
    assert.ok(inst, 'the orc carries a grabbed condition');
    assert.equal(inst!.duration.kind, 'sustain');
    assert.equal((inst!.duration as { action: string }).action, 'minor');
    assert.equal((inst!.duration as { ownerId: string }).ownerId, 'hero');
    assert.deepEqual(r.at('hero').status.grabbing, ['orc']);
  });

  it('a sustained grab survives the grabber\'s next turn', () => {
    // GIVEN — grabbed in round 1
    const r = setup();
    r.start();
    r.d20(12);
    const grab = r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    const effectId = ev(grab, 'ConditionApplied').effectId;
    r.endTurn();
    r.untilTurn('hero');
    // WHEN — the hero spends a minor to sustain, then ends the turn
    const sustained = r.do({ type: 'Sustain', actorId: 'hero', effectId });
    const end = r.endTurn();
    // THEN
    assert.equal(ev(sustained, 'Sustained').effectId, effectId);
    assert.equal(evs(end, 'ConditionEnded').filter(c => c.kind === 'grabbed').length, 0);
    assert.equal(has(r.at('orc'), 'grabbed'), true);
  });

  it('an unsustained grab ends at the end of the grabber\'s next turn', () => {
    // GIVEN
    const r = setup();
    r.start();
    r.d20(12);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.endTurn();
    r.untilTurn('hero');
    // WHEN — the hero does nothing about it
    const end = r.endTurn();
    // THEN
    const ended = evs(end, 'ConditionEnded').filter(c => c.kind === 'grabbed');
    assert.equal(ended.length, 1, 'the grab lapses');
    assert.equal(ended[0].reason, 'notSustained');
    assert.equal(has(r.at('orc'), 'grabbed'), false);
    assert.deepEqual(r.at('hero').status.grabbing, []);
  });

  it('the grabbed creature can still escape', () => {
    // GIVEN
    const r = setup();
    r.start();
    r.d20(12);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    r.endTurn();
    // WHEN — the orc rolls a 20 to escape
    r.d20(20);
    const events = r.do({ type: 'EscapeGrab', actorId: 'orc', skill: 'athletics' });
    // THEN
    const escaped = ev(events, 'GrabEscaped');
    assert.equal(escaped.success, true);
    assert.equal(escaped.fromId, 'hero');
    assert.equal(has(r.at('orc'), 'grabbed'), false);
  });

  it('refused against a creature more than one size larger', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('giant', { pos: { x: 3, y: 2, elev: 0 }, size: 'huge', initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'Grab', actorId: 'hero', targetId: 'giant' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /more than one size larger/.test(x)), leg.reasons.join('; '));
  });
});

// ── Move a grabbed creature (RC p.243) ───────────────────────────────────

describe('MoveGrabbed — half speed, the grabbed creature comes along', () => {
  function grabbed(): Runner {
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
        monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.d20(12);
    r.do({ type: 'Grab', actorId: 'hero', targetId: 'orc' });
    // The grab spent the standard action; come back next round for the drag.
    r.endTurn();
    r.untilTurn('hero');
    return r;
  }

  it('a hit drags the grabbed creature along', () => {
    // GIVEN — hero speed 6 (half = 3), grabbing the orc
    const r = grabbed();
    // WHEN — Str vs Fort: 18 + 4 = 22 vs 15; the hero walks two squares west
    r.d20(18);
    const events = r.do({ type: 'MoveGrabbed', actorId: 'hero', targetId: 'orc', path: [cell(3, 2), cell(2, 2)] });
    // THEN
    const dragged = evs(events, 'ForcedMoved').find(f => f.label === 'dragged along');
    assert.ok(dragged, `expected a "dragged along" ForcedMoved; saw ${evs(events, 'ForcedMoved').map(f => f.label).join(', ') || '(none)'}`);
    assert.equal(dragged!.targetId, 'orc');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 2, y: 2 });
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 3, y: 2 });
    assert.deepEqual(r.at('hero').status.grabbing, ['orc']);
  });

  it('the target is still grabbed after being dragged', () => {
    // GIVEN
    const r = grabbed();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'MoveGrabbed', actorId: 'hero', targetId: 'orc', path: [cell(3, 2), cell(2, 2)] });
    // THEN — the grab that was dragged is still a grab
    assert.equal(evs(events, 'ConditionEnded').filter(c => c.kind === 'grabbed').length, 0);
    assert.equal(has(r.at('orc'), 'grabbed'), true);
  });

  it('a miss leaves both creatures where they stand', () => {
    // GIVEN
    const r = grabbed();
    // WHEN — 2 + 4 = 6 vs Fortitude 15
    r.d20(2);
    const events = r.do({ type: 'MoveGrabbed', actorId: 'hero', targetId: 'orc', path: [cell(3, 2)] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    noEv(events, 'Moved');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 4, y: 2 });
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 5, y: 2 });
  });

  it('refused beyond half speed', () => {
    // GIVEN — speed 6, so at most three squares
    const r = grabbed();
    // WHEN — four squares asked for
    const leg = r.check({ type: 'MoveGrabbed', actorId: 'hero', targetId: 'orc', path: [cell(3, 2), cell(2, 2), cell(1, 2), cell(1, 3)] });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /half speed/.test(x)), leg.reasons.join('; '));
  });

  it('refused when the actor is not grabbing that creature', () => {
    // GIVEN — no grab at all
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
        monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'MoveGrabbed', actorId: 'hero', targetId: 'orc', path: [cell(3, 2)] });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /not grabbing/.test(x)), leg.reasons.join('; '));
  });
});

// ── Hide (RC p.152) ──────────────────────────────────────────────────────

describe('Hide — Stealth against the best passive Perception, cover or concealment required', () => {
  /** Concealment at (3,2); the orc watches from the east. */
  // 0.8.340 (RC p.152): TOTAL concealment — plain concealment keeps a creature hidden but no longer lets it hide.
  const murk = (cells: string[] = [key(3, 2)]): Battlefield => arena(12, 12, { totalConcealment: cells });

  function setup(over: { heroPos?: { x: number; y: number }; orcPos?: { x: number; y: number }; cells?: string[] } = {}): Runner {
    return runner(encounter({
      battlefield: murk(over.cells),
      combatants: [
        pc('hero', { pos: { x: over.heroPos?.x ?? 2, y: over.heroPos?.y ?? 2, elev: 0 }, initiativeBonus: 10, skills: { Stealth: 10 }, speed: 6 }),
        monster('orc', { pos: { x: over.orcPos?.x ?? 8, y: over.orcPos?.y ?? 2, elev: 0 }, initiativeBonus: 0, perception: 10 }),
      ],
    }));
  }

  it('a move into concealment plus a beaten passive Perception hides the creature', () => {
    // GIVEN — concealment at (3,2); orc passive Perception 20
    const r = setup();
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    // WHEN — Stealth 10 + 15 = 25 vs DC 20
    r.d20(15);
    const events = r.do({ type: 'Hide', actorId: 'hero' });
    // THEN
    const check = ev(events, 'SkillChecked');
    assert.equal(check.skill, 'Stealth');
    assert.equal(check.dc, 20);
    assert.equal(check.total, 25);
    assert.equal(check.success, true);
    assert.equal(ev(events, 'Hidden').combatantId, 'hero');
    assert.equal(r.at('hero').status.hidden, true);
    assert.equal(has(r.at('hero'), 'hidden'), true);
  });

  it('a hidden creature cannot be targeted', () => {
    // GIVEN
    const r = setup();
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    r.d20(15);
    r.do({ type: 'Hide', actorId: 'hero' });
    // WHEN
    const leg = r.check({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /is hidden/.test(x)), leg.reasons.join('; '));
  });

  it('attacking gives the hidden creature away', () => {
    // GIVEN — hidden at (3,2) beside the orc at (4,2)
    const r = setup({ orcPos: { x: 4, y: 2 } });
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    r.d20(15);
    r.do({ type: 'Hide', actorId: 'hero' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const revealed = ev(events, 'Revealed');
    assert.equal(revealed.combatantId, 'hero');
    assert.equal(revealed.reason, 'attacked');
    assert.equal(r.at('hero').status.hidden, false);
  });

  it('walking out of concealment into a clear view gives the hidden creature away', () => {
    // GIVEN — hidden at (3,2)
    const r = setup();
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    r.d20(15);
    r.do({ type: 'Hide', actorId: 'hero' });
    assert.equal(r.at('hero').status.hidden, true);
    // WHEN — one step east, into the open, in plain view of the orc
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(4, 2)], mode: 'walk' });
    // THEN
    const revealed = ev(events, 'Revealed');
    assert.equal(revealed.reason, 'lost cover');
    assert.equal(r.at('hero').status.hidden, false);
  });

  it('moving more than two squares costs −5 on the check', () => {
    // GIVEN — three squares to reach the concealment
    const r = setup({ heroPos: { x: 6, y: 2 } });
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(5, 2), cell(4, 2), cell(3, 2)], mode: 'walk' });
    // WHEN — Stealth 10 − 5 + 15 = 20 vs DC 20 (exactly enough)
    r.d20(15);
    const events = r.do({ type: 'Hide', actorId: 'hero' });
    // THEN
    assert.equal(ev(events, 'SkillChecked').total, 20);
    assert.equal(ev(events, 'SkillChecked').success, true);
  });

  it("a pillar that takes the hider out of the watcher's sight is enough (0.8.340: partial cover from it is not)", () => {
    // GIVEN — a wall section at x = 5 (y 1–3) between hero and orc; the hero steps directly behind it, out of its sight
    // (a lone block gives partial cover only — every corner line slips past it)
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(5, 1), key(5, 2), key(5, 3)] }),
      combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, skills: { Stealth: 10 }, speed: 6 }),
        monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, perception: 10 }),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(4, 2)], mode: 'walk' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Hide', actorId: 'hero' });
    // THEN
    assert.equal(ev(events, 'SkillChecked').success, true);
    assert.equal(r.at('hero').status.hidden, true);
  });

  it('a battlefield SUPERIOR cover square is cover enough to hide behind (0.8.340: plain cover is not)', () => {
    // GIVEN — a superior cover square at (3,2)
    const r = runner(encounter({
      battlefield: arena(12, 12, { superiorCover: [key(3, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, skills: { Stealth: 10 }, speed: 6 }),
        monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, perception: 10 }),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    // WHEN
    const leg = r.check({ type: 'Hide', actorId: 'hero' });
    // THEN
    assert.equal(leg.legal, true, leg.reasons.join('; '));
  });

  it('refused while an enemy has a clear view', () => {
    // GIVEN — the hero stands in the open
    const r = setup();
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    // WHEN
    const leg = r.check({ type: 'Hide', actorId: 'hero' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /sees you plainly/.test(x)), leg.reasons.join('; '));
  });

  it('refused without a move this turn, and only one Stealth check per turn', () => {
    // GIVEN — the hero is standing in concealment but has not moved
    const r = setup({ heroPos: { x: 3, y: 2 } });
    r.start();
    // WHEN
    const still = r.check({ type: 'Hide', actorId: 'hero' });
    // THEN
    assert.equal(still.legal, false);
    assert.ok(still.reasons.some(x => /hide at the end of a move/.test(x)), still.reasons.join('; '));
    // AND — after a move and a failed check, no second try this turn
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 3), cell(3, 2)], mode: 'walk' });
    r.d20(2);
    const failed = r.do({ type: 'Hide', actorId: 'hero' });
    assert.equal(ev(failed, 'SkillChecked').success, false);
    const again = r.check({ type: 'Hide', actorId: 'hero' });
    assert.equal(again.legal, false);
    assert.ok(again.reasons.some(x => /one Stealth check per turn/.test(x)), again.reasons.join('; '));
  });
});

// ── Squeeze (RC p.201) ───────────────────────────────────────────────────

describe('Move mode "squeeze" — half speed, −5 to attacks and grants combat advantage', () => {
  /** A wall across x = 5 with a one-square gap at (5,5). */
  function corridor(): Battlefield {
    const blocked: string[] = [];
    for (let y = 1; y <= 10; y++) if (y !== 5) blocked.push(key(5, y));
    return arena(12, 12, { blocked });
  }

  it('a Large creature squeezes through a one-square gap and stays squeezing while it does not fit', () => {
    // GIVEN — a Large ogre (2×2) west of a wall with a single gap
    const r = runner(encounter({
      battlefield: corridor(),
      combatants: [
        monster('ogre', { pos: { x: 3, y: 4, elev: 0 }, size: 'large', side: 'party', controller: 'host', initiativeBonus: 10, speed: 6 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    assert.equal(r.at('ogre').sizeCells, 2);
    // WHEN — walking is impossible; squeezing is not
    const walk = r.check({ type: 'Move', actorId: 'ogre', path: [cell(4, 5), cell(5, 5)], mode: 'walk' });
    const events = r.do({ type: 'Move', actorId: 'ogre', path: [cell(4, 5), cell(5, 5)], mode: 'squeeze' });
    // THEN
    assert.equal(walk.legal, false, 'the full footprint cannot pass the gap');
    assert.deepEqual({ x: r.at('ogre').pos.x, y: r.at('ogre').pos.y }, { x: 5, y: 5 });
    assert.equal(has(r.at('ogre'), 'squeezing'), true);
    assert.equal(evs(events, 'ConditionApplied').some(c => c.kind === 'squeezing'), true);
  });

  it('squeezing is half speed', () => {
    // GIVEN — speed 6, so at most three squares of squeezing
    const r = runner(encounter({
      battlefield: corridor(),
      combatants: [
        monster('ogre', { pos: { x: 1, y: 5, elev: 0 }, size: 'large', side: 'party', controller: 'host', initiativeBonus: 10, speed: 6 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const three = r.check({ type: 'Move', actorId: 'ogre', path: [cell(2, 5), cell(3, 5), cell(4, 5)], mode: 'squeeze' });
    const four = r.check({ type: 'Move', actorId: 'ogre', path: [cell(2, 5), cell(3, 5), cell(4, 5), cell(5, 5)], mode: 'squeeze' });
    // THEN
    assert.equal(three.legal, true, three.reasons.join('; '));
    assert.equal(four.legal, false, 'a fourth square is beyond half speed');
  });

  it('a squeezing creature attacks at −5 and grants combat advantage', () => {
    // GIVEN — the ogre squeezed into the gap, an orc on the far side
    // 0.8.354 (squeezeSpace1110.ts): the squeezed ogre at (5,5) fills that ONE square (RC p.203) — the orc stands at (6,5),
    // beside it. (0.8.353 still counted the whole 2×2 as its space, so the orc had to stand at (7,5) to be beside it.)
    const r = runner(encounter({
      battlefield: corridor(),
      combatants: [
        monster('ogre', { pos: { x: 3, y: 4, elev: 0 }, size: 'large', side: 'party', controller: 'host', initiativeBonus: 10, speed: 6, powers: [mba(8, '1d8+4', { id: 'ogre-club' })] }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, powers: [mba(8, '1d8+3', { id: 'orc-axe' })] }),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'ogre', path: [cell(4, 5), cell(5, 5)], mode: 'squeeze' });
    assert.equal(has(r.at('ogre'), 'squeezing'), true);
    // WHEN — the ogre swings at the orc
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ogre', powerId: 'ogre-club', targetIds: ['orc'] });
    // THEN
    const resolved = ev(events, 'AttackResolved');
    assert.ok(resolved.terms.some(t => t.label === 'squeezing' && t.value === -5), JSON.stringify(resolved.terms));
    // AND — the orc's swing back has combat advantage
    r.endTurn();
    r.d20(15);
    const back = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['ogre'] });
    assert.equal(ev(back, 'AttackResolved').ca, true);
  });

  it('the squeeze ends when the move ends somewhere the whole footprint fits', () => {
    // GIVEN — the ogre squeezes through and keeps going into open floor
    const r = runner(encounter({
      battlefield: corridor(),
      combatants: [
        monster('ogre', { pos: { x: 4, y: 5, elev: 0 }, size: 'large', side: 'party', controller: 'host', initiativeBonus: 10, speed: 10 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN — through the gap and one square past it, where 2×2 fits again
    const events = r.do({ type: 'Move', actorId: 'ogre', path: [cell(5, 5), cell(6, 5)], mode: 'squeeze' });
    // THEN
    assert.deepEqual({ x: r.at('ogre').pos.x, y: r.at('ogre').pos.y }, { x: 6, y: 5 });
    assert.equal(has(r.at('ogre'), 'squeezing'), false);
    const ended = evs(events, 'ConditionEnded').filter(c => c.kind === 'squeezing');
    assert.equal(ended.length, 1);
    assert.equal(ended[0].reason, 'moved');
  });
});

// ── Jump (RC p.182) ──────────────────────────────────────────────────────

describe('Jump — Athletics ÷ 10 squares, doubled with a running start', () => {
  function jumper(bf?: Battlefield): Runner {
    return runner(encounter({
      battlefield: bf ?? arena(12, 12),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, skills: { Athletics: 10 }, speed: 6 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
  }

  it('a cleared jump lands at the end of the path', () => {
    // GIVEN
    const r = jumper();
    r.start();
    // WHEN — Athletics 10 + 10 = 20 → 2 squares, and 2 squares are asked for
    r.d20(10);
    const events = r.do({ type: 'Jump', actorId: 'hero', path: east(cell(2, 2), 2) });
    // THEN
    const jumped = ev(events, 'Jumped');
    assert.deepEqual(
      { squares: jumped.squares, distance: jumped.distance, cleared: jumped.cleared, runningStart: jumped.runningStart },
      { squares: 2, distance: 2, cleared: true, runningStart: false },
    );
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 4, y: 2 });
    assert.equal(ev(events, 'ActionSpent').action, 'move');
  });

  it('a running start doubles the distance', () => {
    // GIVEN — two squares of run-up first
    const r = jumper();
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2), cell(4, 2)], mode: 'walk' });
    // WHEN — Athletics 10 + 10 = 20 → 20/5 = 4 squares
    r.d20(10);
    const events = r.do({ type: 'Jump', actorId: 'hero', path: east(cell(4, 2), 4) });
    // THEN
    const jumped = ev(events, 'Jumped');
    assert.equal(jumped.runningStart, true);
    assert.equal(jumped.distance, 4);
    assert.equal(jumped.cleared, true);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 8, y: 2 });
  });

  it('a cleared jump skips the hazard it flies over', () => {
    // GIVEN — a brazier at (3,2)
    const r = jumper(arena(12, 12, { hazard: [key(3, 2)], hazardDamage: { [key(3, 2)]: { amount: 5 } } }));
    r.start();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Jump', actorId: 'hero', path: east(cell(2, 2), 2) });
    // THEN
    assert.equal(ev(events, 'Jumped').cleared, true);
    noEv(events, 'HazardEntered');
    assert.equal(r.at('hero').hp, r.at('hero').maxHp);
  });

  it('a short jump over a pit lands in it', () => {
    // GIVEN — a four-square pit at (3,2)
    const r = jumper(arena(12, 12, { fallDepth: { [key(3, 2)]: 4 } }));
    r.start();
    // WHEN — Athletics 10 + 1 = 11 → 1 square, but the pit is 2 squares across
    r.d20(1);
    const events = r.do({ type: 'Jump', actorId: 'hero', path: east(cell(2, 2), 2) });
    // THEN
    const jumped = ev(events, 'Jumped');
    assert.equal(jumped.cleared, false);
    assert.equal(jumped.distance, 1);
    const fell = ev(events, 'Fell');
    assert.equal(fell.combatantId, 'hero');
    assert.equal(fell.squares, 4);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 3, y: 2 });
    assert.equal(has(r.at('hero'), 'prone'), true);
  });

  it('refused when the path is not a straight line', () => {
    // GIVEN
    const r = jumper();
    r.start();
    // WHEN — east then north-east
    const leg = r.check({ type: 'Jump', actorId: 'hero', path: [cell(3, 2), cell(4, 3)] });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /straight line/.test(x)), leg.reasons.join('; '));
  });

  it('refused when the landing square is occupied', () => {
    // GIVEN — the orc stands on the landing square
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, skills: { Athletics: 10 } }),
        monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'Jump', actorId: 'hero', path: east(cell(2, 2), 2) });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /cannot land there/.test(x)), leg.reasons.join('; '));
  });
});

// ── Drop prone (RC p.244) ────────────────────────────────────────────────

describe('FallProne — a free action', () => {
  function setup(): Runner {
    return runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
  }

  it('drops the creature prone at no action cost', () => {
    // GIVEN
    const r = setup();
    r.start();
    const before = { ...r.at('hero').actions };
    // WHEN
    const events = r.do({ type: 'FallProne', actorId: 'hero' });
    // THEN
    assert.equal(ev(events, 'ConditionApplied').kind, 'prone');
    assert.equal(has(r.at('hero'), 'prone'), true);
    assert.equal(r.at('hero').actions.standard, before.standard);
    assert.equal(r.at('hero').actions.move, before.move);
    assert.equal(r.at('hero').actions.minor, before.minor);
  });

  it('refused when the creature is already prone', () => {
    // GIVEN
    const r = setup();
    r.start();
    r.do({ type: 'FallProne', actorId: 'hero' });
    // WHEN
    const leg = r.check({ type: 'FallProne', actorId: 'hero' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /already prone/.test(x)), leg.reasons.join('; '));
  });
});

// ── Ready an action (RC p.196) ───────────────────────────────────────────

describe('Ready — the trigger vocabulary', () => {
  const bow = (): PowerDef => power({
    id: 'pw-ready-shot', name: 'Readied Shot', keywords: ['weapon'],
    area: { kind: 'ranged', range: 10, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '1d10+3', type: [] } }],
    noProvoke: true,
  });

  function setup(over: { heroPos?: { x: number; y: number }; orcPos?: { x: number; y: number }; bf?: Battlefield } = {}): Runner {
    return runner(encounter({
      battlefield: over.bf ?? arena(12, 12),
      combatants: [
        pc('hero', { pos: { x: over.heroPos?.x ?? 2, y: over.heroPos?.y ?? 2, elev: 0 }, initiativeBonus: 10, powers: [bow()] }),
        monster('orc', { pos: { x: over.orcPos?.x ?? 8, y: over.orcPos?.y ?? 2, elev: 0 }, initiativeBonus: 0, speed: 8 }),
      ],
    }));
  }

  it('enemyEndsAdjacent fires when the enemy finishes its move next to the readier', () => {
    // GIVEN
    const r = setup();
    r.start();
    const readied = r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyEndsAdjacent', powerId: 'pw-ready-shot' });
    assert.equal(ev(readied, 'Readied').trigger, 'enemyEndsAdjacent');
    r.endTurn();
    // WHEN — the orc walks up and stops beside the hero
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(8, 2), cell(3, 2)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'ReadiedTriggered').combatantId, 'hero');
    const declared = evs(events, 'AttackDeclared').find(a => a.attackerId === 'hero');
    assert.ok(declared, 'the readied power fires');
    assert.deepEqual(declared!.targetIds, ['orc']);
    // AND — the readier now acts just before the creature that triggered it
    const order = evs(events, 'OrderSet').at(-1);
    assert.ok(order, 'the order is rebuilt');
    assert.ok(order!.order.indexOf('hero') < order!.order.indexOf('orc'), order!.order.join(' > '));
  });

  it('enemyEntersReach fires as the enemy steps into reach', () => {
    // GIVEN
    const r = setup();
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyEntersReach', powerId: 'pw-ready-shot' });
    r.endTurn();
    // WHEN — the orc walks past the hero and keeps going
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(8, 2), cell(3, 2)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'ReadiedTriggered').combatantId, 'hero');
  });

  it('enemyEntersReach does not fire while the enemy stays out of reach', () => {
    // GIVEN
    const r = setup();
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyEntersReach', powerId: 'pw-ready-shot' });
    r.endTurn();
    // WHEN — the orc shuffles two squares, still far away
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(8, 2), cell(6, 2)), mode: 'walk' });
    // THEN
    noEv(events, 'ReadiedTriggered');
    assert.ok(r.at('hero').actions.readied, 'the readied action is still held');
  });

  it('attacksMe fires after the enemy attacks the readier', () => {
    // GIVEN — the orc stands beside the hero
    const r = setup({ orcPos: { x: 3, y: 2 } });
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'attacksMe', powerId: 'pw-ready-shot' });
    r.endTurn();
    // WHEN — the orc swings at the hero, then the readied shot answers
    r.d20(5, 15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(ev(events, 'ReadiedTriggered').combatantId, 'hero');
    assert.ok(evs(events, 'AttackDeclared').some(a => a.attackerId === 'hero' && a.targetIds.includes('orc')));
  });

  it('enemyMoves fires on any completed enemy move', () => {
    // GIVEN
    const r = setup();
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyMoves', powerId: 'pw-ready-shot' });
    r.endTurn();
    // WHEN — the orc moves two squares, nowhere near the hero
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(8, 2), cell(8, 4)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'ReadiedTriggered').combatantId, 'hero');
  });

  it('doorOpens fires when a creature opens a door', () => {
    // GIVEN — a closed door at (6,2), the orc beside it
    const bf = arena(12, 12, {});
    bf.doors = [{ id: 'door-1', cells: [cell(6, 2)], state: 'closed', rooms: ['west', 'east'] }];
    const r = setup({ bf, orcPos: { x: 7, y: 2 } });
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'doorOpens', powerId: 'pw-ready-shot' });
    r.endTurn();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'OpenDoor', actorId: 'orc', doorId: 'door-1' });
    // THEN
    assert.equal(ev(events, 'DoorOpened').doorId, 'door-1');
    assert.equal(ev(events, 'ReadiedTriggered').combatantId, 'hero');
  });

  it('creatureActs fires at the named creature\'s turn, and only that one', () => {
    // GIVEN — two orcs; the hero waits for the far one
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [bow()] }),
        monster('orc-a', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 5 }),
        monster('orc-b', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'creatureActs', powerId: 'pw-ready-shot', creatureId: 'orc-b' });
    // WHEN — orc-a's turn starts (no trigger), then orc-b's
    const first = r.endTurn();
    noEv(first, 'ReadiedTriggered');
    r.d20(15);
    const second = r.endTurn();
    // THEN
    assert.equal(ev(second, 'ReadiedTriggered').combatantId, 'hero');
    assert.ok(evs(second, 'AttackDeclared').some(a => a.attackerId === 'hero' && a.targetIds.includes('orc-b')));
  });

  it('creatureActs is refused without a named creature', () => {
    // GIVEN
    const r = setup();
    r.start();
    // WHEN
    const leg = r.check({ type: 'Ready', actorId: 'hero', trigger: 'creatureActs', powerId: 'pw-ready-shot' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /name the creature/.test(x)), leg.reasons.join('; '));
  });

  it('refused with a power the readier does not have', () => {
    // GIVEN
    const r = setup();
    r.start();
    // WHEN
    const leg = r.check({ type: 'Ready', actorId: 'hero', trigger: 'enemyEndsAdjacent', powerId: 'pw-nonesuch' });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /no such power to ready/.test(x)), leg.reasons.join('; '));
  });
});

// ── Conjurations (RC p.216) ──────────────────────────────────────────────

describe('AttackConjuration and attacking from a conjuration', () => {
  const sphere = (): PowerDef => power({
    id: 'pw-sphere', name: 'Flaming Sphere', usage: { kind: 'daily' }, keywords: ['conjuration', 'fire'],
    action: 'standard', area: { kind: 'areaBurst', size: 0, within: 10 }, targets: { count: 'one', filter: 'creature' },
    sustain: 'minor',
    effect: [{
      kind: 'conjure', label: 'Flaming Sphere', shape: { kind: 'areaBurst', size: 0, within: 10 }, duration: 'sustainMinor',
      attackable: { hp: 10, defenses: { ac: 12, fort: 10, ref: 10, will: 10 } },
      attack: power({
        id: 'pw-sphere-attack', name: 'Sphere Flare', keywords: ['fire'],
        area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
        attack: { vs: 'ref', bonus: 8, kind: 'melee' },
        hit: [{ kind: 'damage', damage: { dice: '1d6', flat: 4, type: ['fire'] } }],
      }),
    }],
  });

  function conjured(): Runner {
    const r = runner(encounter({
      combatants: [
        pc('wizard', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, className: 'wizard', role: 'controller', powers: [sphere(), mba(8, '1d4+2', { id: 'wiz-dagger' })] }),
        monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'pw-sphere', origin: cell(6, 5) });
    return r;
  }

  it('an attackable conjuration takes damage and is destroyed at 0', () => {
    // GIVEN — a sphere with 10 hp beside the orc
    const r = conjured();
    const cjId = r.state.conjurations[0].id;
    r.endTurn();
    // WHEN — the orc smashes it twice (AC 12, +6 vs the sphere)
    r.d20(20);
    const first = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: pid(r, 'orc'), conjurationId: cjId });
    // THEN
    const dmg = ev(first, 'ConjurationDamaged');
    assert.equal(dmg.conjurationId, cjId);
    assert.ok(dmg.amount > 0, 'the swing hurts it');
    if (!dmg.destroyed) {
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'orc', hp: r.at('orc').hp });
      r.state.conjurations[0].attackable!.hp = 1;
      r.d20(20);
      const second = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: pid(r, 'orc'), conjurationId: cjId });
      assert.equal(ev(second, 'ConjurationDamaged').destroyed, true);
      assert.equal(ev(second, 'ConjurationEnded').reason, 'destroyed');
    } else {
      assert.equal(ev(first, 'ConjurationEnded').reason, 'destroyed');
    }
    assert.equal(r.state.conjurations.length, 0);
  });

  it('a miss leaves the conjuration untouched', () => {
    // GIVEN
    const r = conjured();
    const cjId = r.state.conjurations[0].id;
    r.endTurn();
    // WHEN — a natural 1
    r.d20(1);
    const events = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: pid(r, 'orc'), conjurationId: cjId });
    // THEN
    noEv(events, 'ConjurationDamaged');
    assert.equal(r.state.conjurations[0].attackable!.hp, 10);
  });

  it('refused against a conjuration out of reach', () => {
    // GIVEN — the wizard's melee dagger, five squares from the sphere
    const r = conjured();
    // WHEN
    const leg = r.check({ type: 'AttackConjuration', actorId: 'wizard', powerId: 'wiz-dagger', conjurationId: r.state.conjurations[0].id });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /out of range/.test(x)), leg.reasons.join('; '));
  });

  it('the conjuration\'s own attack reaches from the conjuration\'s square', () => {
    // GIVEN — the sphere at (6,5), the orc at (7,5), the wizard five squares away
    const r = conjured();
    r.endTurn();
    r.untilTurn('wizard');
    // WHEN — the wizard spends the action; the sphere makes the melee attack
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'wizard', powerId: 'pw-sphere-attack', targetIds: ['orc'], options: { fromConjurationId: r.state.conjurations[0].id } });
    // THEN
    const declared = ev(events, 'AttackDeclared');
    assert.equal(declared.powerName, 'Sphere Flare');
    assert.deepEqual(declared.targetIds, ['orc']);
    assert.equal(ev(events, 'AttackResolved').outcome === 'miss', false);
    assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'));
  });

  it('the conjuration\'s attack cannot reach a creature far from the conjuration', () => {
    // GIVEN — the orc moved away from the sphere
    const r = conjured();
    r.endTurn();
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(7, 5), cell(9, 9)), mode: 'walk' });
    r.untilTurn('wizard');
    // WHEN
    const leg = r.check({ type: 'Attack', actorId: 'wizard', powerId: 'pw-sphere-attack', targetIds: ['orc'], options: { fromConjurationId: r.state.conjurations[0].id } });
    // THEN
    assert.equal(leg.legal, false, JSON.stringify(leg.reasons));
    assert.ok(leg.reasons.some(x => /out of reach/.test(x)), leg.reasons.join('; '));
  });
});
