/**
 * 0.8.353 (lane T-FOG) — pwBszNhgW4I7Tzyl8xyy + KQkJRYgULKtJsDCHf6wl: "Sometimes I lose vision of most of a
 * room even while in the middle." The engine's sight at every saved point of both runs was right and the map's shading
 * equal to it (T-SIGHT, T-LOE); the loss lives in the page between saves. Pinned here:
 *   · a recompute a live stroke held back is retried by the fog itself once the stroke ends — before, it was dropped,
 *     and only the drag-end paths' own recomputeLoS calls caught the shading up (one that forgot would leave the map
 *     shaded from the squares of before the stroke until something else moved). On the reported room (seed 1412916431, the
 *     double door 67 open, the four heroes' squares; generator output, no run data);
 *   · each pass records what it was drawn from (`lastPass`), the watchdog's input;
 *   · `engineSightReadOnly` is the engine's answer and leaves the fog's own pending work alone;
 *   · the watchdog's rules (`utils/fogWatchdog.ts`): a sharp drop with nobody moved, a shading that stopped following the
 *     view, a painted set missing part of the engine's answer, a shrinking explored trail — each raised once, rate-limited,
 *     and not raised for a hero's move, a door shutting, a pass still tracing corner lines;
 *   · the page wiring (source pins): the watchdog is fed, the Report carries the "Sight:" line, and the seat's forced
 *     server read of the view never replaces a newer view.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import { advanceEngineSight, clearEngineSight, engineSightNow, engineSightReadOnly, engineVisibleCells, type SightViewer } from '../../packages/client/src/engine/fog/engineSight.ts';
import { pillTakesTap } from '../../packages/client/src/utils/doorPillTap.ts';
import { createFogWatchdog, fogTerrainKey, uiActionLabel, viewersDisagree, type FogAlarm, type FogPassInfo } from '../../packages/client/src/utils/fogWatchdog.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';
import { buildDelve } from '../../packages/client/src/proving/delve.ts';
import { mapToBattlefield } from '../../packages/shared/src/proving/mapToEncounter.ts';
import type { Battlefield, Cell } from '../../packages/shared/src/combat/types.ts';

beforeEach(() => { setActivePinia(createPinia()); clearEngineSight(); });

const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
async function battlefieldFor(seed: number, partySize: number): Promise<Battlefield> {
  const d = await buildDelve({ seed, level: 1, partySize, tier: 'veteran', hostUid: 'unit', name: `t-fog-${seed}`, fetchers: stubFetchers, genVersion: 12 });
  return mapToBattlefield({
    width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
    tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
    terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
    rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  }).battlefield;
}

const SEED = 1412916431;
/** The side door and the first room's double door the party had opened by the report. */
const OPENED = ['d-nd7pan-69', 'd-nd7pan-67'];
/** The user's four heroes before Speed of Thought (Battlebrain on 15,7 at the door) and after it (Battlebrain on 11,5): the engine
 *  gives the party the same 103 squares both times (T-LOE), so the stroke test starts the party further back, at the
 *  side door (the squares they explored to), where a walk into the room does change what is seen. */
const BEFORE: Record<string, Cell> = { psion: { x: 17, y: 6 }, monk: { x: 17, y: 7 }, battlemind: { x: 15, y: 7 }, ardent: { x: 15, y: 6 } };
const AFTER: Record<string, Cell> = { ...BEFORE, battlemind: { x: 11, y: 5 } };
const BACK: Record<string, Cell> = { psion: { x: 21, y: 5 }, monk: { x: 21, y: 6 }, battlemind: { x: 20, y: 6 }, ardent: { x: 20, y: 5 } };
const BACK_IN: Record<string, Cell> = { ...BACK, battlemind: { x: 11, y: 5 } };

async function hisRoom(): Promise<Battlefield> {
  const bf = await battlefieldFor(SEED, 4);
  for (const id of OPENED) assert.ok(bf.doors.some(d => d.id === id), `the seed lays door ${id}`);
  return { ...bf, doors: bf.doors.map(d => (OPENED.includes(d.id) ? { ...d, state: 'open' as const } : d)) };
}
const viewersAt = (at: Record<string, Cell>): SightViewer[] => Object.entries(at).map(([id, c]) => ({ id, x: c.x, y: c.y, size: 1, radius: Infinity }));
const sorted = (s: Iterable<string>): string[] => [...s].sort();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

