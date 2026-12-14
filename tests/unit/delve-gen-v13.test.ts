/**
 * 0.8.351 (lane O-GEN) — delve generator v13.
 *
 * Pinned here:
 *   · v12 is byte for byte what it was: plan digests and whole built v12 delves, computed on main 1c582775 before any
 *     v13 code (the W46 Gauntlet is a v12 week);
 *   · v13 lays caves and manors exactly as v12 (only the plan's `layoutRev` differs), keeps 0 doors off their
 *     passage's axis, and its small buildings have no single door with a second straight run beside it (v12: 37 over
 *     400 seeds) and fewer doors sharing their mouth with any other passage (v12: 148 of 3,410 — the full count is
 *     `npx tsx scripts/audit-delve-gen.mjs`);
 *   · built v13 delves keep the guarantees (every room reachable, every door a cut, every door shut keeps the party in,
 *     the finale wardable);
 *   · v13 PATROLS: any of the three rooms, at most two rooms, a walker's route starts on its own square and runs on
 *     passage its body fits (a Large walker's 2x2 footprint included), and the build is deterministic;
 *   · new runs are v13; W46 stays v12 and v13 starts with its own row.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { delvePlan, delveSettingFor } from '../../packages/shared/src/proving/delveLayout.ts';
import { generateDungeon, type DungeonPlan, type DungeonSetting, type DungeonSize } from '../../packages/shared/src/proving/dungeonGen.ts';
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
const shaPlan = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const shaBuilt = (v: unknown): string => createHash('sha256').update(JSON.stringify(v, (k, val) => (k === 'createdAt' || k === 'updatedAt') ? 0 : val)).digest('hex').slice(0, 16);
const SETTINGS: DungeonSetting[] = ['cave', 'building', 'manor'];
const seedsFor = (setting: DungeonSetting, n: number): number[] => {
  const out: number[] = [];
  for (let s = 1; out.length < n && s < 5000; s++) if (delveSettingFor(s) === setting) out.push(s);
  return out;
};
const build = (seed: number, genVersion = 13, level = 3, partySize = 2) => buildDelve({
  seed, level, partySize, tier: 'veteran', hostUid: 'unit', name: `v12-${seed}`, fetchers: stubFetchers, genVersion,
});

/** Each leaf of a plan door (the passage square it stands on and the way out into the passage). */
function leaves(d: DungeonPlan['doors'][number]): Array<{ x: number; y: number; ox: number; oy: number }> {
  const side = d.side ?? 1;
  const out = d.orient === 'h' ? { ox: 0, oy: -side } : { ox: -side, oy: 0 };
  const cells = d.span === 2 ? [{ x: d.x, y: d.y }, d.orient === 'h' ? { x: d.x + 1, y: d.y } : { x: d.x, y: d.y + 1 }] : [{ x: d.x, y: d.y }];
  return cells.map(c => ({ ...c, ...out }));
}
/** A single door with another passage square of the same room's mouth beside its leaf; `straight`: that square's own
 *  next square out is passage too (a second run, parallel to the door's). */
function sharedMouth(p: DungeonPlan, straight: boolean): number {
  const cor = new Set(p.corridorCells);
  const roomOf = new Map<string, number>();
  for (const r of p.rooms) for (const c of r.cells) roomOf.set(c, r.id);
  let n = 0;
  for (const d of p.doors) {
    if (d.span === 2) continue;
    const l = leaves(d)[0];
    const along = d.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
    if ([-1, 1].some(s => {
      const nx = l.x + along.x * s, ny = l.y + along.y * s;
      return cor.has(`${nx},${ny}`) && roomOf.get(`${nx - l.ox},${ny - l.oy}`) === d.roomId && (!straight || cor.has(`${nx + l.ox},${ny + l.oy}`));
    })) n++;
  }
  return n;
}
function offAxis(p: DungeonPlan): number {
  const cor = new Set(p.corridorCells);
  const roomOf = new Map<string, number>();
  for (const r of p.rooms) for (const c of r.cells) roomOf.set(c, r.id);
  return p.doors.filter(d => leaves(d).some(l => roomOf.get(`${l.x - l.ox},${l.y - l.oy}`) !== d.roomId || !cor.has(`${l.x},${l.y}`) || !cor.has(`${l.x + l.ox},${l.y + l.oy}`))).length;
}

