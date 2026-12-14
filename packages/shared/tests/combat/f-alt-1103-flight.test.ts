/**
 * 0.8.348 (F-ALT) — a flight that climbs or dives on the way (`Move.altitude`, engine/altitudeMove.ts), and distance,
 * reach and areas measured in three dimensions.
 *
 * RC p.210 (Flying, Moving Up and Down): "While flying, a creature can move straight up, straight down, or diagonally up
 * or down. There is no additional cost for moving up or down." The vertical counts like a diagonal: N squares along the
 * floor carry up to N squares of climb for nothing; the rest is paid square for square.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/f-alt-1103-flight.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, key, mba, monster, monsterAttack, pc, power, rba, runner, type Runner } from './harness.js';
import { distanceBetween, withinReach } from '../../src/combat/geometry.js';
import { describeEvent } from '../../src/combat/describe.js';
import { altitudeSteps, verticalExtraCost } from '../../src/combat/engine/altitude.js';
import type { Command, RoomDef } from '../../src/combat/types.js';

function field(opts: { fly?: number; ceiling?: number; orcAt?: { x: number; y: number } } = {}): Runner {
  const bf = arena(16, 16);
  if (opts.ceiling != null) {
    const cells: string[] = [];
    for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) cells.push(key(x, y));
    bf.rooms = [{ id: 'room-1', cells, status: 'alerted', members: [], ceiling: opts.ceiling } as RoomDef];
  }
  const o = opts.orcAt ?? { x: 12, y: 12 };
  const r = runner(encounter({ battlefield: bf, combatants: [
    pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [mba(8), rba(8)], ...(opts.fly ? { speeds: { fly: opts.fly } } : {}) }),
    monster('orc', { pos: { x: o.x, y: o.y, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [monsterAttack('Slam', 10, 'ac', '6', { id: 'slam', basic: 'melee' })] }),
  ] }));
  r.start();
  return r;
}
const fly = (path: Array<[number, number]>, altitude: number): Command => ({ type: 'Move', actorId: 'hero', path: path.map(([x, y]) => cell(x, y)), mode: 'fly', altitude } as Command);

describe('F-ALT — the vertical counts like a diagonal (pure helpers)', () => {
  it('altitudeSteps climbs one square per step and the rest on the last', () => {
    assert.deepEqual(altitudeSteps(0, 2, 4), [1, 2, 2, 2]);
    assert.deepEqual(altitudeSteps(3, 0, 2), [2, 0]);
    assert.deepEqual(altitudeSteps(0, 4, 1), [4]);
  });
  it('verticalExtraCost pays only the climb beyond the path', () => {
    assert.equal(verticalExtraCost(3, 0, 2), 0);
    assert.equal(verticalExtraCost(1, 0, 3), 2);
    assert.equal(verticalExtraCost(2, 5, 0), 3);
  });
});

describe('F-ALT — Move with an altitude', () => {
  it('3 squares along and 2 up costs 3 squares; the Moved event and the log say where it flew', () => {
    const r = field({ fly: 6 });
    const leg = r.check(fly([[4, 3], [5, 3], [6, 3]], 2));
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost?.squares, 3);
    const events = r.do(fly([[4, 3], [5, 3], [6, 3]], 2));
    assert.equal(r.at('hero').altitude, 2);
    assert.equal(ev(events, 'Moved').altitude, 2);
    const line = describeEvent(r.state, events.find(e => e.body.type === 'Moved')!);
    assert.match(line?.text ?? '', /hero flies to \(6,3\) at height 2 \(3 squares\)/i, JSON.stringify(line));
  });

  it('1 square along and 4 up costs 4 squares; past the fly speed it is refused', () => {
    const r = field({ fly: 4 });
    assert.equal(r.check(fly([[4, 3]], 4)).cost?.squares, 4);
    const over = r.check(fly([[4, 3]], 5));
    assert.equal(over.legal, false);
  });

  it('diving to the ground lands it (moveMode back to ground)', () => {
    const r = field({ fly: 6 });
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 3 } as Command);
    r.endTurn(); r.untilTurn('hero');
    const events = r.do(fly([[4, 3], [5, 3], [6, 3]], 0));
    assert.equal(r.at('hero').altitude ?? 0, 0);
    assert.notEqual(r.at('hero').moveMode, 'fly');
    assert.match(describeEvent(r.state, events.find(e => e.body.type === 'Moved')!)?.text ?? '', /flies to \(6,3\) and lands/);
  });

  it('the ceiling caps the climb: a room 4 high lets a Medium flier reach 3, not 4', () => {
    const r = field({ fly: 6, ceiling: 4 });
    assert.equal(r.check(fly([[4, 3], [5, 3], [6, 3]], 3)).legal, true);
    const high = r.check(fly([[4, 3], [5, 3], [6, 3], [7, 3]], 4));
    assert.equal(high.legal, false);
    assert.match(high.reasons.join(' | '), /can rise 3 squares there at most/);
  });

  it('no fly speed: refused; a walk keeps its height (fly to climb)', () => {
    const r = field();
    assert.match(r.check(fly([[4, 3]], 1)).reasons.join(' | '), /no fly speed/);
    const r2 = field({ fly: 6 });
    const walk = r2.check({ type: 'Move', actorId: 'hero', path: [cell(4, 3)], mode: 'walk', altitude: 1 } as Command);
    assert.equal(walk.legal, false);
    assert.match(walk.reasons.join(' | '), /fly to climb or dive/);
  });

  it('a shift while flying may go one square up', () => {
    const r = field({ fly: 6 });
    const shift = r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 3)], mode: 'shift', altitude: 1 } as Command);
    assert.equal(shift.legal, true, shift.reasons.join('; '));
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 3)], mode: 'shift', altitude: 2 } as Command).legal, false);
  });

  it('leaving an adjacent enemy by flying up and away provokes from the square it left', () => {
    const r = field({ fly: 6, orcAt: { x: 4, y: 3 } });
    r.d20(1);
    const events = r.do(fly([[3, 2], [3, 1]], 2));
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'orc'));
    assert.equal(r.at('hero').altitude, 2);
  });
});

describe('F-ALT — distance, reach and areas in three dimensions', () => {
  it('distance is the larger of the horizontal and the vertical count', () => {
    const r = field({ fly: 6, orcAt: { x: 5, y: 3 } });
    r.state.combatants.hero.altitude = 4;
    assert.equal(distanceBetween(r.at('hero'), r.at('orc')), 4);
    r.state.combatants.hero.altitude = 1;
    assert.equal(distanceBetween(r.at('hero'), r.at('orc')), 2);
  });

  it('a reach-1 swing does not reach a flier 2 up; a reach-2 one does', () => {
    const r = field({ fly: 6, orcAt: { x: 4, y: 3 } });
    r.state.combatants.hero.altitude = 2;
    assert.equal(withinReach(r.at('orc'), r.at('hero'), 1), false);
    assert.equal(withinReach(r.at('orc'), r.at('hero'), 2), true);
  });

  it('a ranged 5 shot reaches a flier 5 up over the shooter; 6 up it is out of range', () => {
    const bolt = power({ id: 'pw-bolt', name: 'Bolt', area: { kind: 'ranged', range: 5 }, targets: { count: 1, filter: 'enemy' }, attack: { vs: 'ref', bonus: 5, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('archer', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [bolt] }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, speeds: { fly: 6 } }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 5;
    assert.equal(r.check({ type: 'Attack', actorId: 'archer', powerId: 'pw-bolt', targetIds: ['hero'] }).legal, true);
    r.state.combatants.hero.altitude = 6;
    assert.equal(r.check({ type: 'Attack', actorId: 'archer', powerId: 'pw-bolt', targetIds: ['hero'] }).legal, false);
  });

  it('a close burst 2 from the ground catches a flier 2 up beside it, not one 3 up', () => {
    const burst = power({ id: 'pw-burst', name: 'Quake', area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'ref', bonus: 5, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [burst] }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, speeds: { fly: 6 } }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 2;
    assert.deepEqual(r.check({ type: 'Attack', actorId: 'orc', powerId: 'pw-burst' }).preview?.legalTargets ?? [], ['hero']);
    r.state.combatants.hero.altitude = 3;
    assert.deepEqual(r.check({ type: 'Attack', actorId: 'orc', powerId: 'pw-burst' }).preview?.legalTargets ?? [], []);
  });

  it('a push moves a flier along the floor and leaves its height alone', () => {
    const r = field({ fly: 6, orcAt: { x: 4, y: 3 } });
    r.state.combatants.hero.altitude = 1;
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'orc' } as Command);
    assert.equal(r.at('hero').altitude, 1);
    assert.equal(r.at('hero').pos.x, 1);
  });
});
