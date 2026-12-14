/**
 * Delve generator — every closed door is a CUT (hotfix 2026-09-12).
 *
 * Live defect (seed 3137880437, level 3,
 * adventurer, party 1, delveGenVersion 7): door d-1fw7o1h-3x stood closed on
 * the edge (6,5)-(6,6) while room-4's blob notch at (5,6) opened straight
 * onto the same corridor cell, so the party walked (5,5) → (5,6) → (6,6) and
 * was past the door without ever touching it. A warded finale door could be
 * walked around the same way, and so could the LOCKED side-chamber door the
 * delve counts as a skill surface.
 *
 * The invariant, measured with the ENGINE's own reachability so the test
 * cannot drift from what a hero may actually do: seal ONE door, open every
 * other door, and the two cells the door stands between must not be able to
 * reach each other inside the door's neighbourhood. A long way round through
 * the dungeon's own loop is honest map topology; a way round the door frame
 * is not — hence the neighbourhood, not the whole map. (Radius 1, 2, 3 and 4
 * name exactly the same doors on the reported seed, so the radius is not
 * doing the work.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDelve, DELVE_GEN_VERSION } from '../../packages/client/src/proving/delve.ts';
import type { ProvingTier } from '../../packages/client/src/proving/tiers.ts';
import {
  mapToBattlefield, reachableFrom, unreachableRooms, wardRoomDoors,
} from '../../packages/shared/src/proving/mapToEncounter.ts';
import type { Battlefield, DoorDef } from '../../packages/shared/src/combat/types.ts';
import { doorEdges } from '../../packages/shared/src/combat/geometry.ts';

const stubFetchers = {
  async randomMonster() { return null; },   // → the seeded quick-monster fallback
  async randomItem() { return null; },
};

const SEAL_RADIUS = 3;

const build = (seed: number, level: number, tier: ProvingTier, partySize: number, genVersion?: number) =>
  buildDelve({ seed, level, partySize, tier, hostUid: 'unit', name: `seal-${seed}`, fetchers: stubFetchers, ...(genVersion ? { genVersion } : {}) });

// 0.8.314: generator v10 lays bigger rooms on a bigger grid, so the room FLOOR moves for the first time since
// v7. The three tests below name coordinates of the run that reported them, which are that run's layout — they
// build the version their seed ran under. The sweeps keep watching the LIVE generator.
const V9 = 9;

type Delve = Awaited<ReturnType<typeof build>>;

function battlefieldOf(delve: Delve): Battlefield {
  const md = delve.mapData;
  const { battlefield } = mapToBattlefield({
    width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
    tiles: md.tiles, walls: md.walls, doors: md.doors,
    terrainMarkers: md.terrainMarkers, traps: [], tokens: [],
    rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  });
  return battlefield;
}

/** Is this door a cut? Seal it, open every other door, crop the map to the
 *  door's neighbourhood, and walk from one flank to the other (v11: from
 *  either leaf of a double door to the far side of either). */
function isCut(bf: Battlefield, door: DoorDef): boolean {
  const leaves = doorEdges(door);
  if (!leaves.length) return true;
  const local = new Set<string>();
  for (const c of leaves.flatMap(e => [e.a, e.b])) {
    for (let dy = -SEAL_RADIUS; dy <= SEAL_RADIUS; dy++) {
      for (let dx = -SEAL_RADIUS; dx <= SEAL_RADIUS; dx++) {
        const x = c.x + dx, y = c.y + dy;
        if (x >= 0 && y >= 0 && x < bf.width && y < bf.height) local.add(`${x},${y}`);
      }
    }
  }
  const blocked = new Set(bf.blocked);
  for (let y = 0; y < bf.height; y++) {
    for (let x = 0; x < bf.width; x++) { const k = `${x},${y}`; if (!local.has(k)) blocked.add(k); }
  }
  const aKeys = leaves.map(e => `${e.a.x},${e.a.y}`), bKeys = leaves.map(e => `${e.b.x},${e.b.y}`);
  if ([...aKeys, ...bKeys].some(k => blocked.has(k))) return true;      // a flank is rock: nothing to walk around
  const cropped: Battlefield = {
    ...bf,
    blocked: [...blocked],
    doors: bf.doors.map(d => ({ ...d, state: d.id === door.id ? 'locked' as const : 'open' as const })),
  };
  const seen = reachableFrom(cropped, leaves[0].a, { doorsOpen: false });
  return !bKeys.some(k => seen.has(k));
}

