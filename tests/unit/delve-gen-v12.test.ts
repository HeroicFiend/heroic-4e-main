/**
 * 0.8.348 (lane G-GEN) — delve generator v12: DOORS ACROSS THEIR PASSAGES.
 *
 * The maintainer, the .239 session: "a corridor door placed beside the corridor instead of across it". Measured on v11
 * (400 seeds): 114 of a small building's 3,322 doors, 24 of a manor's 1,769 and 197 of a cave's 1,290 had rock right
 * behind them — the passage's elbow sat against the room's wall, so the door stood in the side of a passage running
 * past — and 1,750 of the building's doors were one leaf at the end of a two-wide hallway with wall beside it.
 *
 * Pinned here:
 *   · v11 (and the classic generator under every older version) is byte for byte what it was — plan digests taken
 *     from main before any v12 code, and whole built v11 delves;
 *   · every v12 door leaf has its passage running straight out from it for two squares (the leaf's square and the
 *     next one out are both passage), on every setting and size, and the plan reports no door it could not square;
 *   · a door is as wide as the passage that reaches it: a small building's one-wide hallways get single doors, its
 *     two-wide halls double doors; a small building's halls are one wide by default and two wide only between two
 *     large rooms;
 *   · built v12 delves keep v11's guarantees (every room reachable, every door a cut, the finale wardable);
 *   · new runs are v12; a Gauntlet week takes v12 only from its row.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { delvePlan, delveSettingFor } from '../../packages/shared/src/proving/delveLayout.ts';
import { generateDungeon, V12_LARGE_ROOM, type DungeonPlan, type DungeonSetting, type DungeonSize } from '../../packages/shared/src/proving/dungeonGen.ts';
import { mapToBattlefield, reachableFrom, unreachableRooms, wardRoomDoors } from '../../packages/shared/src/proving/mapToEncounter.ts';
import { doorEdges } from '../../packages/shared/src/combat/geometry.ts';
import { gauntletGenVersionFor, GAUNTLET_GEN_VERSIONS } from '../../packages/shared/src/proving/runTypes.ts';
import { buildDelve, DELVE_GEN_VERSION, delveGenVersionForRun } from '../../packages/client/src/proving/delve.ts';
import type { Battlefield } from '../../packages/shared/src/combat/types.ts';
import { ART_PACK_INSTALLED } from '../../packages/client/src/data/assetManifest.ts';

// A built delve's bytes include its theme art (floor and band textures, props, chests) from the licensed pack; a
// public copy of the source builds from the plain stubs, so these pins only hold where the pack is installed.
const needsArt = { skip: ART_PACK_INSTALLED ? false : 'built-delve bytes include the art pack, absent on this copy' } as const;

const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v, (k, val) => (k === 'createdAt' || k === 'updatedAt') ? 0 : val)).digest('hex').slice(0, 16);
const SETTINGS: DungeonSetting[] = ['cave', 'building', 'manor'];
const seedsFor = (setting: DungeonSetting, n: number): number[] => {
  const out: number[] = [];
  for (let s = 1; out.length < n && s < 5000; s++) if (delveSettingFor(s) === setting) out.push(s);
  return out;
};
const build = (seed: number, genVersion = 12) => buildDelve({
  seed, level: 3, partySize: 2, tier: 'veteran', hostUid: 'unit', name: `v12-${seed}`, fetchers: stubFetchers, genVersion,
});

/** Each leaf of a plan door: the passage square it stands on, and the direction from the room out into the passage. */
function leaves(d: DungeonPlan['doors'][number]): Array<{ x: number; y: number; ox: number; oy: number }> {
  const side = d.side ?? 1;
  const out = d.orient === 'h' ? { ox: 0, oy: -side } : { ox: -side, oy: 0 };
  const cells = d.span === 2 ? [{ x: d.x, y: d.y }, d.orient === 'h' ? { x: d.x + 1, y: d.y } : { x: d.x, y: d.y + 1 }] : [{ x: d.x, y: d.y }];
  return cells.map(c => ({ ...c, ...out }));
}

