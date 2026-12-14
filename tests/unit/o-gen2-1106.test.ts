/**
 * 0.8.353 (lane O-GEN2) — the generator and client side of the O-GEN leftovers:
 *   · v13 stays byte for byte what main laid (plan digests and whole built v13 delves, objective XP aside), so the W47
 *     Gauntlet (a v13 week) replays the dungeon it was announced with;
 *   · v14 small buildings: halls carved a square of rock clear of the rooms they pass — single doors sharing their mouth
 *     with another passage drop from v13's count to a handful, 0 off-axis, caves and manors exactly v13's;
 *   · built v14 delves keep every guarantee (reachable, every door a cut, shut in, the finale wardable);
 *   · v14 Large walkers squeeze down a one-wide hall (`patrol.squeeze`);
 *   · the version rows: new runs are v14, W47 is v13, W48 is v14;
 *   · the objective's minor-quest XP; where the board opens (`boardOpenOn`); the follow-after-a-fight wiring.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { delvePlan, delveSettingFor } from '../../packages/shared/src/proving/delveLayout.ts';
import { generateDungeon, type DungeonPlan, type DungeonSetting, type DungeonSize } from '../../packages/shared/src/proving/dungeonGen.ts';
import { mapToBattlefield, reachableFrom, unreachableRooms, wardRoomDoors } from '../../packages/shared/src/proving/mapToEncounter.ts';
import { doorEdges } from '../../packages/shared/src/combat/geometry.ts';
import { gauntletGenVersionFor } from '../../packages/shared/src/proving/runTypes.ts';
import { buildDelve, DELVE_GEN_VERSION, delveGenVersionForRun } from '../../packages/client/src/proving/delve.ts';
import { calculateXP } from '../../packages/client/src/engine/monsterMath.ts';
import { bossRoomLine, objectiveHudLine } from '../../packages/client/src/components/proving/engineUi.ts';
import { boardOpenOn } from '../../packages/client/src/components/proving/boardOpen1106.ts';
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
const build = (seed: number, genVersion = 14, level = 3, partySize = 2, fetchers: Parameters<typeof buildDelve>[0]['fetchers'] = stubFetchers) => buildDelve({
  seed, level, partySize, tier: 'veteran', hostUid: 'unit', name: `v12-${seed}`, fetchers, genVersion,
});
const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

function leaves(d: DungeonPlan['doors'][number]): Array<{ x: number; y: number; ox: number; oy: number }> {
  const side = d.side ?? 1;
  const out = d.orient === 'h' ? { ox: 0, oy: -side } : { ox: -side, oy: 0 };
  const cells = d.span === 2 ? [{ x: d.x, y: d.y }, d.orient === 'h' ? { x: d.x + 1, y: d.y } : { x: d.x, y: d.y + 1 }] : [{ x: d.x, y: d.y }];
  return cells.map(c => ({ ...c, ...out }));
}
/** The audit's count (scripts/audit-delve-gen.mjs `sharedMouth`). */
function sharedMouth(p: DungeonPlan): number {
  const cor = new Set(p.corridorCells);
  const roomOf = new Map<string, number>();
  for (const r of p.rooms) for (const c of r.cells) roomOf.set(c, r.id);
  return p.doors.filter(d => {
    if (d.span === 2) return false;
    const l = leaves(d)[0];
    const along = d.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
    return [-1, 1].some(s => {
      const nx = l.x + along.x * s, ny = l.y + along.y * s;
      return cor.has(`${nx},${ny}`) && roomOf.get(`${nx - l.ox},${ny - l.oy}`) === d.roomId;
    });
  }).length;
}
function offAxis(p: DungeonPlan): number {
  const cor = new Set(p.corridorCells);
  const roomOf = new Map<string, number>();
  for (const r of p.rooms) for (const c of r.cells) roomOf.set(c, r.id);
  return p.doors.filter(d => leaves(d).some(l => roomOf.get(`${l.x - l.ox},${l.y - l.oy}`) !== d.roomId || !cor.has(`${l.x},${l.y}`) || !cor.has(`${l.x + l.ox},${l.y + l.oy}`))).length;
}

