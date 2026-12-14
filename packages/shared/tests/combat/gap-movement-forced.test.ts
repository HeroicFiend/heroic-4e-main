/**
 * GAP HUNT (pass69) — forced movement: push, pull, slide.
 *
 * Area: direction rules, what stops a forced move, the terrain it ignores,
 * the conditions that block it, the grabs it ends and the falls it causes.
 * Contract: ENGINE-SEMANTICS.md (Movement / forced movement) + RC p.211,
 * PHB p.285. Findings: rules-compiler/pass69-gaps-movement.md.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-movement-forced.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, has, key, monster, noEv, pc, rect, runner,
  type Runner,
} from './harness.js';

/** Orc source at (2,5); hero at (5,5) is the one shoved. */
function shoveField(extra: Parameters<typeof arena>[2] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14, extra),
    combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ],
  }));
  r.start();
  return r;
}

const shove = (r: Runner, move: 'push' | 'pull' | 'slide', squares: number, targetId = 'hero') =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId, effect: { kind: 'forcedMove', move, squares, ...(move === 'slide' ? { chooser: 'engine' as const } : {}) }, sourceId: 'orc' });

describe('GAP69 — direction rules (RC p.211)', () => {
  it('every square of a push takes the target farther from the source', () => {
    // RULE (RC p.211, Push): "Each square of the push must move the target
    // farther away from the source of the forced movement."
    // GIVEN
    const r = shoveField();
    // WHEN
    const events = shove(r, 'push', 3);
    // THEN each step is strictly farther from (2,5)
    const moved = ev(events, 'ForcedMoved');
    let prev = Math.max(Math.abs(5 - 2), 0);
    for (const step of moved.path) {
      const d = Math.max(Math.abs(step.x - 2), Math.abs(step.y - 5));
      assert.ok(d > prev, `step (${step.x},${step.y}) must be farther than ${prev}`);
      prev = d;
    }
    assert.equal(moved.squares, 3);
  });

  it('every square of a pull brings the target nearer the source', () => {
    // RULE (RC p.211, Pull): "Each square of the pull must move the target
    // closer to the source of the forced movement."
    // GIVEN the hero far off to the right
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = shove(r, 'pull', 3);
    // THEN
    const moved = ev(events, 'ForcedMoved');
    let prev = 6;
    for (const step of moved.path) {
      const d = Math.max(Math.abs(step.x - 2), Math.abs(step.y - 5));
      assert.ok(d < prev, `step (${step.x},${step.y}) must be nearer than ${prev}`);
      prev = d;
    }
    assert.equal(r.at('hero').pos.x, 5);
  });

  it('a push is measured from the named source, not from whoever applies it', () => {
    // RULE (RC p.211): each square must move the target farther from "the
    // source of the forced movement" — the creature or effect that causes it.
    // GIVEN two enemies: the orc due west at (2,5), a caster due north at (5,2)
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('caster', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    // WHEN the caster is the source of the push
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero',
      effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'caster' });
    // THEN the hero is driven south, away from the caster, not east
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 7 });
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
  });
});

describe('GAP69 — what stops a forced move (RC p.211)', () => {
  it('a wall stops the push short and deals no damage', () => {
    // RULE (RC p.211): "If a solid obstacle... prevents the target from
    // completing the move, the target stops in the last square it can occupy."
    // 4e deals no damage for being shoved into a wall.
    // GIVEN a wall column at x = 7
    const r = shoveField({ blocked: rect(7, 1, 7, 12) });
    // WHEN the orc pushes the hero 3 east
    const events = shove(r, 'push', 3);
    // THEN it stops at (6,5) with no damage
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 5 });
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
    noEv(events, 'DamageApplied');
  });

  it('an occupied square stops the push short', () => {
    // RULE (RC p.211): a creature is an obstacle — forced movement cannot end
    // or pass into an occupied square.
    // GIVEN a second monster standing at (7,5)
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('wall', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    // WHEN
    const events = shove(r, 'push', 3);
    // THEN
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 5 });
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
  });

  it('a closed door stops the push short', () => {
    // RULE (RC p.211): a closed door is a solid obstacle.
    // GIVEN a wall with one door leaf at (7,5), closed
    const r = runner(encounter({
      battlefield: arena(14, 14, { blocked: rect(7, 1, 7, 12), doors: [{ id: 'd1', cells: [cell(7, 5)], state: 'closed' }] }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const events = shove(r, 'push', 3);
    // THEN
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 5 });
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
  });
});

describe('GAP69 — terrain a forced move ignores (RC p.211)', () => {
  it('forced movement into difficult terrain is not slowed', () => {
    // RULE (RC p.211): "Forced movement... ignores difficult terrain."
    // GIVEN a belt of difficult terrain the push crosses
    const r = shoveField({ difficult: rect(6, 5, 8, 5) });
    // WHEN
    const events = shove(r, 'push', 3);
    // THEN all three squares are travelled
    assert.equal(ev(events, 'ForcedMoved').squares, 3);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 8, y: 5 });
  });

  it('forced movement never provokes an opportunity attack', () => {
    // RULE (RC p.211): "Forced movement doesn't provoke opportunity attacks."
    // GIVEN the orc adjacent to the hero it shoves
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('mate', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    // WHEN the hero is slid away from both
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero',
      effect: { kind: 'forcedMove', move: 'slide', squares: 3, chooser: 'engine' }, sourceId: 'orc' });
    // THEN
    noEv(events, 'OAProvoked');
    noEv(events, 'OATaken');
  });
});