/** The doors of a plan whose passage does not run straight out from every leaf for two squares. */
function offAxisDoors(p: DungeonPlan): string[] {
  const cor = new Set(p.corridorCells);
  const roomOf = new Map<string, number>();
  for (const r of p.rooms) for (const c of r.cells) roomOf.set(c, r.id);
  const bad: string[] = [];
  for (const d of p.doors) {
    for (const l of leaves(d)) {
      const inside = `${l.x - l.ox},${l.y - l.oy}`;
      const here = `${l.x},${l.y}`, next = `${l.x + l.ox},${l.y + l.oy}`;
      if (roomOf.get(inside) !== d.roomId || !cor.has(here) || !cor.has(next)) bad.push(`door ${JSON.stringify(d)} leaf ${here}`);
    }
  }
  return bad;
}

// ── v11 and older are untouched ────────────────────────────────────────────────

/** sha256 (first 16 hex) of JSON.stringify(generateDungeon({ seed, size: 'medium', setting })) on main 73fff27e,
 *  before any v12 code (1,800 v11 + classic plans compared there as well, 0 differ). */
const V11_PLAN_PINS: Record<string, string> = {
  '3/cave': '8b7c77c2993a89c7', '3/building': '24c952c52fc6048a', '3/manor': '84c18e14a445f107',
  '8/cave': '763b26d93f273ceb', '8/building': 'fe18202c82dc7921', '8/manor': 'c143a6598d63a94c',
  '11/cave': '84092df66848b4fe', '11/building': '381dfbc68b01c1da', '11/manor': '06ef8a556909c31d',
  '21/cave': '22fd12441030f588', '21/building': '2a00f3bc64f30204', '21/manor': '65d60304ba9ea5c9',
  '77/cave': 'decd2fe9b7072e6f', '77/building': '911d61fad4814241', '77/manor': '4588353dfa8c0f93',
  '1234/cave': '9eba260a42b6f6c1', '1234/building': '9f2965a2e7eab347', '1234/manor': '1628d1f0c1f41d3c',
};
/** Whole built v11 delves (level 3, party 2, veteran), digested the same way on main before any v12 code. */
const V11_BUILT_PINS: Array<[number, DungeonSetting, string]> = [
  [3, 'manor', '1e3a01f724c76dab'],
  [4, 'manor', 'a715ad2d49790b54'],
  [7, 'cave', 'b69fdd6839db1fed'],
  [21, 'building', '269670402d77f85a'],
];

test('v11 plans are byte for byte what they were before v12, and layoutRev 11 is the default', () => {
  for (const [key, pin] of Object.entries(V11_PLAN_PINS)) {
    const [seed, setting] = key.split('/');
    const plan = generateDungeon({ seed: Number(seed), size: 'medium', setting: setting as DungeonSetting });
    assert.equal(sha(plan), pin, `v11 ${key}`);
    assert.equal(plan.layoutRev, undefined, 'a v11 plan carries no revision field');
    assert.equal(sha(generateDungeon({ seed: Number(seed), size: 'medium', setting: setting as DungeonSetting, layoutRev: 11 })), pin);
  }
});

test('v11 built delves are byte for byte what they were before v12', needsArt, async () => {
  for (const [seed, setting, pin] of V11_BUILT_PINS) {
    assert.equal(delveSettingFor(seed), setting);
    const d = await buildDelve({ seed, level: 3, partySize: 2, tier: 'veteran', hostUid: 'unit', name: `v11-${seed}`, fetchers: stubFetchers, genVersion: 11 });
    assert.equal(sha(d), pin, `v11 seed ${seed}`);
  }
});

// ── Doors across their passages ──────────────────────────────────────────────

test('every v12 door has its passage running straight out from each leaf — every setting and size', () => {
  const v11Off: Record<string, number> = {};
  for (const size of ['small', 'medium', 'large'] as DungeonSize[]) {
    for (const setting of SETTINGS) {
      for (let s = 1; s <= 70; s++) {
        const seed = s * 7919 + 13;
        const p = generateDungeon({ seed, size, setting, layoutRev: 12 });
        assert.equal(p.layoutRev, 12);
        assert.deepEqual(offAxisDoors(p), [], `${size} ${setting} seed ${seed}`);
        assert.equal(p.doorsOffAxis, 0, `${size} ${setting} seed ${seed}: the generator squared every door`);
        if (size === 'medium') v11Off[setting] = (v11Off[setting] ?? 0) + offAxisDoors(generateDungeon({ seed, size, setting })).length;
      }
    }
  }
  // The same seeds under v11, for the record: the failure this guards against is real there.
  assert.ok(Object.values(v11Off).reduce((a, b) => a + b, 0) > 0, `v11 off-axis doors on these seeds: ${JSON.stringify(v11Off)}`);
});

