/**
 * Rules battery — 0.8.366 (lane A, Discord Dec 10: "being the DM, I should have the ability to do whatever
 * I want with whatever tokens at any time"): `Place`, a creature put on a square by hand (engine/handPlace.ts).
 *
 * The host (the DM) places any creature in the fight on any square it can stand on, at any time; a seat places only its
 * own creature and never on that creature's own turn. It is not movement: no action, no provoke, no move trigger; a grab
 * whose creatures are no longer adjacent ends. Replays from the command.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, type Runner } from './harness.js';
import { createEncounter } from '../../src/combat/engine.js';
import { replay, commandsFrom } from '../../src/combat/replay.js';
import type { Command, EncounterSetup } from '../../src/combat/types.js';

const OPTIONS = {
  mode: 'table' as const, autoPlayerReactions: false, knockOutPolicy: 'ask' as const, exploration: false,
  autoWipe: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, reactionWindowMs: 0,
};
function setup(): EncounterSetup {
  return {
    seed: 7,
    battlefield: encounter({ combatants: [] }).battlefield,
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', speed: 6 }),
      pc('hero2', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 10, controller: 'player:u2', speed: 6 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'host' }),
    ],
    objects: [],
    options: OPTIONS,
  };
}
function table(): Runner {
  const r = runner(createEncounter(setup()));
  r.start();
  return r;
}
const place = (actorId: string, targetId: string, x: number, y: number): Command =>
  ({ type: 'Place', actorId, targetId, pos: { x, y, elev: 0 } } as Command);

describe('0.8.366 Place: the DM puts any creature anywhere, any time', () => {
  it('the host places a creature whose turn it is not — no action spent, no opportunity attack, no Move', () => {
    const r = table();
    assert.equal(r.turn(), 'hero');
    const before = JSON.stringify(r.at('orc').actionsThisTurn ?? null);
    // The hero is adjacent to the orc: a Move away would provoke. A placement does not.
    const ev = r.do(place('host', 'hero2', 7, 7));
    assert.deepEqual({ x: r.at('hero2').pos.x, y: r.at('hero2').pos.y }, { x: 7, y: 7 });
    assert.ok(ev.some(e => e.body.type === 'PlacedByHand'));
    assert.ok(!ev.some(e => e.body.type === 'Moved' || e.body.type === 'MoveStep'), 'not a move');
    r.do(place('host', 'hero', 6, 3));
    assert.equal(r.state.pendingDecisions.length, 0, 'no opportunity-attack window');
    assert.equal(JSON.stringify(r.at('orc').actionsThisTurn ?? null), before);
    assert.equal(r.turn(), 'hero', 'the turn is untouched');
  });

  it('refuses a square another creature stands on, and a wall', () => {
    const r = table();
    assert.equal(r.check(place('host', 'hero2', 3, 2)).legal, false);
    assert.match(r.check(place('host', 'hero2', 3, 2)).reasons[0], /occupied/);
    assert.equal(r.check(place('host', 'hero2', 99, 99)).legal, false);
  });

  it('a seat places only its own creature, and not on its own turn', () => {
    const r = table();
    assert.equal(r.turn(), 'hero');
    assert.equal(r.check(place('hero', 'hero2', 6, 6)).legal, false, 'not another creature');
    assert.match(r.check(place('hero', 'hero', 6, 6)).reasons[0], /turn/);
    assert.equal(r.check(place('hero2', 'hero2', 6, 6)).legal, true, 'off its turn, its own');
  });

  it('replays exactly from the record', () => {
    const s0 = setup();
    const r = runner(createEncounter(s0));
    r.start();
    r.do(place('host', 'orc', 8, 8));
    r.do(place('hero2', 'hero2', 6, 6));
    const res = replay(s0, commandsFrom(r.log), r.state.rngLog);
    assert.deepEqual(res.rejected, []);
    assert.deepEqual(res.state.combatants, r.state.combatants);
  });
});
