/**
 * 0.8.351 (lane T-SIGHT) — pwBszNhgW4I7Tzyl8xyy: "Why don't I have vision here?" (a generator-v12 delve,
 * seed 2371545179, party of three from one seat; round 1 of the fight in the side room behind a locked double door).
 *
 * What was checked (lanes/t-sight-1105.md): the reported run replayed event for event, and at every one of its 96 batches the
 * map's fog (`engineSight` over the party's view) equals the engine's own sight square for square, with every foe in
 * the view on a lit square; the room rebuilt from the seed in a headless browser draws the same. Nothing in the engine
 * or the fog hid a square the rules let the party see. The squares that were dark were hidden by walls — the wall
 * beside a double door that covers only half of a four-wide hallway.
 *
 * Pinned here, on the room the generator lays for the reported seed (generator output, no run data):
 *   · from the squares the three heroes stood on, the REAL `useFogSync` shades exactly the engine's sight, all three
 *     foes stand on lit squares, and a move the engine commits (as a move window answered: the sprite does not move
 *     first) re-shades from the new square;
 *   · the dark squares of the room behind them are dark because of the wall beside its double door, not the door;
 *   · every door shape v12 makes (one leaf, two leaves; none stands on squares of its own): open, it hides nothing an
 *     empty doorway would show; shut, it blocks each leaf; and the map's fog equals the engine from both sides.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import { clearEngineSight, engineVisibleCells } from '../../packages/client/src/engine/fog/engineSight.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';
import { buildDelve } from '../../packages/client/src/proving/delve.ts';
import { delveSettingFor } from '../../packages/shared/src/proving/delveLayout.ts';
import { mapToBattlefield } from '../../packages/shared/src/proving/mapToEncounter.ts';
import { buildTerrain, doorEdges, hasLineOfSight, inBounds, isSolid, type Terrain } from '../../packages/shared/src/combat/geometry.ts';
import type { Battlefield, Cell } from '../../packages/shared/src/combat/types.ts';

beforeEach(() => { setActivePinia(createPinia()); clearEngineSight(); });

const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
async function battlefieldFor(seed: number, partySize: number): Promise<Battlefield> {
  const d = await buildDelve({ seed, level: 1, partySize, tier: 'veteran', hostUid: 'unit', name: `t-sight-${seed}`, fetchers: stubFetchers, genVersion: 12 });
  return mapToBattlefield({
    width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
    tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
    terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
    rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
  }).battlefield;
}

const SEED = 2371545179;
/** The doors the party had opened by the report: the start room's, the middle room's two, its south door, and the
 *  side room's locked double door (forced). */
const OPENED = ['d-137yfyz-1p', 'd-137yfyz-1s', 'd-137yfyz-2a', 'd-137yfyz-1v', 'd-137yfyz-1z'];
/** Where the user's three heroes and the three foes of the side room stood when the report was filed. */
const HEROES = { warlord: { x: 23, y: 8 }, fighter: { x: 21, y: 9 }, barbarian: { x: 22, y: 9 } };
const FOES = [{ x: 19, y: 8 }, { x: 20, y: 10 }, { x: 21, y: 10 }];

const k = (c: Cell): string => `${c.x},${c.y}`;
function engineSight(t: Terrain, viewers: Cell[]): Set<string> {
  const out = new Set<string>();
  for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) {
    if (viewers.some(v => (v.x === x && v.y === y) || hasLineOfSight(t, v, 1, { x, y }, 1, 'probe'))) out.add(`${x},${y}`);
  }
  return out;
}

async function reportRoom(): Promise<Battlefield> {
  const bf = await battlefieldFor(SEED, 3);
  for (const id of OPENED) assert.ok(bf.doors.some(d => d.id === id), `the seed lays door ${id}`);
  return { ...bf, doors: bf.doors.map(d => (OPENED.includes(d.id) ? { ...d, state: 'open' as const } : d)) };
}