test('the delve plans themselves (delvePlan(seed, 12)): 400 seeds, no door beside its passage', () => {
  let doors = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const p = delvePlan(seed, 12);
    assert.equal(p.setting, delveSettingFor(seed));
    assert.deepEqual(offAxisDoors(p), [], `seed ${seed}`);
    doors += p.doors.length;
  }
  assert.ok(doors > 5000, `${doors} doors checked`);
});

test('a door is as wide as its passage: one-wide halls get single doors, wider ones double doors', () => {
  const tally: Record<DungeonSetting, { single: number; double: number }> = { cave: { single: 0, double: 0 }, building: { single: 0, double: 0 }, manor: { single: 0, double: 0 } };
  let buildingHalls = 0, wideHalls = 0, wideBetweenSmall = 0;
  for (const setting of SETTINGS) {
    for (let s = 1; s <= 150; s++) {
      const p = generateDungeon({ seed: s * 104729 + 7, size: 'medium', setting, layoutRev: 12 });
      tally[setting].single += p.doors.filter(d => !d.span).length;
      tally[setting].double += p.doors.filter(d => d.span === 2).length;
      if (setting !== 'building') continue;
      for (const pass of p.passages ?? []) {
        buildingHalls++;
        const w = Math.max(...pass.widths);
        assert.ok(w === 1 || w === 2, `a building hall is one or two wide (${w})`);
        if (w === 2) {
          wideHalls++;
          const [a, b] = [p.rooms[pass.from], p.rooms[pass.to]];
          if (a.w * a.h < V12_LARGE_ROOM || b.w * b.h < V12_LARGE_ROOM) wideBetweenSmall++;
        }
      }
    }
  }
  assert.equal(tally.manor.single, 0, 'a manor\'s halls are two to four wide: every entrance a double door');
  assert.ok(tally.building.double > 0 && tally.building.single > tally.building.double * 3,
    `a small building is mostly single doors, with doubles on its wide halls: ${JSON.stringify(tally.building)}`);
  assert.ok(tally.cave.single > 0 && tally.cave.double > 0, `a cave mixes both, by passage width: ${JSON.stringify(tally.cave)}`);
  assert.equal(wideBetweenSmall, 0, 'a two-wide hall only ever joins two large rooms');
  assert.ok(wideHalls > 0 && wideHalls / buildingHalls < 0.3, `a building's halls are one wide by default: ${wideHalls}/${buildingHalls} two wide`);
});

test('a single door never stands at the end of a two-wide building hall with wall beside it', () => {
  // v11: 1,750 of 3,322 building doors over 400 seeds were one leaf in a mouth wider than the door.
  let single = 0, partial = 0;
  for (let s = 1; s <= 150; s++) {
    const p = generateDungeon({ seed: s * 104729 + 7, size: 'medium', setting: 'building', layoutRev: 12 });
    const wideRooms = new Set<number>();
    for (const pass of p.passages ?? []) if (Math.max(...pass.widths) >= 2) { wideRooms.add(pass.from); wideRooms.add(pass.to); }
    for (const d of p.doors) {
      if (d.span === 2) continue;
      single++;
      // A single door's square: the passage beyond it is one wide along the wall (no passage square beside the leaf
      // that the same straight run also feeds).
      const l = leaves(d)[0];
      const along = d.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
      const cor = new Set(p.corridorCells);
      const besideRun = [-1, 1].some(sgn => cor.has(`${l.x + along.x * sgn},${l.y + along.y * sgn}`) && cor.has(`${l.x + along.x * sgn + l.ox},${l.y + along.y * sgn + l.oy}`));
      if (besideRun) partial++;
    }
  }
  // Two hallways that meet just outside a room still share a mouth now and then; the hall itself is never wider.
  assert.ok(partial / single < 0.06, `single doors with a parallel run beside them: ${partial}/${single}`);
});

// ── Built v12 delves keep v11's guarantees ─────────────────────────────────────

const bfOf = (d: Awaited<ReturnType<typeof build>>): Battlefield => mapToBattlefield({
  width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
  tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
  terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
  rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
}).battlefield;