const unsealed = (bf: Battlefield): DoorDef[] => bf.doors.filter(d => !isCut(bf, d));

const describeDoor = (d: DoorDef): string =>
  `${d.id}${d.edge ? ` (${d.edge.a.x},${d.edge.a.y})-(${d.edge.b.x},${d.edge.b.y})` : ''}`;

test('the reported seed: every closed door is a cut', async () => {
  // The live run's exact setup, laid by the generator it ran under.
  const delve = await build(3137880437, 3, 'adventurer', 1, V9);
  const bf = battlefieldOf(delve);
  assert.ok(bf.doors.length > 0, 'the delve laid doors at all');
  const bad = unsealed(bf);
  assert.deepEqual(bad.map(describeDoor), [],
    `doors that seal nothing on seed 3137880437: ${bad.map(describeDoor).join(', ')}`);
});

test('the reported seed: the bypass beside door (6,5)-(6,6) is gone', async () => {
  const delve = await build(3137880437, 3, 'adventurer', 1, V9);
  const bf = battlefieldOf(delve);
  const spawn = delve.spawnCells[0];
  // With EVERY door closed the party is in the entrance room and nowhere
  // else: the live run walked (5,5) → (5,6) → (6,6) and on to (6,15), the
  // near side of the NEXT closed door, without opening anything.
  const closed = reachableFrom(bf, { x: spawn.x, y: spawn.y }, { doorsOpen: false });
  assert.equal(closed.has('6,6'), false, 'the corridor cell past the door is not reachable with the door closed');
  assert.equal(closed.has('6,15'), false, 'the next door\'s near side is not reachable with every door closed');
  const entrance = delve.roomCells.find(r => r.kind === 'entrance') ?? delve.roomCells[0];
  const own = new Set(entrance.cells);
  const past = [...closed].filter(k => !own.has(k));
  assert.deepEqual(past, [], `cells reachable past every closed door: ${past.join(' ')}`);
});

test('the reported seed: room floor did not move (the server checks it against the seed)', async () => {
  // replayVerify re-derives every combat room's cells from delvePlan(seed)
  // at submit (provenance.ts). The seal pass may wall an edge or plug a
  // CORRIDOR cell; the moment it ate a room cell, every new record would
  // fail its own provenance.
  const { delvePlan } = await import('../../packages/shared/src/proving/delveLayout.ts');
  // 0.8.314: both generators — the version a record carries is the one provenance re-derives with.
  for (const gen of [V9, DELVE_GEN_VERSION]) {
    const delve = await build(3137880437, 3, 'adventurer', 1, gen);
    assert.equal(delve.delveGenVersion, gen);
    const plan = delvePlan(3137880437, gen);
    for (const r of delve.roomCells) {
      const pr = plan.rooms.find(p => p.id === r.id);
      assert.ok(pr, `v${gen} room ${r.id} is in the plan`);
      assert.deepEqual([...r.cells].sort(), [...pr.cells].sort(), `v${gen} room ${r.id}'s floor is the plan's`);
    }
    const bf = battlefieldOf(delve);
    const blocked = new Set(bf.blocked);
    for (const r of delve.roomCells) {
      const rock = r.cells.filter(c => blocked.has(c));
      assert.deepEqual(rock, [], `v${gen} room ${r.id} has no cell turned to rock: ${rock.join(' ')}`);
    }
  }
});

