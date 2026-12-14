/**
 * 0.8.348 (lane G-GEN) — two-square doors, the pieces the brief lists that double-door-0924 / footprint-walls-forced-0924
 * did not already pin: the BRAIN's movement search walks through an open double door by either leaf and never
 * through a shut one, and a v12 delve's double door (a building's two-wide hall, a manor or cave entrance) reaches the
 * engine as ONE door with both edges, worked from any of its four squares.
 *
 * Already pinned elsewhere (0.8.317): closed = wall for movement, sight and effect on both leaves; open/close/pick/force
 * act once; reach from the four doorway squares; forced movement stops at a closed one (footprint-walls-forced-0924);
 * the client draws one door and lights four squares (double-door-client-0924).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { reachableSquares } from '../../src/proving/brain.js';
import { buildTerrain, doorEdges } from '../../src/combat/geometry.js';
import { doorReachSquares } from '../../src/combat/engine.js';
import { arena, encounter, monster, pc, rect } from './harness.js';
import type { Battlefield, DoorDef, WallSegment } from '../../src/combat/index.js';
import { generateDungeon } from '../../src/proving/dungeonGen.js';
import { delvePlan, delveSettingFor } from '../../src/proving/delveLayout.js';

const c = (x: number, y: number) => ({ x, y });
const LEAF_A = { a: c(5, 5), b: c(6, 5) };
const LEAF_B = { a: c(5, 6), b: c(6, 6) };

function field(state: DoorDef['state']): Battlefield {
  const walls: WallSegment[] = [];
  for (let y = 0; y < 12; y++) if (y !== 5 && y !== 6) walls.push({ a: c(5, y), b: c(6, y) });
  return arena(12, 12, {
    walls,
    doors: [{ id: 'dd', cells: [], edge: LEAF_A, edges: [LEAF_A, LEAF_B], state, rooms: ['hall', 'lair'] }],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(6, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

describe('the brain and the double door', () => {
  for (const [state, through] of [['open', true], ['closed', false], ['locked', false]] as const) {
    it(`${state}: the brain's movement search ${through ? 'crosses by either leaf' : 'never crosses'}`, () => {
      const s = encounter({
        battlefield: field(state),
        combatants: [pc('hero', { pos: { x: 1, y: 1, elev: 0 }, roomId: 'hall' }), monster('orc', { pos: { x: 8, y: 5, elev: 0 }, roomId: 'lair', alerted: true })],
      });
      const reach = reachableSquares(s, buildTerrain(s.battlefield), s.combatants['orc'], 6);
      const hall = [...reach.keys()].filter(k => Number(k.split(',')[0]) <= 5);
      if (!through) { assert.deepEqual(hall, [], 'nothing on the hall side'); return; }
      assert.ok(reach.has('5,5') && reach.has('5,6'), 'both doorway squares on the far side');
      // The square behind each leaf costs one step more than the leaf's own square on the lair side: straight through.
      assert.equal(reach.get('5,5')!.cost, reach.get('6,5')!.cost + 1);
      assert.equal(reach.get('5,6')!.cost, reach.get('6,6')!.cost + 1);
      assert.ok(hall.length > 6, `the hall opens up beyond (${hall.length} squares)`);
    });
  }
});

describe('a v12 double door reaches the engine as one door', () => {
  it('the plan\'s double doors are two adjacent leaves on one wall, both facing down the passage', () => {
    let doubles = 0;
    for (let seed = 1; seed <= 200; seed++) {
      if (delveSettingFor(seed) !== 'building') continue;
      const p = delvePlan(seed, 12);
      const cor = new Set(p.corridorCells);
      for (const d of p.doors.filter(x => x.span === 2)) {
        doubles++;
        const second = d.orient === 'h' ? c(d.x + 1, d.y) : c(d.x, d.y + 1);
        assert.ok(cor.has(`${d.x},${d.y}`) && cor.has(`${second.x},${second.y}`), `seed ${seed}: both leaves stand on passage`);
      }
    }
    assert.ok(doubles > 0, 'a small building has double doors on its two-wide halls');
  });

  it('a v12 plan double door, two leaves, make one DoorDef with both edges and four reach squares (the built-delve conversion is pinned in tests/unit/delve-gen-v12)', () => {
    // A two-wide hall into a room, the way a v12 building lays it (generateDungeon at layoutRev 12, then the shared converter).
    const plan = generateDungeon({ seed: 1, size: 'medium', setting: 'manor', layoutRev: 12 });
    const d = plan.doors.find(x => x.span === 2)!;
    assert.ok(d, 'a manor door is double');
    const leaves = d.orient === 'h'
      ? [{ a: c(d.x, d.y), b: c(d.x, d.y + (d.side ?? 1)) }, { a: c(d.x + 1, d.y), b: c(d.x + 1, d.y + (d.side ?? 1)) }]
      : [{ a: c(d.x, d.y), b: c(d.x + (d.side ?? 1), d.y) }, { a: c(d.x, d.y + 1), b: c(d.x + (d.side ?? 1), d.y + 1) }];
    const door: DoorDef = { id: 'v12', cells: [], edge: leaves[0], edges: leaves, state: 'closed' };
    assert.equal(doorEdges(door).length, 2);
    assert.equal(doorReachSquares(door).length, 4, 'worked from any of the four squares the doorway joins');
  });
});