// ── v12 is untouched ────────────────────────────────────────────────────────────

/** sha256 (16 hex) of JSON.stringify(generateDungeon({ seed, size: 'medium', setting, layoutRev: 12 })) on main 1c582775. */
const V12_PLAN_PINS: Record<string, string> = {"3/cave":"6634dde338fc66f2","3/building":"98e6a856836b62d4","3/manor":"fdf5ac91dfe69866","8/cave":"c1118fbaac157423","8/building":"3e02528ea9ad105a","8/manor":"b17e188dfe0daa66","11/cave":"fd3a1f6c1f949717","11/building":"12330e6da1d6db8a","11/manor":"d0e0d012ad391652","21/cave":"247cd0c37376f485","21/building":"d95bb56fa7ac7997","21/manor":"93b82ebff8eedf7a","77/cave":"524be5e315d56cb7","77/building":"90275472c673b489","77/manor":"4c5d222bd9dad7f1","1234/cave":"38e838bdd654cd2b","1234/building":"febf456b19953e37","1234/manor":"51ebd223022eda7d"};
/** Whole built v12 delves (level 3, party 2, veteran, stub fetchers) digested the same way on main 1c582775. */
const V12_BUILT_PINS: Record<number, string> = {"1":"09745a257e96576e","3":"49435b674b27e6cf","4":"1f9146eccf704615","7":"45d5ec0ee4169067","21":"55861efdcc8d2516","40":"43c9bb5015a6c64a"};

test('v12 plans and built v12 delves are byte for byte what main laid', needsArt, async () => {
  for (const [k, pin] of Object.entries(V12_PLAN_PINS)) {
    const [seed, setting] = k.split('/');
    assert.equal(shaPlan(generateDungeon({ seed: Number(seed), size: 'medium', setting: setting as DungeonSetting, layoutRev: 12 })), pin, k);
  }
  for (const [seed, pin] of Object.entries(V12_BUILT_PINS)) {
    const d = await build(Number(seed), 12);
    assert.equal(d.patrols, undefined, 'a v12 delve carries no v13 patrol list');
    assert.equal(shaBuilt(d), pin, `built v12 seed ${seed}`);
  }
});

// ── v13 layout ──────────────────────────────────────────────────────────────────

test('v13: caves and manors are v12\'s plans; every door across its passage on every setting and size', () => {
  for (const setting of SETTINGS) {
    for (const size of ['small', 'medium', 'large'] as DungeonSize[]) {
      for (let s = 1; s <= 25; s++) {
        const seed = s * 7919 + 3;
        const p13 = generateDungeon({ seed, size, setting, layoutRev: 13 });
        assert.equal(p13.layoutRev, 13);
        assert.equal(offAxis(p13), 0, `${setting} ${size} ${seed}: off-axis doors`);
        assert.equal(p13.doorsOffAxis, 0);
        if (setting !== 'building') {
          const p12 = generateDungeon({ seed, size, setting, layoutRev: 12 });
          assert.deepEqual({ ...p13, layoutRev: 12 }, p12, `${setting} ${size} ${seed}: same as v12`);
        }
      }
    }
  }
});

test('v13 small buildings: no single door with a second straight run beside it, and fewer shared mouths than v12', () => {
  let shared12 = 0, shared13 = 0, parallel12 = 0, parallel13 = 0, doors12 = 0, doors13 = 0;
  for (let seed = 1; seed <= 200; seed++) {
    if (delveSettingFor(seed) !== 'building') continue;
    const p12 = delvePlan(seed, 12), p13 = delvePlan(seed, 13);
    shared12 += sharedMouth(p12, false); shared13 += sharedMouth(p13, false);
    parallel12 += sharedMouth(p12, true); parallel13 += sharedMouth(p13, true);
    doors12 += p12.doors.length; doors13 += p13.doors.length;
  }
  assert.ok(parallel12 > 0, `v12 has them (${parallel12})`);
  assert.equal(parallel13, 0, 'v13: a door beside a second straight run is a double door across both');
  assert.ok(shared13 < shared12 * 0.6, `v13 shared mouths ${shared13} vs v12 ${shared12} (doors ${doors13} vs ${doors12})`);
});