// 0.8.317: the two sweeps below run on BOTH live generators — v10 lays the week-39 Gauntlet and every lobby opened
// before the deploy, DELVE_GEN_VERSION (v11) lays everything new. (Until 0.8.317 they ran on the default version
// only, which was v10.)
const LIVE_GENERATORS = [...new Set([10, DELVE_GEN_VERSION])];

async function fixedSeedSweep(gen: number): Promise<void> {
  // A fixed, pinned sweep — the same 24 seeds every run, across both layout
  // styles, both party shapes and the three tiers. Measured on 0.8.266 (the
  // shipped generator): 386 doors of which 34 sealed nothing (8.8%) over 7 of
  // the 24 delves, 3 of them the LOCKED side-chamber door, and 35 cells —
  // one of them inside a second room — reachable with every door still shut.
  const seedAt = (i: number): number => (0x9e3779b9 ^ Math.imul(i + 1, 2654435761)) >>> 0;
  const tiers: ProvingTier[] = ['adventurer', 'veteran', 'legend'];
  let doors = 0, delves = 0, notes = 0;
  const problems: string[] = [];
  for (let i = 0; i < 24; i++) {
    const seed = seedAt(i);
    const tier = tiers[i % tiers.length];
    const level = [1, 5, 11, 21][i % 4];
    const partySize = i % 2 === 0 ? 1 : 4;
    const tag = `v${gen} seed ${seed} ${tier} L${level} p${partySize}`;
    const delve = await build(seed, level, tier, partySize, gen);
    const bf = battlefieldOf(delve);
    delves++; doors += bf.doors.length; notes += delve.genNotes.length;
    for (const d of unsealed(bf)) problems.push(`${tag}: door ${describeDoor(d)} seals nothing`);

    // The repair may never strand a room or cost the finale its ward.
    const spawn = { x: delve.spawnCells[0].x, y: delve.spawnCells[0].y };
    const secret = delve.secret ? `room-${delve.secret.roomId}` : null;
    const cut = unreachableRooms(bf, spawn).filter(id => id !== secret);
    const combat = new Set(delve.rooms.map(r => `room-${r.roomId}`));
    for (const id of cut) if (combat.has(id)) problems.push(`${tag}: combat ${id} is unreachable`);
    if (delve.side && cut.includes(`room-${delve.side.roomId}`)) problems.push(`${tag}: the side chamber is unreachable`);
    const ids = delve.rooms.map(r => `room-${r.roomId}`);
    const ward = wardRoomDoors(structuredClone(bf), ids[2], ids, spawn);
    if (!ward.warded.length) problems.push(`${tag}: the finale cannot be warded — ${ward.reason}`);

    // And with every door shut, the party is still standing in room 1.
    const entrance = delve.roomCells.find(r => r.kind === 'entrance') ?? delve.roomCells[0];
    const own = new Set(entrance.cells);
    const closed = reachableFrom(bf, spawn, { doorsOpen: false });
    for (const room of bf.rooms) {
      if (room.id === `room-${entrance.id}`) continue;
      if (room.cells.some(k => closed.has(k))) problems.push(`${tag}: ${room.id} is reachable with every door closed`);
    }
    // A dead-end nook off the entrance is not a bypass, but it must lead
    // nowhere: nothing past it may be reachable.
    for (const k of closed) {
      if (own.has(k)) continue;
      const [x, y] = k.split(',').map(Number);
      const onward = [...closed].filter(o => {
        const [ox, oy] = o.split(',').map(Number);
        return !own.has(o) && o !== k && Math.max(Math.abs(ox - x), Math.abs(oy - y)) <= 1;
      });
      if (onward.length) problems.push(`${tag}: ${k} leads on to ${onward.join(' ')} with every door closed`);
    }
  }
  assert.deepEqual(problems, [], problems.slice(0, 8).join('\n'));
  assert.ok(delves === 24 && doors > 200, `${delves} delves, ${doors} doors examined`);
  // Dropping a door is the last rung and must stay rare: over 7,200 delves
  // it fired on 2.3% of them. Pinned loosely so the ladder cannot quietly
  // start solving everything by deleting doors.
  assert.ok(notes <= 3, `${notes} doors were dropped outright across 24 delves`);
}

