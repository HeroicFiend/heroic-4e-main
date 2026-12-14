/**
 * 0.8.351 (O-FLIGHT, OWED-1105 item 7): the height chip set MID-PATH. A drawn route (U-ROUTE, 0.8.349) keeps the chip's
 * height with each square a flier taps, and moving the chip after a tap changes the leg to the last square. The command
 * is a flight with a height per square (`Move.altitudes`), which the engine prices leg by leg (RC p.210: each square
 * along may also go 1 up or down for nothing — engine/flightLegs.ts) and walks as drawn.
 *
 * Run: node --import tsx --test tests/unit/o-flight-1105-route-heights.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { routeBanner, routeCommand, routeHeightsLine, routeSetHeight, routeTap, routeUndo, withRouteHeights, type DrawnRoute } from '../../packages/client/src/components/proving/drawnRoute.ts';
import { arena, encounter, evs, monster, pc, runner, type Runner } from '../../packages/shared/tests/combat/harness.ts';
import type { Command } from '../../packages/shared/src/combat/types.ts';

function sky(): Runner {
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('hero', { name: 'Ayla', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, speeds: { fly: 6 }, maxHp: 200 }),
    monster('orc', { name: 'Orc', pos: { x: 12, y: 8, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  return r;
}
const hero = { x: 2, y: 5 };

describe('O-FLIGHT — the drawn route keeps a height per square', () => {
  it('each tap takes the chip\'s height; moving the chip after a tap sets the last leg; a take-back drops its height', () => {
    let r: DrawnRoute = { actorId: 'hero', cells: [] };
    r = routeTap(r, { x: 3, y: 5 }, hero, 12, 1).route;
    r = routeTap(r, { x: 4, y: 5 }, hero, 12, 2).route;
    r = routeSetHeight(r, 3);
    r = routeTap(r, { x: 5, y: 5 }, hero, 12, 3).route;
    r = routeTap(r, { x: 6, y: 5 }, hero, 12, 1).route;
    assert.deepEqual(r.altitudes, [1, 3, 3, 1]);
    assert.equal(routeHeightsLine(r, 0), 'flies ground → ↑1 → ↑3 → ↑1');
    const back = routeUndo(r);
    assert.deepEqual(back.altitudes, [1, 3, 3]);
    assert.deepEqual(routeTap(r, { x: 6, y: 5 }, hero, 12, 1).route.altitudes, [1, 3, 3], 'tapping the last square takes it and its height back');
  });

  it('a seat with no chip (no fly speed) draws as before — no heights, a plain Move', () => {
    let r: DrawnRoute = { actorId: 'hero', cells: [] };
    r = routeTap(r, { x: 3, y: 5 }, hero, 12).route;
    assert.equal(r.altitudes, undefined);
    assert.deepEqual(routeCommand(r, 'walk'), { type: 'Move', actorId: 'hero', path: [{ x: 3, y: 5 }], mode: 'walk' });
  });

  it('level heights send a plain Move; changing heights send a flight with `altitudes`', () => {
    const level: DrawnRoute = { actorId: 'hero', cells: [{ x: 3, y: 5 }, { x: 4, y: 5 }], altitudes: [0, 0] };
    assert.equal(routeCommand(level, 'walk', 0).altitudes, undefined);
    const up: DrawnRoute = { actorId: 'hero', cells: [{ x: 3, y: 5 }, { x: 4, y: 5 }], altitudes: [1, 2] };
    const cmd = routeCommand(up, 'walk', 0);
    assert.equal(cmd.mode, 'fly');
    assert.deepEqual(cmd.altitudes, [1, 2]);
    const drag = withRouteHeights({ type: 'Move', actorId: 'hero', path: up.cells, mode: 'fly', altitude: 4 }, [1, 2]);
    assert.equal(drag.altitude, undefined, 'the chip\'s single end height gives way to the legs');
    assert.deepEqual(drag.altitudes, [1, 2]);
  });

  it('the engine walks it leg by leg: up 1, up 1, down 2 — the last leg pays 1 extra square; the hero ends at its last height', () => {
    const r = sky();
    const route: DrawnRoute = { actorId: 'hero', cells: [{ x: 3, y: 5 }, { x: 4, y: 5 }, { x: 5, y: 5 }], altitudes: [1, 2, 0] };
    const cmd = routeCommand(route, 'walk', 0);
    const leg = r.check(cmd);
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.squares, 4, '3 squares along + 1 for the 2-square dive on the last leg');
    const banner = routeBanner(route, hero, leg, { nameOf: id => id, budget: 6, startAltitude: 0 });
    assert.match(banner.sub, /flies ground → ↑1 → ↑2 → ground/);
    const events = r.do(cmd);
    assert.ok(evs(events, 'Moved').length === 1);
    assert.equal(r.at('hero').altitude ?? 0, 0);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 5 });
  });

  it('stopping halfway up: the heights hold at each square (the route ends 2 up)', () => {
    const r = sky();
    r.do(routeCommand({ actorId: 'hero', cells: [{ x: 3, y: 5 }, { x: 4, y: 5 }], altitudes: [1, 2] }, 'walk', 0));
    assert.equal(r.at('hero').altitude, 2);
  });

  it('a hero with no fly speed is refused a route that climbs', () => {
    const r = sky();
    r.state.combatants.hero.speeds = {};
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 5 }], mode: 'fly', altitudes: [1] } as Command);
    assert.equal(leg.legal, false);
  });
});