function seatFog(bf: Battlefield, at: { value: Map<string, Cell> }, held: { value: boolean }) {
  const store = useMapEditorStore();
  store.gridWidth = bf.width; store.gridHeight = bf.height; store.fogMode = 'lineOfSight';
  for (const [id, c] of at.value) {
    // The sprites stay where the walk began: only the engine's committed squares move (a move window answered).
    store.tokens.push({ id, name: id, x: c.x, y: c.y, size: 'medium', color: 0xffffff, initials: id[0], statusEffects: [],
      isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  }
  const fog = useFogSync('c1', { value: false } as never, {
    suspendLoS: () => held.value,
    committedPositions: () => new Map(at.value),
    sightSource: () => bf,
  });
  fog.initLoS();
  fog.watchTokensForLoS();
  return { store, fog };
}

test("the reported room: a move committed while a stroke holds the fog is shaded once the stroke ends, with no drop path's call", async () => {
  const bf = await hisRoom();
  const at = ref(new Map<string, Cell>(Object.entries(BACK)));
  const held = ref(false);
  const { store, fog } = seatFog(bf, at, held);
  fog.recomputeLoS();
  await fog.whenSightSettled();
  const before = engineVisibleCells(bf, viewersAt(BACK));
  assert.deepEqual(sorted(store.currentlyVisibleCells), sorted(before), 'before: the map shades the engine\'s sight');
  const pass0 = fog.lastPass();
  assert.ok(pass0 && pass0.kind === 'engine' && pass0.settled, 'a finished engine pass is recorded');
  assert.equal(pass0!.viewers.get('battlemind'), '20,6', 'the pass names the squares it was drawn from');
  assert.equal(pass0!.terrainKey, fogTerrainKey(bf, []), 'and the doors it shaded with');

  // A stroke is live (the drag that answers Speed of Thought) when the engine commits the move to 11,5.
  held.value = true;
  at.value = new Map(at.value).set('battlemind', BACK_IN.battlemind);
  await nextTick();
  assert.ok(fog.heldSince() != null, 'the recompute was held back by the stroke');
  assert.deepEqual(sorted(store.currentlyVisibleCells), sorted(before), 'while the stroke is live the shading waits (never the dragged sprite)');

  // The stroke ends WITHOUT the drop path calling recomputeLoS (a path that forgets it, a latch cleared elsewhere).
  held.value = false;
  await wait(450);
  await fog.whenSightSettled();
  const after = engineVisibleCells(bf, viewersAt(BACK_IN));
  assert.notDeepEqual(sorted(after), sorted(before), 'the move changes what the party sees (else this proves nothing)');
  assert.deepEqual(sorted(store.currentlyVisibleCells), sorted(after), 'after: re-shaded from 11,5 by the fog itself');
  assert.equal(fog.heldSince(), null, 'nothing waits any more');
  assert.equal(fog.lastPass()!.viewers.get('battlemind'), '11,5');
  fog.stopSync();
});

test("a delve's fog doc only adds to the explored trail: the host's own echo, a few seconds behind, never puts it back", () => {
  const store = useMapEditorStore();
  store.fogMode = 'lineOfSight';
  const delve = useFogSync('c1', { value: true } as never, { exploredOnlyGrows: () => true });
  store.exploredCells = new Set(['1,1', '2,1', '11,5', '12,5']);
  // The echo of the push made before the party looked into the room (it carries only the corridor).
  delve.applyFogDoc({ exploredCells: ['1,1', '2,1'], revealedCells: [], fogMode: 'lineOfSight' });
  assert.deepEqual(sorted(store.exploredCells), sorted(['1,1', '2,1', '11,5', '12,5']), 'the room stays remembered');
  delve.applyFogDoc({ exploredCells: ['3,3'] });
  assert.ok(store.exploredCells.has('3,3'), 'a square only the doc knows (a reload, another tab) is added');
  // An ordinary campaign keeps the DM's word: the doc's explored set replaces the table's (a DM's reset).
  setActivePinia(createPinia());
  const table = useFogSync('c2', { value: false } as never, {});
  const s2 = useMapEditorStore();
  s2.exploredCells = new Set(['1,1', '9,9']);
  table.applyFogDoc({ exploredCells: ['1,1'] });
  assert.deepEqual(sorted(s2.exploredCells), ['1,1']);
});

test("engineSightReadOnly is the engine's answer and leaves the fog's pending corner lines alone", async () => {
  const bf = await hisRoom();
  const want = engineVisibleCells(bf, viewersAt(AFTER));
  clearEngineSight();
  // The fog starts a pass (centre lines now, corner lines pending), then the watchdog asks beside it.
  const first = engineSightNow(bf, viewersAt(AFTER));
  const cachedBefore = engineSightReadOnly(bf, viewersAt(AFTER), [], [], { cachedOnly: true });
  assert.equal(cachedBefore, null, 'nothing kept yet: the cached-only answer is null, not a partial set');
  const full = engineSightReadOnly(bf, viewersAt(AFTER));
  assert.deepEqual(sorted(full!), sorted(want), 'the read-only answer is the engine\'s whole answer');
  // Asking from OTHER squares read-only does not drop the fog's job: the fog still settles on the same answer.
  engineSightReadOnly(bf, viewersAt(BEFORE));
  let now = engineSightNow(bf, viewersAt(AFTER));
  assert.ok(now.visible.size >= first.visible.size, 'the shading only grows towards the answer');
  while (now.pending) { advanceEngineSight(Infinity); now = engineSightNow(bf, viewersAt(AFTER)); }
  assert.deepEqual(sorted(now.visible), sorted(want));
  assert.deepEqual(sorted(engineSightReadOnly(bf, viewersAt(AFTER), [], [], { cachedOnly: true })!), sorted(want), 'kept now: the cheap answer');
});

// ── The watchdog's rules ──────────────────────────────────────────────────────────────────────────────────────────

const pass = (visible: number, viewers: Record<string, string>, over: Partial<FogPassInfo> = {}): FogPassInfo =>
  ({ at: 0, kind: 'engine', settled: true, viewers: new Map(Object.entries(viewers)), terrainKey: 'T', visible, ...over });
const truth = (heroes: Record<string, string>, terrainKey = 'T') => ({ heroes: new Map(Object.entries(heroes)), terrainKey });

function dogWith(t0 = 1_000_000) {
  let t = t0;
  const out: FogAlarm[] = [];
  const dog = createFogWatchdog({ emit: a => out.push(a), now: () => t });
  return { dog, out, tick: (ms: number) => { t += ms; } };
}

test('watchdog: a sharp drop with the same hero squares, doors and clouds is raised once; a move, a door, a partial pass are not', () => {
  const H = { a: '11,5', b: '15,6' };
  const { dog, out, tick } = dogWith();
  dog.observe(pass(103, H), truth(H), 200);
  dog.observe(pass(100, H), truth(H), 200);
  assert.equal(out.length, 0, 'a small change is not a drop');
  dog.observe(pass(30, H, { settled: false }), truth(H), 200);
  assert.equal(out.length, 0, 'a pass still tracing corner lines is never judged');
  dog.observe(pass(41, H), truth(H), 200);
  assert.deepEqual(out.map(a => [a.kind, a.before, a.after]), [['fog_drop', 100, 41]], 'nobody moved, 59 of 100 squares went dark');
  // A hero's move or a door shutting legitimately changes the sight: no alarm.
  dog.observe(pass(100, H), truth(H), 200);
  dog.observe(pass(20, { ...H, a: '15,7' }), truth({ ...H, a: '15,7' }), 200);
  dog.observe(pass(100, H), truth(H), 200);
  dog.observe(pass(20, H), truth(H, 'door 67 shut'), 200);
  assert.equal(out.length, 1);
  // Rate limit: one per kind per minute, three per kind per tab.
  dog.observe(pass(100, H), truth(H), 200); dog.observe(pass(20, H), truth(H), 200);
  assert.equal(out.length, 1, 'inside the cool-down');
  for (let i = 0; i < 5; i++) { tick(61_000); dog.observe(pass(100, H), truth(H), 200); dog.observe(pass(20, H), truth(H), 200); }
  assert.equal(out.filter(a => a.kind === 'fog_drop').length, 3, 'three per tab at most');
});

test('watchdog: a shading drawn from other squares than the view has is raised once it has lasted; agreeing never is', () => {
  const { dog, out, tick } = dogWith();
  const view = truth({ a: '11,5', b: '15,6' });
  assert.equal(dog.audit(pass(103, { a: '11,5', b: '15,6', light: '3,3' }), view, false), null, 'agrees (an extra light is fine)');
  tick(10_000);
  assert.equal(dog.audit(pass(103, { a: '11,5', b: '15,6' }), view, false), null);
  // The fog still sees from the old square (or a hero stopped seeing).
  const stale = pass(78, { a: '15,7', b: '15,6' });
  assert.equal(dog.audit(stale, view, false), null, 'the first tick only starts the clock');
  tick(2000);
  assert.equal(dog.audit(stale, view, false), null, '2 s: a pass may still be on its way');
  tick(2500);
  const a = dog.audit(stale, view, false);
  assert.ok(a && a.kind === 'fog_stale' && a.staleMs! >= 4000, 'over 4 s: raised');
  assert.match(a!.why!.join(' '), /seen from 15,7, stands on 11,5/);
  tick(10_000);
  assert.equal(dog.audit(stale, view, false), null, 'one alarm per episode');
  // A stroke that is live holds the fog on purpose: it gets longer before the alarm.
  dog.audit(pass(103, { a: '11,5', b: '15,6' }), view, false);
  tick(61_000);
  const missingHero = pass(60, { b: '15,6' });
  dog.audit(missingHero, view, true); tick(6000);
  assert.equal(dog.audit(missingHero, view, true), null, 'a live stroke: not yet at 6 s');
  tick(10_000);
  const b = dog.audit(missingHero, view, true);
  assert.ok(b && /not seeing/.test(b.why!.join(' ')), 'a hero that stopped seeing is named');
  assert.equal(out.length, 2);
  assert.deepEqual(viewersDisagree(new Map([['x', '1,1']]), new Map([['x', '1,1']])), []);
  // A page that has never shaded while the view places the party (a reload whose map load is still on its way).
  const fresh = dogWith();
  fresh.dog.audit(null, view, false); fresh.tick(5000);
  const c = fresh.dog.audit(null, view, false);
  assert.ok(c && /never shaded/.test(c.why!.join(' ')), 'never shaded is raised too');
  assert.equal(dogWith().dog.audit(null, null, false), null, 'no view, no judgement');
});

test('watchdog: a painted set missing a sharp part of the engine\'s answer, and a shrinking explored trail', () => {
  const { dog, out } = dogWith();
  const engine = new Set(Array.from({ length: 100 }, (_, i) => `${i},0`));
  assert.equal(dog.compare(new Set([...engine].slice(0, 90)), engine), null, '10 dark squares are under the bar');
  const a = dog.compare(new Set([...engine].slice(0, 40)), engine);
  assert.ok(a && a.kind === 'fog_mismatch' && a.missing === 60 && a.engine === 100);
  const H = { a: '1,1' };
  dog.observe(pass(50, H), truth(H), 300);
  dog.observe(pass(50, H), truth(H), 290);
  assert.equal(out.filter(x => x.kind === 'explored_shrink').length, 0, 'ten squares is noise');
  dog.observe(pass(50, H), truth(H), 120);
  assert.deepEqual(out.filter(x => x.kind === 'explored_shrink').map(x => [x.exploredBefore, x.exploredAfter]), [[290, 120]]);
});

test('the last action is a label without names, and never what was typed', () => {
  const button = (text: string) => ({ tagName: 'SPAN', closest: () => ({ textContent: text, getAttribute: () => null }) });
  assert.equal(uiActionLabel({ type: 'click', target: button("End Ardentia's turn") }, ['Ardentia', 'Battlebrain']), 'click "End X\'s turn"');
  assert.equal(uiActionLabel({ type: 'pointerdown', target: { tagName: 'CANVAS' } }, [], { x: 11, y: 5 }), 'map press 11,5');
  assert.equal(uiActionLabel({ type: 'keydown', key: 'a', target: { tagName: 'INPUT' } }), null, 'typing in a box is never recorded');
  assert.equal(uiActionLabel({ type: 'keydown', key: 'a', target: { tagName: 'DIV' } }), 'key', 'a letter key is just "key"');
  assert.equal(uiActionLabel({ type: 'keydown', key: 'Escape', target: { tagName: 'DIV' } }), 'key Escape');
  assert.equal(uiActionLabel({ type: 'visibilitychange', target: null }), 'visibilitychange');
});

test('a CLOSE pill over your own hero gives the tap to the hero; it still opens, and floats over empty floor as before', () => {
  assert.equal(pillTakesTap({ inDelve: true, doorState: 'open', overPartyToken: true }), false, 'tapping the hero beside an open door never shuts it');
  assert.equal(pillTakesTap({ inDelve: true, doorState: 'closed', overPartyToken: true }), true, 'the pill over a party token still OPENS');
  assert.equal(pillTakesTap({ inDelve: true, doorState: 'open', overPartyToken: false }), true, 'the CLOSE pill on empty floor still closes');
  assert.equal(pillTakesTap({ inDelve: false, doorState: 'open', overPartyToken: true }), true, 'a table without the engine keeps its toggle');
  const vtt = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  // (T-STACK, merged the same day, renamed the pressed token `pressed`.)
  assert.match(vtt, /if \(badgeDoorId && pillTakesTap\(\{ inDelve: isProving\.value, overPartyToken: !!pressed,/);
});

test('page wiring: the watchdog is fed, the Report carries the Sight line, and an older server read never replaces a newer view', () => {
  const vtt = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /const fogWatch = useFogWatchdog\(\{/);
  assert.match(vtt, /passes: \(\) => store\.currentlyVisibleCells/);
  assert.match(vtt, /clock: provingNow/);
  assert.match(vtt, /const sight = fogWatch\.reportLine\(\);/);
  const client = fs.readFileSync('packages/client/src/composables/useEncounterClient.ts', 'utf8');
  assert.match(client, /data\.v < remoteVersion\) return;/);
  assert.match(vtt, /exploredOnlyGrows: \(\) => isDelve\.value/);
  const fogSrc = fs.readFileSync('packages/client/src/composables/useFogSync.ts', 'utf8');
  assert.match(fogSrc, /if \(opts\?\.suspendLoS\?\.\(\)\) \{ retryWhenReleased\(\); return; \}/);
});