for (const gen of LIVE_GENERATORS) {
  test(`a fixed seed set (v${gen}): no door anywhere seals nothing, and nothing is stranded`, () => fixedSeedSweep(gen));
}

// ── v9: a room with no door on its boundary at all ────────────────────────
//
// v8 shipped in 0.8.268 and repaired the doors that EXISTED. A room whose whole
// boundary is open cave mouth has none, so the pass never visited it. The gen
// net at PROVING_GEN_SEEDS=300 (27,000 delves) found 33: 27 rooms reachable
// from the spawn with every door shut, 3 combat rooms with no way in row 8
// could name, and 3 finales wardRoomDoors refused for want of a door.

/** The gen net's own seed for a grid cell — the unit test and the net must
 *  look at the same maps, or a seed that fails one can pass the other. */
const netSeed = (level: number, partySize: number, s: number): number =>
  (0x9e3779b9 ^ (level * 2654435761) ^ (s * 40503) ^ (partySize * 7919)) >>> 0;

/** Doors standing on this room's boundary — one flank in, one flank out. */
const boundaryDoors = (bf: Battlefield, cells: string[]): DoorDef[] => {
  const inside = new Set(cells);
  return bf.doors.filter(d => d.edge
    && (inside.has(`${d.edge.a.x},${d.edge.a.y}`) !== inside.has(`${d.edge.b.x},${d.edge.b.y}`)));
};

test('a combat room whose whole boundary was open cave mouth gets its doors', async () => {
  // seed 1143449599 = the net's L3 / party 3 / s296. On 0.8.268 combat room-5
  // had three open, unwalled, undoored edges into the corridor, no generation
  // note, and stood reachable from the spawn with every door on the map shut.
  const delve = await build(1143449599, 3, 'adventurer', 3, V9);
  const bf = battlefieldOf(delve);
  const room5 = delve.roomCells.find(r => r.id === 5);
  assert.ok(room5, 'room-5 is on the map');
  assert.ok(delve.rooms.some(r => r.roomId === 5), 'room-5 is one of the three combat rooms');
  assert.ok(boundaryDoors(bf, room5.cells).length > 0, 'room-5 has at least one door on its boundary');
  const spawn = delve.spawnCells[0];
  const closed = reachableFrom(bf, { x: spawn.x, y: spawn.y }, { doorsOpen: false });
  assert.equal(room5.cells.some(k => closed.has(k)), false,
    'room-5 is out of reach with every door closed');
  assert.deepEqual(unsealed(bf).map(describeDoor), [], 'and no door on that map seals nothing');
});

test('a finale whose boundary carried no door can be warded', async () => {
  // seed 8004926 = the net's L1 / party 4 / s198. On 0.8.268 the finale room-7
  // had two open mouths and zero doors, so wardRoomDoors returned "no door of
  // room-7 to ward" and the finale gate silently did nothing — the party could
  // walk into the boss room with rooms 1 and 2 untouched.
  const delve = await build(8004926, 1, 'adventurer', 4, V9);
  const bf = battlefieldOf(delve);
  const ids = delve.rooms.map(r => `room-${r.roomId}`);
  assert.equal(ids[2], 'room-7', 'room-7 is the finale for this seed and party');
  const room7 = delve.roomCells.find(r => r.id === 7);
  assert.ok(room7 && boundaryDoors(bf, room7.cells).length > 0, 'the finale has a door to ward');
  const spawn = delve.spawnCells[0];
  const ward = wardRoomDoors(structuredClone(bf), ids[2], ids, { x: spawn.x, y: spawn.y });
  assert.ok(ward.warded.length > 0, `the finale is warded (${ward.reason ?? 'no reason given'})`);
  assert.deepEqual(unsealed(bf).map(describeDoor), [], 'and no door on that map seals nothing');
});

