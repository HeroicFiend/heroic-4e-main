/**
 * 0.8.353 (lane T-FOG2) — En8Z3glh94LAJkDajqIv: "I can see through walls" (a solo generator-v11 delve, seed
 * 3908583046, filed at round 0 with the hero still on its start square 8,3), and the sight half of bUzuAMIr7LobPZU4Lo8V
 * ("I have somehow lost sight of the ogre").
 *
 * What was found (lanes/t-fog2-1106.md): the engine saw exactly the start room, but the run's fog doc remembered 354
 * squares the engine never saw over the run. One way in, reproduced headless: until a delve's engine view exists (Start
 * before the first view, a reload, a resume) the fog fell back to the map's own raycaster — from the sprites, against
 * whatever walls the page held — and stamped what it lit into the explored trail for good. A delve now WAITS for the view
 * (`delveFogSource`, `useFogSync` kind 'wait'), and the watchdog learned the other direction (`fog_overlit`) and the
 * client-path guard (`fog_client_pass`).
 *
 * Pinned on the room the generator lays for the reported seed (generator output, no run data).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import { clearEngineSight, engineVisibleCells } from '../../packages/client/src/engine/fog/engineSight.ts';
import { delveFogSource } from '../../packages/client/src/utils/delveFogSource.ts';
import { engineFogSource, type FogSightSource } from '../../packages/client/src/utils/seatVisibility.ts';
import { createFogWatchdog, type FogAlarm, type FogPassInfo } from '../../packages/client/src/utils/fogWatchdog.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';
import { buildDelve } from '../../packages/client/src/proving/delve.ts';
import { mapToBattlefield } from '../../packages/shared/src/proving/mapToEncounter.ts';
import { buildTerrain, hasLineOfSight } from '../../packages/shared/src/combat/geometry.ts';
import type { Battlefield, PlayerView } from '../../packages/shared/src/combat/types.ts';

beforeEach(() => { setActivePinia(createPinia()); clearEngineSight(); });

const SEED = 3908583046;
const START = { x: 8, y: 3 };
const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };

let built: Awaited<ReturnType<typeof buildDelve>> | null = null;
async function hisDelve() {
  built ??= await buildDelve({ seed: SEED, level: 15, partySize: 1, tier: 'veteran', hostUid: 'unit', name: 't-fog2', fetchers: stubFetchers, genVersion: 11 });
  return built;
}
async function hisBattlefield(): Promise<Battlefield> {
  const d = await hisDelve();
  return mapToBattlefield({
    width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
    tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
    terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
    rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  }).battlefield;
}
const heroView = (bf: Battlefield | null): PlayerView => ({
  combatants: [{ id: 'hero', side: 'party', pos: { x: START.x, y: START.y, elev: 0 }, sizeCells: 1, size: 'medium' }],
  ...(bf ? { battlefield: bf } : {}), zones: [],
} as unknown as PlayerView);

test('the start square from the reported seed: the engine sees the start room (35 squares) and not the rock behind its walls', async () => {
  const bf = await hisBattlefield();
  const t = buildTerrain(bf);
  const room = bf.rooms.find(r => r.cells.includes(`${START.x},${START.y}`))!;
  assert.equal(room.cells.length, 35, 'the start room is 7 × 5');
  const sees = engineVisibleCells(bf, [{ id: 'hero', x: START.x, y: START.y, size: 1, radius: Infinity }]);
  assert.deepEqual([...sees].sort(), [...room.cells].sort(), 'at round 0 the engine sees exactly the start room');
  // The two squares the headless repro stamped explored (both on the reported run's list of remembered-but-never-seen squares).
  for (const k of ['8,2', '7,3']) {
    const [x, y] = k.split(',').map(Number);
    assert.equal(hasLineOfSight(t, START, 1, { x, y }, 1, 'probe'), false, `${k} is behind the start room's wall`);
    assert.equal(sees.has(k), false);
  }
});

test('delveFogSource: a delve with no engine view waits; a table keeps the map\'s own sight; a view shades from the engine', async () => {
  const bf = await hisBattlefield();
  assert.equal(delveFogSource({ proving: false, delve: false, view: null, viewerIds: null }), null, 'no run: the map\'s own fog');
  assert.deepEqual(delveFogSource({ proving: true, delve: true, view: null, viewerIds: null }), { kind: 'wait' }, 'a delve before its first view waits');
  assert.equal(delveFogSource({ proving: true, delve: false, view: null, viewerIds: null }), null, 'a table before its first view keeps the map\'s sight');
  assert.deepEqual(delveFogSource({ proving: true, delve: true, view: heroView(null), viewerIds: null }), { kind: 'wait' }, 'a view without a battlefield: wait');
  assert.equal(delveFogSource({ proving: true, delve: false, view: heroView(null), viewerIds: null })?.kind, 'client');
  const src = delveFogSource({ proving: true, delve: true, view: heroView(bf), viewerIds: null });
  assert.equal(src?.kind, 'engine');
  assert.deepEqual(src, engineFogSource(heroView(bf), null), 'with a view: exactly the engine source as before');
});

test('the real useFogSync: before the view the map raycaster lit and REMEMBERED squares behind walls; a delve now waits, then shades the engine\'s 35', async () => {
  const bf = await hisBattlefield();
  const d = await hisDelve();
  const store = useMapEditorStore();
  store.gridWidth = bf.width; store.gridHeight = bf.height; store.cellSize = d.mapData.grid.cellSize; store.fogMode = 'lineOfSight';
  // The page between the run's map and its view: the hero's sprite on its start square, the walls not those of this map
  // (none here — the rebuilt map still on its way); the raycaster is what the fog fell back to.
  store.walls = [];
  store.tokens.push({ id: 'hero', name: 'hero', x: START.x, y: START.y, size: 'medium', color: 0xffffff, initials: 'H', statusEffects: [],
    isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  const room = new Set(bf.rooms.find(r => r.cells.includes(`${START.x},${START.y}`))!.cells);

  // Before (0.8.352): the client path.
  {
    const fog = useFogSync('c-old', { value: false } as never, { suspendLoS: () => false, source: () => ({ kind: 'client', committed: null }) });
    fog.initLoS();
    fog.recomputeLoS();
    const behind = [...store.exploredCells].filter(k => !room.has(k));
    assert.ok(behind.length > 0, 'the old path remembered squares behind the start room\'s walls (else this proves nothing)');
    assert.ok(store.exploredCells.has('8,2') && store.exploredCells.has('7,3'), 'including the two the browser repro stamped');
  }

  // Now: a delve with no view waits — nothing lit, nothing remembered; the view's arrival shades the engine's answer.
  store.exploredCells = new Set();
  store.currentlyVisibleCells = new Set();
  const view = ref<PlayerView | null>(null);
  const fog = useFogSync('c-new', { value: false } as never, {
    suspendLoS: () => false,
    source: (): FogSightSource | null => delveFogSource({ proving: true, delve: true, view: view.value, viewerIds: null }),
  });
  fog.initLoS();
  fog.watchTokensForLoS();
  fog.recomputeLoS();
  assert.equal(store.currentlyVisibleCells.size, 0, 'no view: nothing lit');
  assert.equal(store.exploredCells.size, 0, 'no view: nothing remembered');
  assert.equal(fog.lastPass(), null, 'no shading pass recorded while waiting');
  // A token move while waiting changes nothing either.
  store.tokens[0].x = 9;
  await nextTick();
  assert.equal(store.exploredCells.size, 0);
  store.tokens[0].x = START.x;
  await nextTick();

  view.value = heroView(bf);
  await nextTick();
  await fog.whenSightSettled();
  assert.deepEqual([...store.currentlyVisibleCells].sort(), [...room].sort(), 'the view arrived: the engine\'s 35 squares, shaded at once');
  assert.deepEqual([...store.exploredCells].sort(), [...room].sort(), 'and only those remembered');
  assert.equal(fog.lastPass()?.kind, 'engine');
});

test('a table left behind stops shading: the previous delve\'s fog no longer lights (and remembers) squares behind this map\'s walls', async () => {
  // The previous run of the reporter's tab: generator v13 seed 1506436948 (the same 46 × 34 grid), a party of four.
  const prev = await buildDelve({ seed: 1506436948, level: 1, partySize: 4, tier: 'veteran', hostUid: 'unit', name: 'prev', fetchers: stubFetchers, genVersion: 13 });
  const prevBf = mapToBattlefield({
    width: prev.mapData.grid.width, height: prev.mapData.grid.height, cellSize: prev.mapData.grid.cellSize,
    tiles: prev.mapData.tiles, walls: prev.mapData.walls, doors: prev.mapData.doors,
    terrainMarkers: prev.mapData.terrainMarkers, traps: [], tokens: [],
    rooms: prev.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  }).battlefield;
  const bf = await hisBattlefield();
  const room = new Set(bf.rooms.find(r => r.cells.includes(`${START.x},${START.y}`))!.cells);
  const store = useMapEditorStore();
  store.gridWidth = bf.width; store.gridHeight = bf.height; store.fogMode = 'lineOfSight';
  // A: the previous run's page — its fog, with its own view still in hand (its battlefield, its party's squares).
  const prevView = { combatants: [], battlefield: prevBf, zones: [] } as unknown as PlayerView;
  const a = useFogSync('prev-run', { value: false } as never, { suspendLoS: () => false, source: () => engineFogSource(prevView, null) });
  a.initLoS();
  a.watchTokensForLoS();
  // Leaving that table (VttPage's onUnmounted).
  a.stopSync();
  // B: the user's run, their hero on 8,3; the engine's view is in.
  store.tokens.push({ id: 'hero', name: 'hero', x: START.x, y: START.y, size: 'medium', color: 0xffffff, initials: 'H', statusEffects: [],
    isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  const b = useFogSync('his-run', { value: false } as never, { suspendLoS: () => false,
    source: () => delveFogSource({ proving: true, delve: true, view: heroView(bf), viewerIds: null }) });
  b.initLoS();
  b.watchTokensForLoS();
  b.recomputeLoS();
  await b.whenSightSettled();
  assert.deepEqual([...store.currentlyVisibleCells].sort(), [...room].sort());
  // The ghost the previous table would draw from this square: the previous map's sight from 8,3 — two of its four squares
  // behind this map's start-room walls (the two the browser repro stamped; both on the reported run's list).
  const ghost = engineVisibleCells(prevBf, [{ id: 'ghost', x: START.x, y: START.y, size: 1, radius: Infinity }]);
  assert.ok(ghost.has('8,2') && ghost.has('7,3'), 'the previous map, seen from the start square, takes in 8,2 and 7,3 (else this proves nothing)');
  // A sprite update (the mirror, a tap) fires every token watcher still alive.
  store.tokens[0] = { ...store.tokens[0], x: START.x } as MapToken;
  store.tokens.push({ id: 'marker', name: 'm', x: 1, y: 1, size: 'medium', color: 0, initials: 'm', statusEffects: [], isPlayerControlled: false, visionRange: 0 } as unknown as MapToken);
  await nextTick();
  await b.whenSightSettled();
  assert.deepEqual([...store.currentlyVisibleCells].sort(), [...room].sort(), 'the lit squares stay this map\'s 35 (the left table did not write over them)');
  assert.equal(store.exploredCells.has('8,2') || store.exploredCells.has('7,3'), false, 'nothing behind the walls remembered');
  assert.equal(a.lastPass(), null, 'the left table never shaded again');
});

test('the watchdog: lit squares the engine does not see raise fog_overlit; a delve pass from the raycaster raises fog_client_pass', () => {
  const alarms: FogAlarm[] = [];
  let t = 0;
  const dog = createFogWatchdog({ emit: a => alarms.push(a), now: () => t });
  const engine = new Set(['8,3', '9,3', '10,3']);
  // T-FOG's compare looked for dark squares only: two lit squares behind a wall passed unnoticed.
  assert.equal(dog.compare(new Set([...engine, '8,2', '7,3']), engine), null, 'without judgeExtra: as before');
  const a = dog.compare(new Set([...engine, '8,2', '7,3']), engine, { judgeExtra: true });
  assert.equal(a?.kind, 'fog_overlit');
  assert.equal(a?.extra, 2);
  assert.deepEqual(a?.extraSample?.sort(), ['7,3', '8,2']);
  t += 120_000;
  assert.equal(dog.compare(engine, engine, { judgeExtra: true }), null, 'painted = engine: quiet');
  const pass: FogPassInfo = { at: t, kind: 'client', settled: true, viewers: new Map([['hero', '8,3']]), terrainKey: '', visible: 4 };
  dog.observe(pass, null, 37);
  assert.equal(alarms.at(-1)?.kind, 'fog_client_pass');
  assert.equal(alarms.filter(x => x.kind === 'fog_client_pass').length, 1);
  // The ghost: the map's lit squares are not the set this table's fog last wrote (a left table's fog wrote over them).
  const mine = new Set(engine);
  const own: FogPassInfo = { at: t, kind: 'engine', settled: true, viewers: new Map([['hero', '8,3']]), terrainKey: '', visible: 3, painted: mine };
  dog.observe(own, null, 37, mine);
  assert.equal(alarms.some(x => x.kind === 'fog_foreign_pass'), false, 'its own set: quiet');
  dog.observe(own, null, 37, new Set());
  assert.equal(alarms.some(x => x.kind === 'fog_foreign_pass'), false, 'an emptied set is a map load: quiet');
  dog.observe(own, null, 37, new Set(['8,3', '8,2', '7,3', '9,3']));
  const f = alarms.find(x => x.kind === 'fog_foreign_pass');
  assert.equal(f?.before, 3);
  assert.equal(f?.after, 4);
});

test('useFogSync records the very set each pass wrote (the watchdog\'s foreign-pass check reads it)', async () => {
  const bf = await hisBattlefield();
  const store = useMapEditorStore();
  store.gridWidth = bf.width; store.gridHeight = bf.height; store.fogMode = 'lineOfSight';
  store.tokens.push({ id: 'hero', name: 'hero', x: START.x, y: START.y, size: 'medium', color: 0xffffff, initials: 'H', statusEffects: [],
    isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  const fog = useFogSync('c', { value: false } as never, { suspendLoS: () => false,
    source: () => delveFogSource({ proving: true, delve: true, view: heroView(bf), viewerIds: null }) });
  fog.initLoS();
  fog.recomputeLoS();
  await fog.whenSightSettled();
  assert.equal(fog.lastPass()?.painted, store.currentlyVisibleCells, 'the pass names the set on the map');
  fog.stopSync();
  fog.recomputeLoS();
  assert.equal(fog.lastPass()?.painted, store.currentlyVisibleCells, 'a stopped fog writes nothing more');
});

test('source pins: the page asks delveFogSource; useFogSync stands down on wait before it lights or remembers anything', () => {
  const page = fs.readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /import \{ delveFogSource \} from '\.\.\/utils\/delveFogSource\.js';/);
  assert.match(page, /return delveFogSource\(\{ proving: true, delve: isDelve\.value, view: v,/);
  const sync = fs.readFileSync(new URL('../../packages/client/src/composables/useFogSync.ts', import.meta.url), 'utf8');
  const wait = sync.indexOf("if (src.kind === 'wait') return;");
  assert.ok(wait > 0, 'the wait branch');
  assert.ok(wait < sync.indexOf('losSystem.updateExplored(store.exploredCells, visible);'), 'before any explored stamp');
  assert.ok(wait < sync.indexOf('store.currentlyVisibleCells = visible;'), 'before any lit set is written');
  const dogSrc = fs.readFileSync(new URL('../../packages/client/src/composables/useFogWatchdog.ts', import.meta.url), 'utf8');
  assert.match(dogSrc, /dog\.compare\(deps\.painted\(\), engine, \{ judgeExtra: pass\.viewers\.size === truth\.heroes\.size \}\)/);
});