test('built v12 delves: every room reachable, every door a cut, every door shut keeps the party in, the finale wardable', async () => {
  const SEAL = 3;
  for (const setting of SETTINGS) {
    for (const seed of seedsFor(setting, 3)) {
      const d = await build(seed);
      assert.equal(d.delveGenVersion, 12);
      const bf = bfOf(d);
      const spawn = { x: d.spawnCells[0].x, y: d.spawnCells[0].y };
      const secret = d.secret ? `room-${d.secret.roomId}` : null;
      assert.deepEqual(unreachableRooms(bf, spawn).filter(id => id !== secret), [], `${setting} seed ${seed}: every room reachable`);
      for (const door of bf.doors) {
        const ls = doorEdges(door);
        const local = new Set<string>();
        for (const c of ls.flatMap(e => [e.a, e.b])) for (let dy = -SEAL; dy <= SEAL; dy++) for (let dx = -SEAL; dx <= SEAL; dx++) local.add(`${c.x + dx},${c.y + dy}`);
        const blocked = new Set(bf.blocked);
        for (let y = 0; y < bf.height; y++) for (let x = 0; x < bf.width; x++) if (!local.has(`${x},${y}`)) blocked.add(`${x},${y}`);
        const scan: Battlefield = { ...bf, blocked: [...blocked], doors: bf.doors.map(x => ({ ...x, state: x.id === door.id ? 'locked' as const : 'open' as const })) };
        const seen = reachableFrom(scan, ls[0].a, { doorsOpen: false });
        assert.equal(ls.some(e => seen.has(`${e.b.x},${e.b.y}`)), false, `${setting} seed ${seed}: door ${door.id} is walked around`);
      }
      const entrance = d.roomCells.find(r => r.kind === 'entrance') ?? d.roomCells[0];
      const shutIn = reachableFrom(bf, spawn, { doorsOpen: false });
      for (const r of bf.rooms) {
        if (r.id === `room-${entrance.id}`) continue;
        assert.equal(r.cells.some(k => shutIn.has(k)), false, `${setting} seed ${seed}: ${r.id} reachable with every door shut`);
      }
      assert.deepEqual(d.genNotes, [], `${setting} seed ${seed}: no door had to be dropped`);
      const ids = d.rooms.map(r => `room-${r.roomId}`);
      const ward = wardRoomDoors(structuredClone(bf), ids[2], ids, spawn);
      assert.ok(ward.warded.length > 0, `${setting} seed ${seed}: the finale is wardable (${ward.reason})`);
      // Every double door of the map reaches the engine as ONE door carrying both of its edges.
      const doubles = d.mapData.doors.filter(x => (x.span ?? 1) > 1).length;
      assert.equal(bf.doors.filter(x => doorEdges(x).length === 2).length, doubles, `${setting} seed ${seed}: ${doubles} double doors, each one engine door with two edges`);
    }
  }
});

test('determinism: one seed → one v12 plan and one v12 delve', async () => {
  for (const setting of SETTINGS) {
    const [seed] = seedsFor(setting, 1);
    assert.deepEqual(delvePlan(seed, 12), delvePlan(seed, 12));
    assert.equal(sha(await build(seed)), sha(await build(seed)));
  }
});

// ── Versions ─────────────────────────────────────────────────────────────────

test('new runs are v12 or newer (v13 from 0.8.351); a Gauntlet week takes v12 only from its row, and v11 weeks keep v11', () => {
  assert.ok(DELVE_GEN_VERSION >= 12);
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 0 }), DELVE_GEN_VERSION);
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 12 }), 12, 'a lobby made under v12 starts as v12');
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 11 }), 11, 'a lobby made under v11 starts as v11');
  const row = GAUNTLET_GEN_VERSIONS.find(r => r.genVersion === 12);
  assert.ok(row, 'v12 has a Gauntlet row');
  const [y, w] = row!.fromWeek.split('-W').map(Number);
  const before = `${y}-W${String(w - 1).padStart(2, '0')}`;
  assert.equal(gauntletGenVersionFor(before), 11, `${before} stays v11`);
  assert.equal(gauntletGenVersionFor(row!.fromWeek), 12);
  assert.equal(delveGenVersionForRun({ mode: 'gauntlet', weekId: before, delveGenVersion: 0 }), 11, 'a v11 week is v11 on a v12 client');
  assert.equal(gauntletGenVersionFor('2026-W40'), 11);
});