// ── v13 is untouched ────────────────────────────────────────────────────────────

/** sha256 (16 hex) of JSON.stringify(generateDungeon({ seed, size: 'medium', setting, layoutRev: 13 })) on main 4ffe40cc^2. */
const V13_PLAN_PINS: Record<string, string> = {"3/cave":"2d64441058688634","3/building":"a30e3d464aa06cde","3/manor":"1db0ea54054d58a9","8/cave":"1cc30f7ebaeab1d1","8/building":"a0b9938944cb0b84","8/manor":"9e5bd246c6fb2179","11/cave":"0005341c975460da","11/building":"61d21aad7f548f45","11/manor":"a2eefeafd97717a5","21/cave":"61951c337720bd15","21/building":"8aa5728a819a77dd","21/manor":"8aa05449fce0830b","77/cave":"d8c64c7614240645","77/building":"6956ca0bf1109fee","77/manor":"53ff2aa62ef63ba8","1234/cave":"116c864e15bdfaff","1234/building":"9771cc3fb0644d4f","1234/manor":"f4d25851f783435a"};
/** Whole built v13 delves (level 3, party 2, veteran, stub fetchers), the objective's new `xp` left out, on main. */
const V13_BUILT_PINS: Record<number, string> = {"1":"8801644467442c26","3":"e74eb2cdfeaf2a4b","4":"23435438329fc416","7":"b3098528fd29c56a","21":"135ed41b5cd4954b","40":"f35baebfded0282b"};

test('v13 plans and built v13 delves are byte for byte what main laid (the objective\'s XP aside)', needsArt, async () => {
  for (const [k, pin] of Object.entries(V13_PLAN_PINS)) {
    const [seed, setting] = k.split('/');
    assert.equal(shaPlan(generateDungeon({ seed: Number(seed), size: 'medium', setting: setting as DungeonSetting, layoutRev: 13 })), pin, k);
  }
  for (const [seed, pin] of Object.entries(V13_BUILT_PINS)) {
    const d = await build(Number(seed), 13);
    if (d.objective) delete d.objective.xp;
    assert.equal(shaBuilt(d), pin, `built v13 seed ${seed}`);
  }
});

// ── v14 layout ──────────────────────────────────────────────────────────────────

test('v14: caves and manors are v13\'s plans; every door across its passage on every setting and size', () => {
  for (const setting of SETTINGS) {
    for (const size of ['small', 'medium', 'large'] as DungeonSize[]) {
      for (let s = 1; s <= 20; s++) {
        const seed = s * 7919 + 3;
        const p14 = generateDungeon({ seed, size, setting, layoutRev: 14 });
        assert.equal(p14.layoutRev, 14);
        assert.equal(offAxis(p14), 0, `${setting} ${size} ${seed}: off-axis doors`);
        assert.equal(p14.doorsOffAxis, 0);
        if (setting !== 'building') {
          const p13 = generateDungeon({ seed, size, setting, layoutRev: 13 });
          assert.deepEqual({ ...p14, layoutRev: 13 }, p13, `${setting} ${size} ${seed}: same as v13`);
        }
      }
    }
  }
});

test('v14 small buildings: the halls keep rock between them and the rooms — shared mouths drop to a handful', () => {
  let s13 = 0, s14 = 0, d13 = 0, d14 = 0, plans = 0;
  for (let seed = 1; seed <= 200; seed++) {
    if (delveSettingFor(seed) !== 'building') continue;
    plans++;
    const p13 = delvePlan(seed, 13), p14 = delvePlan(seed, 14);
    s13 += sharedMouth(p13); s14 += sharedMouth(p14);
    d13 += p13.doors.length; d14 += p14.doors.length;
    // Deterministic per seed + version.
    if (seed % 25 === 1) assert.deepEqual(delvePlan(seed, 14), p14);
  }
  assert.ok(s13 > 20, `v13 has them (${s13} over ${plans} plans)`);
  assert.ok(s14 <= Math.max(3, Math.round(s13 * 0.1)), `v14 shared mouths ${s14} vs v13 ${s13} (doors ${d14} vs ${d13})`);
});