const bfOf = (d: Awaited<ReturnType<typeof build>>): Battlefield => mapToBattlefield({
  width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
  tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
  terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
  rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
}).battlefield;

test('built v13 delves: every room reachable, every door a cut, every door shut keeps the party in, the finale wardable', async () => {
  const SEAL = 3;
  for (const setting of SETTINGS) {
    for (const seed of seedsFor(setting, setting === 'building' ? 6 : 2)) {
      const d = await build(seed);
      assert.equal(d.delveGenVersion, 13);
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
    }
  }
});

// ── v13 patrols ─────────────────────────────────────────────────────────────────

test('v13 patrols: any of the three rooms, at most two rooms, each walker on its own route over passage its body fits', async () => {
  const byOrder = [0, 0, 0];
  let delves = 0, withPatrol = 0, large = 0;
  for (let seed = 1; seed <= 30; seed++) {
    for (const [level, party] of [[3, 2], [7, 4]] as const) {
      const d = await build(seed, 13, level, party);
      delves++;
      const ps = d.patrols ?? [];
      assert.ok(ps.length <= 2, `seed ${seed}: at most two rooms patrol`);
      assert.deepEqual(d.patrol ?? null, ps[0] ?? null, 'the old field is the first patrol');
      if (ps.length) withPatrol++;
      const passage = new Set(Object.keys(d.mapData.tiles).filter(k => !d.roomCells.some(r => r.cells.includes(k))));
      for (const p of ps) {
        const order = d.rooms.findIndex(r => r.roomId === p.roomId);
        assert.ok(order >= 0, 'a patrol belongs to one of the three rooms');
        byOrder[order]++;
        for (const w of p.walkers ?? []) {
          const tok = d.mapData.tokens.find(t => t.id === w.tokenId)!;
          assert.ok(tok, 'the walker is on the map');
          assert.deepEqual(tok.patrol?.route, w.route);
          assert.equal(tok.patrol?.homeRoomId, p.roomId);
          assert.deepEqual({ x: tok.x, y: tok.y }, w.route[0], 'the route starts on its square');
          const n = tok.size === 'large' ? 2 : 1;
          if (n === 2) large++;
          assert.ok(w.route.length >= 3 && w.route.length <= 8);
          for (let i = 0; i < w.route.length; i++) {
            if (i) assert.equal(Math.abs(w.route[i].x - w.route[i - 1].x) + Math.abs(w.route[i].y - w.route[i - 1].y), 1, 'one square at a time');
            for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) assert.ok(passage.has(`${w.route[i].x + dx},${w.route[i].y + dy}`), `seed ${seed}: the body stays on passage`);
          }
        }
      }
    }
  }
  assert.ok(withPatrol > delves * 0.7, `most v13 delves have a patrol (${withPatrol}/${delves})`);
  assert.ok(byOrder[0] > 0 && byOrder[1] > 0 && byOrder[2] > 0, `patrols leave every room (${byOrder})`);
  assert.ok(large > 0, 'a Large walker patrols where a hall is wide enough');
});

test('determinism: one seed → one v13 plan and one v13 delve', async () => {
  for (const setting of SETTINGS) {
    const [seed] = seedsFor(setting, 1);
    assert.deepEqual(delvePlan(seed, 13), delvePlan(seed, 13));
    assert.equal(shaBuilt(await build(seed)), shaBuilt(await build(seed)));
  }
});

test('new runs are v13; W46 stays the v12 week, and v13 starts with its own row', () => {
  // 0.8.353 (O-GEN2): v13 or newer (v14 is the newest; v13 itself is pinned in tests/unit/o-gen2-1106.test.ts).
  assert.ok(DELVE_GEN_VERSION >= 13);
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 0 }), DELVE_GEN_VERSION);
  assert.equal(gauntletGenVersionFor('2026-W46'), 12);
  const row = GAUNTLET_GEN_VERSIONS.find(r => r.genVersion === 13);
  assert.ok(row && row.fromWeek > '2026-W46', 'v13 starts after the v12 week');
  assert.equal(gauntletGenVersionFor(row!.fromWeek), 13);
  assert.equal(delveGenVersionForRun({ mode: 'gauntlet', weekId: '2026-W46', delveGenVersion: 0 }), 12, 'the v12 week is v12 on a v13 client');
});