describe('GAP69 — conditions and forced movement (RC p.230, p.232)', () => {
  it('an immobilized creature CAN be pushed', () => {
    // RULE (RC p.230, Immobilized): "The creature can't move, but it can
    // teleport and be forced to move by a pull, a push, or a slide."
    // GIVEN
    const r = shoveField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'eont' } });
    // WHEN
    const events = shove(r, 'push', 2);
    // THEN
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 7, y: 5 });
  });

  it('a restrained creature CANNOT be pushed', () => {
    // RULE (RC p.232, Restrained): "The creature can't move, and it can't be
    // forced to move by a pull, a push, or a slide."
    // GIVEN
    const r = shoveField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'restrained', duration: 'eont' } });
    // WHEN
    const events = r.tryDo({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'orc' });
    // THEN nothing moved, and the refusal is said out loud
    noEv(events.events, 'ForcedMoved');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 5 });
    assert.ok(evs(events.events, 'Note').some(n => /cannot be moved/i.test(n.text)), 'the engine says why nothing moved');
  });

  it('a prone creature stays prone when it is pushed', () => {
    // RULE (RC p.211): forced movement moves a creature; it never stands one up.
    // GIVEN a prone hero
    const r = shoveField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'prone', duration: 'permanent' } });
    // WHEN
    shove(r, 'push', 2);
    // THEN it slid along the floor, still prone
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 7, y: 5 });
    assert.ok(has(r.at('hero'), 'prone'));
  });

  it('pushing a grabbed creature out of the grabber reach ends the grab', () => {
    // RULE (RC p.243, Grabbed): the condition ends when the target is no longer
    // within the grabber's reach.
    // GIVEN the orc grabbing the hero from (4,5)
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('shover', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab', who: 'target' }, sourceId: 'orc' });
    assert.ok(has(r.at('hero'), 'grabbed'), 'the hero starts grabbed');
    // WHEN a third party pushes the hero clear
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'shover' });
    // THEN the grab is released
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
    assert.equal(has(r.at('hero'), 'grabbed'), false);
    assert.deepEqual(r.at('orc').status.grabbing, []);
  });

  it('sliding a grabbed creature to another square still in reach keeps the grab', () => {
    // RULE (RC p.243): the grab ends only when the target leaves the grabber's
    // reach (or the grabber lets go / cannot act).
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('shover', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: -5 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab', who: 'target' }, sourceId: 'orc' });
    // WHEN the hero is slid one square to a cell still adjacent to the orc
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero',
      effect: { kind: 'forcedMove', move: 'slide', squares: 1, chooser: 'engine', destination: 'adjacentToSelf' }, sourceId: 'orc' });
    // THEN the grab holds
    assert.ok(has(r.at('hero'), 'grabbed'), 'still grabbed while inside the orc reach');
  });
});

describe('GAP69 — falls caused by forced movement (PHB p.284)', () => {
  it('a creature pushed off a ledge falls, takes 1d10 per 2 squares and lands prone', () => {
    // RULE (PHB p.284, Falling): "A falling creature takes 1d10 damage per 10
    // feet fallen... The creature lands prone." RC p.211 allows forced movement
    // to move a creature off a ledge.
    // GIVEN a shelf at elevation 4 from x = 3..6 and floor beyond
    const elevation: Record<string, number> = {};
    for (let x = 3; x <= 6; x++) for (let y = 4; y <= 6; y++) elevation[key(x, y)] = 4;
    const r = runner(encounter({
      battlefield: arena(14, 14, { elevation }),
      combatants: [
        pc('hero', { pos: { x: 6, y: 5, elev: 4 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 5, elev: 4 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN the orc shoves the hero off the east lip
    const events = shove(r, 'push', 1);
    // THEN it falls 4 squares: 2d10 damage, prone, elevation 0
    const fell = ev(events, 'Fell');
    assert.equal(fell.combatantId, 'hero');
    assert.equal(fell.squares, 4);
    assert.ok(fell.damage > 0, 'a 20-foot fall deals damage');
    assert.ok(has(r.at('hero'), 'prone'), 'a fallen creature lands prone');
    assert.equal(r.at('hero').pos.elev, 0);
  });

  it('a creature that walks off a ledge falls too', () => {
    // RULE (PHB p.284, Falling): falling is a consequence of leaving solid
    // ground, not of being pushed. A creature that walks off a 20-foot drop
    // falls 20 feet.
    // GIVEN the same shelf
    const elevation: Record<string, number> = {};
    for (let x = 3; x <= 6; x++) for (let y = 4; y <= 6; y++) elevation[key(x, y)] = 4;
    const r = runner(encounter({
      battlefield: arena(14, 14, { elevation }),
      combatants: [
        pc('hero', { pos: { x: 6, y: 5, elev: 4 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 5, elev: 4 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN the hero simply walks east off the lip
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(7, 5)], mode: 'walk' });
    // THEN it falls
    assert.equal(evs(events, 'Fell').length, 1, 'stepping off a 4-square drop is a fall');
  });

  it('a 1-square drop deals no damage (regression guard on the fall threshold)', () => {
    // RULE (PHB p.284): damage is 1d10 per 10 feet, so a 5-foot (1-square) drop
    // deals none.
    // GIVEN a single step down from elevation 1
    const elevation: Record<string, number> = {};
    for (let x = 3; x <= 6; x++) for (let y = 4; y <= 6; y++) elevation[key(x, y)] = 1;
    const r = runner(encounter({
      battlefield: arena(14, 14, { elevation }),
      combatants: [
        pc('hero', { pos: { x: 6, y: 5, elev: 1 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 5, elev: 1 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN the hero is pushed off the 5-foot lip
    const events = shove(r, 'push', 1);
    // THEN no falling damage
    noEv(events, 'Fell');
    assert.equal(r.at('hero').pos.elev, 0);
  });
});