const bfOf = (d: Awaited<ReturnType<typeof build>>): Battlefield => mapToBattlefield({
  width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
  tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
  terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
  rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
}).battlefield;

test('built v14 delves: every room reachable, every door a cut, every door shut keeps the party in, the finale wardable', async () => {
  const SEAL = 3;
  for (const seed of seedsFor('building', 8)) {
    const d = await build(seed);
    assert.equal(d.delveGenVersion, 14);
    const bf = bfOf(d);
    const spawn = { x: d.spawnCells[0].x, y: d.spawnCells[0].y };
    const secret = d.secret ? `room-${d.secret.roomId}` : null;
    assert.deepEqual(unreachableRooms(bf, spawn).filter(id => id !== secret), [], `seed ${seed}: every room reachable`);
    for (const door of bf.doors) {
      const ls = doorEdges(door);
      const local = new Set<string>();
      for (const c of ls.flatMap(e => [e.a, e.b])) for (let dy = -SEAL; dy <= SEAL; dy++) for (let dx = -SEAL; dx <= SEAL; dx++) local.add(`${c.x + dx},${c.y + dy}`);
      const blocked = new Set(bf.blocked);
      for (let y = 0; y < bf.height; y++) for (let x = 0; x < bf.width; x++) if (!local.has(`${x},${y}`)) blocked.add(`${x},${y}`);
      const scan: Battlefield = { ...bf, blocked: [...blocked], doors: bf.doors.map(x => ({ ...x, state: x.id === door.id ? 'locked' as const : 'open' as const })) };
      const seen = reachableFrom(scan, ls[0].a, { doorsOpen: false });
      assert.equal(ls.some(e => seen.has(`${e.b.x},${e.b.y}`)), false, `seed ${seed}: door ${door.id} is walked around`);
    }
    const entrance = d.roomCells.find(r => r.kind === 'entrance') ?? d.roomCells[0];
    const shutIn = reachableFrom(bf, spawn, { doorsOpen: false });
    for (const r of bf.rooms) {
      if (r.id === `room-${entrance.id}`) continue;
      assert.equal(r.cells.some(k => shutIn.has(k)), false, `seed ${seed}: ${r.id} reachable with every door shut`);
    }
    assert.deepEqual(d.genNotes, [], `seed ${seed}: no door had to be dropped`);
    const ids = d.rooms.map(r => `room-${r.roomId}`);
    const ward = wardRoomDoors(structuredClone(bf), ids[2], ids, spawn);
    assert.ok(ward.warded.length > 0, `seed ${seed}: the finale is wardable (${ward.reason})`);
  }
});

// ── v14 squeeze walkers ─────────────────────────────────────────────────────────

/** Fetchers whose every monster is a Large standard brute (the stub's quick monsters are Medium). */
const largeFetchers = {
  async randomMonster(level: number) {
    return { name: 'Unit Ogre', level, size: 'large', groupRole: 'standard', role: 'brute', hp: 10 + level * 10, ac: 14 + level, fortitude: 14 + level, reflex: 12 + level, will: 12 + level, speed: 6, initiative: 0, perception: 0, powers: [] } as never;
  },
  async randomItem() { return null; },
};

