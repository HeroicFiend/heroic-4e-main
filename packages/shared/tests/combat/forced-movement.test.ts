/**
 * Rules battery — forced movement: push, pull and slide, what stops them,
 * what they ignore, and the falls they can cause.
 * Contract: ENGINE-SEMANTICS.md (Movement / forced movement) + RC p.211.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, has, key, monster, noEv, pc, power, runner,
  type Runner,
} from './harness.js';

/** Source orc on the left at (2,5); the hero at (5,5) is the one shoved. */
function shoveField(extra: Parameters<typeof arena>[2] = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(12, 12, extra),
    combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ],
  }));
  r.start();
  return r;
}

describe('Push, pull and slide (RC p.211)', () => {
  it('a push moves the target directly away from the source', () => {
    // GIVEN
    const r = shoveField();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    const moved = ev(events, 'ForcedMoved');
    assert.equal(moved.move, 'push');
    assert.equal(moved.squares, 3);
    assert.deepEqual(moved.to, { x: 8, y: 5, elev: 0 });
    assert.deepEqual(r.at('hero').pos, { x: 8, y: 5, elev: 0 });
  });

  it('a pull moves the target toward the source', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 1, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'pull', squares: 3 }, sourceId: 'orc' });
    // THEN
    const moved = ev(events, 'ForcedMoved');
    assert.equal(moved.move, 'pull');
    assert.equal(moved.squares, 3);
    assert.deepEqual(r.at('hero').pos, { x: 4, y: 5, elev: 0 });
  });

  it('a slide moves the target up to its distance in any direction', () => {
    // GIVEN
    const r = shoveField();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'slide', squares: 3, chooser: 'engine' }, sourceId: 'orc' });
    // THEN
    const moved = ev(events, 'ForcedMoved');
    assert.equal(moved.move, 'slide');
    assert.ok(moved.squares <= 3, 'a slide never exceeds its distance');
    assert.ok(Math.max(Math.abs(moved.to.x - 5), Math.abs(moved.to.y - 5)) <= 3);
  });

  it('forced movement is capped at the effect distance', () => {
    // GIVEN
    const r = shoveField();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 1 }, sourceId: 'orc' });
    // THEN
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
    assert.deepEqual(r.at('hero').pos, { x: 6, y: 5, elev: 0 });
  });
});

describe('What stops forced movement', () => {
  it('a blocked square stops the push short', () => {
    // GIVEN
    const r = shoveField({ blocked: [key(7, 5)] });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    const moved = ev(events, 'ForcedMoved');
    assert.ok(moved.squares < 3, `expected fewer than 3 squares, got ${moved.squares}`);
    assert.deepEqual(r.at('hero').pos, { x: 6, y: 5, elev: 0 });
  });

  it('an occupied square stops the push short', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('wall', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    assert.equal(ev(events, 'ForcedMoved').squares, 1);
    assert.deepEqual(r.at('hero').pos, { x: 6, y: 5, elev: 0 });
  });

  it('a restrained target cannot be moved at all (RC p.233)', () => {
    // GIVEN
    const r = shoveField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'restrained', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    noEv(events, 'ForcedMoved');
    assert.deepEqual(r.at('hero').pos, { x: 5, y: 5, elev: 0 });
  });
});