async function netGridSweep(gen: number): Promise<void> {
  // The two cells the repro seeds live in, 300 seeds each — the same maps the
  // gen net walks at PROVING_GEN_SEEDS=300, and the same three assertions, so
  // the unit suite and the net cannot drift apart. ~25 s.
  const cells: Array<{ level: number; partySize: number; tier: ProvingTier }> = [
    { level: 3, partySize: 3, tier: 'adventurer' },   // holds seed 1143449599 at s296
    { level: 1, partySize: 4, tier: 'adventurer' },   // holds seed 8004926 at s198
  ];
  const problems: string[] = [];
  let delves = 0, doors = 0, notes = 0;
  for (const cell of cells) {
    for (let s = 0; s < 300; s++) {
      const seed = netSeed(cell.level, cell.partySize, s);
      const tag = `v${gen} seed ${seed} ${cell.tier} L${cell.level} p${cell.partySize} s${s}`;
      const delve = await build(seed, cell.level, cell.tier, cell.partySize, gen);
      const bf = battlefieldOf(delve);
      delves++; doors += bf.doors.length; notes += delve.genNotes.length;
      const spawn = { x: delve.spawnCells[0].x, y: delve.spawnCells[0].y };
      const ids = delve.rooms.map(r => `room-${r.roomId}`);
      const entrance = delve.roomCells.find(r => r.kind === 'entrance') ?? delve.roomCells[0];

      // Row 12a — every door is a cut.
      for (const d of unsealed(bf)) problems.push(`${tag}: door ${describeDoor(d)} seals nothing`);
      // Row 12b — with every door shut, the party is still in room 1.
      for (const room of bf.rooms) {
        if (room.id === `room-${entrance.id}`) continue;
        const closed = reachableFrom(bf, spawn, { doorsOpen: false });
        if (room.cells.some(k => closed.has(k))) problems.push(`${tag}: ${room.id} is reachable with every door closed`);
      }
      // Row 10 — the finale can be warded.
      const ward = wardRoomDoors(structuredClone(bf), ids[2], ids, spawn);
      if (!ward.warded.length) problems.push(`${tag}: the finale cannot be warded — ${ward.reason}`);
      // Row 8 — every combat room has a way in: a door across a corridor end,
      // or one that drops the room out of reach when it alone is sealed.
      for (const r of delve.rooms) {
        const id = `room-${r.roomId}`;
        const loadBearing = bf.doors.some(d => {
          const scan: Battlefield = { ...bf, doors: bf.doors.map(x => ({ ...x, state: x.id === d.id ? 'locked' as const : 'open' as const })) };
          return unreachableRooms(scan, spawn, { doorsOpen: false }).includes(id);
        });
        const room = delve.roomCells.find(x => x.id === r.roomId);
        if (!loadBearing && room && boundaryDoors(bf, room.cells).length === 0) {
          problems.push(`${tag}: combat ${id} has no door on its boundary and none that is the way in`);
        }
      }
    }
  }
  const shown = problems.slice(0, 10).join(' | ');
  assert.deepEqual(problems.slice(0, 10), [], `${problems.length} problem(s): ${shown}`);
  assert.equal(delves, 600, `${delves} delves walked, ${doors} doors examined, ${notes} dropped`);
}

for (const gen of LIVE_GENERATORS) {
  test(`300 seeds of the net grid (v${gen}): no row 8, 10 or 12 failure`, () => netGridSweep(gen));
}

test('the generator version was bumped for the new layout', () => {
  assert.ok(DELVE_GEN_VERSION >= 10, `generator version ${DELVE_GEN_VERSION}`);
});