test('v14 patrols: a Large walker with no hall wide enough squeezes down the one-wide hall; v13 gave it no beat', async () => {
  let squeezers = 0, v13Large = 0, checked = 0;
  for (const seed of seedsFor('building', 12)) {
    const d14 = await build(seed, 14, 5, 4, largeFetchers);
    const d13 = await build(seed, 13, 5, 4, largeFetchers);
    checked++;
    for (const p of d13.patrols ?? []) for (const w of p.walkers ?? []) if (d13.mapData.tokens.find(t => t.id === w.tokenId)?.size === 'large') v13Large++;
    const passage = new Set(Object.keys(d14.mapData.tiles).filter(k => !d14.roomCells.some(r => r.cells.includes(k))));
    for (const p of d14.patrols ?? []) {
      for (const w of p.walkers ?? []) {
        const tok = d14.mapData.tokens.find(t => t.id === w.tokenId)!;
        if (!w.squeeze) continue;
        squeezers++;
        assert.equal(tok.size, 'large');
        assert.equal(tok.patrol?.squeeze, true, 'the token carries the squeeze to the engine');
        assert.deepEqual({ x: tok.x, y: tok.y }, w.route[0]);
        for (let i = 0; i < w.route.length; i++) {
          assert.ok(passage.has(`${w.route[i].x},${w.route[i].y}`), `seed ${seed}: the squeezed body stays on passage`);
          if (i) assert.equal(Math.abs(w.route[i].x - w.route[i - 1].x) + Math.abs(w.route[i].y - w.route[i - 1].y), 1);
        }
      }
    }
  }
  assert.ok(squeezers > 0, `some v14 building delve sends a Large walker squeezing (${squeezers} over ${checked})`);
  console.log(`  v14 squeezing walkers ${squeezers} over ${checked} building delves (v13 Large walkers on the same seeds: ${v13Large})`);
});

// ── versions ────────────────────────────────────────────────────────────────────

test('new runs are v14; W46 v12, W47 v13 stay as announced; v14 from W48', () => {
  // 0.8.353 (O-FLOW-UX2): v15 (the ledge room) is the newest — new practice runs take it; W48 stays v14, W49 is v15.
  assert.equal(DELVE_GEN_VERSION, 15);
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 0 }), 15);
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 14 }), 14, 'a lobby made on v14 stays v14');
  assert.equal(gauntletGenVersionFor('2026-W46'), 12);
  assert.equal(gauntletGenVersionFor('2026-W47'), 13);
  assert.equal(gauntletGenVersionFor('2026-W48'), 14);
  assert.equal(delveGenVersionForRun({ mode: 'gauntlet', weekId: '2026-W47', delveGenVersion: 0 }), 13, 'the v13 week is v13 on a v14 client');
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 13 }), 13, 'a lobby made on v13 stays v13');
});

// ── the objective's XP ──────────────────────────────────────────────────────────

test('the objective pays a minor quest\'s XP (one standard monster of the party\'s level), said on the run card', async () => {
  for (const seed of [1, 3, 4]) {
    for (const level of [3, 9]) {
      const d = await build(seed, 14, level, 3);
      if (!d.objective) continue;
      assert.equal(d.objective.xp, calculateXP(level, 'standard'));
    }
  }
  const line = objectiveHudLine({ line: 'Open the strongbox.', name: 'the strongbox', reached: true, reachedBy: 'Ayla', usable: true, used: true, usedBy: 'Ayla', treasure: ['Belt of Vigor (heroic tier)'], points: 5000, xp: 150 }, 'end');
  assert.match(line, /\+150 XP/);
  assert.match(line, /\+5,000 board points/);
  const run = src('../../packages/client/src/composables/useDelveRun.ts');
  assert.match(run, /pb\?\.objective\?\.used \? \(pb\.objective\.xp \?\? 0\) : 0/, 'the run total counts it once used');
});

// ── where the board opens ───────────────────────────────────────────────────────