describe('What forced movement ignores', () => {
  it('difficult terrain does not slow forced movement', () => {
    // GIVEN
    const r = shoveField({ difficult: [key(6, 5), key(7, 5), key(8, 5)] });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    assert.equal(ev(events, 'ForcedMoved').squares, 3);
    assert.deepEqual(r.at('hero').pos, { x: 8, y: 5, elev: 0 });
  });

  it('forced movement never provokes opportunity attacks', () => {
    // GIVEN — an enemy adjacent to the hero
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('guard', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    noEv(events, 'OAProvoked');
    noEv(events, 'OATaken');
  });

  it('a prone target stays prone after being pushed', () => {
    // GIVEN
    const r = shoveField();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    assert.equal(has(r.at('hero'), 'prone'), true);
    assert.deepEqual(r.at('hero').pos, { x: 8, y: 5, elev: 0 });
  });

  it('forced movement may end in a hazard', () => {
    // GIVEN
    const r = shoveField({ hazard: [key(7, 5)], hazardDamage: { [key(7, 5)]: { amount: 5, type: 'fire' } } });
    // WHEN — the hero fails its "Catching Yourself" save (PHB p.285; the save's own cases: phase3-forced.test.ts)
    r.d20(1);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'orc' });
    // THEN
    assert.equal(ev(events, 'ForcedMoved').intoHazard, true);
    const entered = ev(events, 'HazardEntered');
    assert.equal(entered.forced, true);
    assert.deepEqual(entered.cell, { x: 7, y: 5 });
    assert.equal(evs(events, 'DamageApplied').some(d => d.amount === 5), true);
  });
});

describe('Falling (RC p.208)', () => {
  it('being pushed over an edge deals 1d10 per two squares of depth and knocks prone', () => {
    // GIVEN — a four-square drop at (7,5)
    const r = shoveField({ fallDepth: { [key(7, 5)]: 4 } });
    // WHEN — the hero fails its "Catching Yourself" save (PHB p.285)
    r.d20(1);
    r.die(10, 6, 3);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'orc' });
    // THEN
    const fell = ev(events, 'Fell');
    assert.equal(fell.squares, 4);
    assert.equal(fell.damage, 9);
    assert.equal(has(r.at('hero'), 'prone'), true);
  });

  it('fall damage is untyped, so resist all reduces it', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { fallDepth: { [key(7, 5)]: 4 } }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, resist: [{ type: 'all', value: 5 }] }),
        monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN — the hero fails its "Catching Yourself" save
    r.d20(1);
    r.die(10, 6, 3);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'orc' });
    // THEN
    const dmg = evs(events, 'DamageApplied').find(d => d.targetId === 'hero');
    assert.ok(dmg, 'the fall dealt damage');
    assert.equal(dmg.intake.resisted, 5);
    assert.equal(dmg.amount, 4);
  });
});

describe('Choosing the destination in table mode', () => {
  /** A player-seated attacker with a push power, in table mode. */
  function tableShove(): Runner {
    const shove = power({
      id: 'pw-shove', name: 'Tide of Iron', keywords: ['weapon'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [
        { kind: 'damage', damage: { flat: 5, type: [] } },
        { kind: 'forcedMove', move: 'push', squares: 2, chooser: 'attacker', who: 'target' },
      ],
    });
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [shove] }),
        monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { mode: 'table' },
    }));
    r.start();
    return r;
  }

  it('a player attacker is asked where the push lands', () => {
    // GIVEN
    const r = tableShove();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shove', targetIds: ['orc'] });
    // THEN
    const opened = ev(events, 'DecisionOpened');
    assert.equal(opened.decision.kind, 'forcedMoveDestination');
    assert.equal(opened.decision.kind === 'forcedMoveDestination' ? opened.decision.moverId : null, 'orc');
    assert.ok((opened.decision.kind === 'forcedMoveDestination' ? opened.decision.candidates : []).length > 0);
  });

  it('ChooseForcedMoveDestination moves the target to the chosen square', () => {
    // GIVEN
    const r = tableShove();
    r.d20(15);
    const opened = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shove', targetIds: ['orc'] }), 'DecisionOpened');
    const decision = opened.decision;
    assert.equal(decision.kind, 'forcedMoveDestination');
    const target = decision.kind === 'forcedMoveDestination' ? decision.candidates[0] : cell(7, 5);
    // WHEN
    const events = r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: decision.id, cell: target });
    // THEN
    assert.deepEqual(ev(events, 'ForcedMoved').to, { ...target, elev: r.at('orc').pos.elev });
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, target);
    assert.equal(r.state.pendingDecisions.length, 0);
  });
});