test("a user's side room: the map shades exactly the engine's sight from their three heroes, and re-shades on a committed move", async () => {
  const bf = await reportRoom();
  const side = bf.doors.find(d => d.id === 'd-137yfyz-1z')!;
  assert.equal(doorEdges(side).length, 2, "the side room's door is a double door (generator v12)");
  const store = useMapEditorStore();
  store.gridWidth = bf.width; store.gridHeight = bf.height; store.fogMode = 'lineOfSight';
  // One seat, three heroes — three player-controlled tokens. The fighter's SPRITE stays on 27,9 (the middle room's
  // doorway) throughout: only the engine's committed square moves, as when a move window is answered.
  const at = ref(new Map<string, Cell>([['warlord', HEROES.warlord], ['fighter', { x: 27, y: 9 }], ['barbarian', HEROES.barbarian]]));
  for (const [id, c] of at.value) {
    store.tokens.push({ id, name: id, x: c.x, y: c.y, size: 'medium', color: 0xffffff, initials: id[0], statusEffects: [],
      isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  }
  const fog = useFogSync('c1', { value: false } as never, {
    suspendLoS: () => false,
    committedPositions: () => new Map(at.value),
    sightSource: () => bf,
  });
  fog.initLoS();
  fog.watchTokensForLoS();
  fog.recomputeLoS();
  await fog.whenSightSettled();
  const t = buildTerrain(bf);
  const before = engineSight(t, [HEROES.warlord, { x: 27, y: 9 }, HEROES.barbarian]);
  assert.deepEqual([...store.currentlyVisibleCells].sort(), [...before].sort(), 'before the move: fog = engine');

  // The move lands: a new committed square for the fighter, no sprite write (the watcher on committed squares re-shades).
  at.value = new Map(at.value).set('fighter', HEROES.fighter);
  await nextTick();
  await fog.whenSightSettled();
  const after = engineSight(t, Object.values(HEROES));
  assert.notDeepEqual([...after].sort(), [...before].sort(), 'the move changes what the party sees (else this proves nothing)');
  assert.deepEqual([...store.currentlyVisibleCells].sort(), [...after].sort(), 'after the move: re-shaded from 21,9');
  for (const f of FOES) {
    assert.ok(store.currentlyVisibleCells.has(k(f)), `the foe on ${k(f)} stands on a lit square`);
    for (const h of Object.values(HEROES)) assert.ok(hasLineOfSight(t, h, 1, f, 1, 'probe'), `${k(h)} sees ${k(f)}`);
  }
  // The whole side room is in the party's sight.
  const room = bf.rooms.find(r => r.cells.includes(k(FOES[0])))!;
  for (const c of room.cells) assert.ok(store.currentlyVisibleCells.has(c), `side room square ${c} is lit`);
});

test("a user's room: what stays dark behind the party is hidden by the wall beside the middle room's double door", async () => {
  const bf = await reportRoom();
  const t = buildTerrain(bf);
  const sees = engineSight(t, Object.values(HEROES));
  // The middle room (east of the four-wide hallway): its double door fills only the hallway's lower two rows; the wall
  // on the 26|27 line beside rows 7 and 8 is the jamb.
  const jamb = [{ a: { x: 26, y: 7 }, b: { x: 27, y: 7 } }, { a: { x: 26, y: 8 }, b: { x: 27, y: 8 } }];
  for (const w of jamb) assert.ok(bf.walls.some(x => k(x.a) === k(w.a) && k(x.b) === k(w.b)), `the jamb wall ${k(w.a)}|${k(w.b)} is on the map`);
  const dark = ['28,6', '29,6', '28,5'];
  for (const c of dark) assert.equal(sees.has(c), false, `${c} is out of the party's sight`);
  const noJamb = buildTerrain({ ...bf, walls: bf.walls.filter(x => !jamb.some(w => k(x.a) === k(w.a) && k(x.b) === k(w.b))) });
  const seesNoJamb = engineSight(noJamb, Object.values(HEROES));
  for (const c of dark) assert.ok(seesNoJamb.has(c), `${c} is hidden by that wall: without it the party would see it`);
});

const SETTINGS = ['cave', 'building', 'manor'] as const;
function seedsFor(setting: string, n: number): number[] {
  const out: number[] = [];
  for (let s = 1; out.length < n && s < 5000; s++) if (delveSettingFor(s) === setting) out.push(s);
  return out;
}
function seenFrom(t: Terrain, v: Cell, r: number): Set<string> {
  const out = new Set<string>();
  for (let y = v.y - r; y <= v.y + r; y++) for (let x = v.x - r; x <= v.x + r; x++) {
    if (inBounds(t, { x, y }) && hasLineOfSight(t, v, 1, { x, y }, 1, 'probe')) out.add(`${x},${y}`);
  }
  return out;
}

test('every door shape generator v12 makes: open hides nothing an empty doorway shows, shut blocks each leaf, the fog agrees', async () => {
  const shapes = new Map<string, number>();
  let views = 0;
  const seeds = [...SETTINGS.flatMap(s => seedsFor(s, 2)), SEED];
  for (const seed of seeds) {
    const bf = await battlefieldFor(seed, 2);
    for (const d of bf.doors) {
      const edges = doorEdges(d);
      const shape = d.cells.length ? `on ${d.cells.length} squares` : `${edges.length} leaf`;
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
      const open: Battlefield = { ...bf, doors: bf.doors.map(x => (x.id === d.id ? { ...x, state: 'open' as const } : x)) };
      const shut: Battlefield = { ...bf, doors: bf.doors.map(x => (x.id === d.id ? { ...x, state: 'closed' as const } : x)) };
      const none: Battlefield = { ...bf, doors: bf.doors.filter(x => x.id !== d.id) };
      const tOpen = buildTerrain(open), tShut = buildTerrain(shut), tNone = buildTerrain(none);
      for (const e of edges) {
        assert.ok(hasLineOfSight(tOpen, e.a, 1, e.b, 1), `${seed} ${d.id}: an open leaf is seen across`);
        assert.equal(hasLineOfSight(tShut, e.a, 1, e.b, 1), false, `${seed} ${d.id}: a shut leaf blocks sight`);
      }
      for (const f of [...edges.flatMap(e => [e.a, e.b]), ...d.cells]) {
        if (isSolid(tNone, f)) continue;
        const withDoor = seenFrom(tOpen, f, 6);
        assert.deepEqual([...withDoor].sort(), [...seenFrom(tNone, f, 6)].sort(), `${seed} ${d.id} from ${k(f)}: open door = empty doorway`);
        clearEngineSight();
        const fogged = engineVisibleCells(open, [{ id: 'probe', x: f.x, y: f.y, size: 1, radius: 6 }], []);
        assert.deepEqual([...fogged].filter(c => !isSolid(tOpen, { x: Number(c.split(',')[0]), y: Number(c.split(',')[1]) })).sort(),
          [...withDoor].filter(c => !isSolid(tOpen, { x: Number(c.split(',')[0]), y: Number(c.split(',')[1]) })).sort(),
          `${seed} ${d.id} from ${k(f)}: the fog shades what the engine sees`);
        views++;
      }
    }
  }
  assert.ok((shapes.get('1 leaf') ?? 0) > 0 && (shapes.get('2 leaf') ?? 0) > 0, `single and double doors both checked: ${JSON.stringify([...shapes])}`);
  assert.deepEqual([...shapes.keys()].filter(s => s.startsWith('on ')), [], 'v12 lays no door on squares of its own');
  assert.ok(views > 100, `flank views checked: ${views}`);
});