test('the board opens on the viewer\'s own board: Solo when every run of theirs this week is solo', () => {
  const e = (hostUid: string, tier: string, solo: boolean, rankScore: number) => ({ hostUid, tier, solo, rankScore });
  const entries = [e('a', 'veteran', false, 3e6), e('a', 'veteran', false, 2e6), e('me', 'veteran', true, 1e6), e('me', 'legend', true, 2e6)];
  // My best run is on Legend, solo: Legend · Solo.
  assert.deepEqual(boardOpenOn(entries, { tier: 'veteran', viewerUid: 'me' }), { tier: 'legend', solo: true, why: 'yours' });
  // I picked Veteran: my runs there are all solo → Solo, though the tier has party runs.
  assert.deepEqual(boardOpenOn(entries, { tier: 'veteran', viewerUid: 'me', tierPicked: true }), { tier: 'veteran', solo: true, why: 'yours' });
  // A viewer with a party run on the tier: Parties.
  assert.deepEqual(boardOpenOn([...entries, e('me', 'legend', false, 1e5)], { tier: 'legend', viewerUid: 'me', tierPicked: true }).solo, false);
  // Signed out: O-ROUTE-UX's tier rule.
  assert.deepEqual(boardOpenOn(entries, { tier: 'veteran' }), { tier: 'veteran', solo: false, why: 'tier' });
  assert.deepEqual(boardOpenOn(entries, { tier: 'legend' }), { tier: 'legend', solo: true, why: 'tier' });
  const page = src('../../packages/client/src/pages/GauntletBoardPage.vue');
  assert.match(page, /boardOpenOn\(entries\.value, \{ tier: tier\.value, viewerUid: auth\.currentUser\?\.uid \?\? null/);
});

// ── the companion after a fight, and at a lock ─────────────────────────────────

test('wiring: the companion makes for its hero when a fight ends, and a lock it tried is tried again', () => {
  const run = src('../../packages/client/src/composables/useDelveRun.ts');
  assert.match(run, /case 'PhaseChanged':\s*\n\s*if \(b\.to === 'exploration' && \(b\.from === 'cleared' \|\| b\.from === 'combat'\)\) await followAfterFight\(\);/);
  assert.match(run, /f\.command\.type !== 'OpenDoor' && f\.command\.type !== 'PickLock'/);
});

// ── WHPqRE6JY5tX1MzHbTER: the boss room named, and the run finished by the host ───────────────

test('the room card names the boss room before it is entered, and once it falls the host finishes the delve', async () => {
  const m = (o: Partial<Parameters<typeof bossRoomLine>[0]>) => bossRoomLine({ state: 'active', roomsCleared: 0, currentRoom: 1, roomTotal: 3, finaleWon: false, isHost: true, ...o });
  assert.match(m({})!, /Rooms cleared 0 of 3\. Room 3 is the boss room — clearing it wins the delve\./);
  assert.match(m({ roomsCleared: 2, currentRoom: 3 })!, /Next: Room 3, the BOSS room/);
  assert.match(m({ roomsCleared: 3, currentRoom: 3, finaleWon: true })!, /Final room cleared — the delve is won \(3 of 3 rooms\).*press Finish the delve/);
  assert.match(m({ roomsCleared: 3, currentRoom: 3, finaleWon: true, isHost: false })!, /the host ends the run with Finish the delve/);
  assert.equal(bossRoomLine({ state: 'complete', roomsCleared: 3, currentRoom: 3, roomTotal: 3, finaleWon: true, isHost: true }), null);
  const hud = src('../../packages/client/src/components/proving/ProvingRunHud.vue');
  assert.match(hud, /v-if="model\.isHost && model\.finaleWon"[\s\S]*?data-testid="delve-finish"[\s\S]*?@click="emit\('finish'\)"/);
  assert.match(hud, /v-if="model\.isHost && !model\.finaleWon"\s+class="prh-btn prh-btn--ghost prh-retreat"/, 'no Retreat once the delve is won');
  const vtt = src('../../packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /@finish="delveRun\.finishDelve"/);
  const run = src('../../packages/client/src/composables/useDelveRun.ts');
  assert.match(run, /holdOpenAfterFinale: true/, 'new runs explore on after the last fight');
  assert.ok(!/outcome: 'victory' \}\);\s*\}\s*return;\s*\}\s*if \(pb\.engineSide/.test(run), 'the finale clear no longer dispatches EndEncounter itself');
  // The map labels the finale's room on v14 builds; a v13 build carries no such label.
  const d14 = await build(5, 14), d13 = await build(5, 13);
  assert.ok(d14.mapData.labels.some(l => l.text.startsWith('Boss room')), 'v14 labels the boss room');
  assert.ok(!d13.mapData.labels.some(l => l.text.startsWith('Boss room')), 'v13 unchanged');
});
