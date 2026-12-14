/**
 * The delve's map shading is the ENGINE's sight, square by square (lane client-1003, owed since 0.8.330).
 *
 * 0.8.330 taught the engine to see by corner lines (`hasLineOfSight` → `cornerLinesClear`, PHB p.273): a lone pillar
 * gives cover rather than a shadow, and a hero at the end of a wall sees past it. The map kept its own raycaster from
 * the token's centre, so squares the engine let the seat target were drawn dark (and the fog hides tokens on unseen
 * squares). This drives the REAL `useFogSync` over the REAL map store with the engine's own view of a harness
 * encounter, and compares every square with the engine's `hasLineOfSight` — no copy of the rule lives here.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import { LineOfSightSystem, blockingTerrainWalls } from '../../packages/client/src/engine/fog/LineOfSightSystem.ts';
// Imported statically, beside useFogSync: a dynamic import() here would load a second copy of the module (this file
// runs as CommonJS), with its own kept answers.
import { advanceEngineSight, clearEngineSight, engineSightKept, engineSightNow, engineVisibleCells, sightZonesOf } from '../../packages/client/src/engine/fog/engineSight.ts';
import type { MapToken, WallSegment } from '../../packages/client/src/engine/types.ts';
import { buildTerrain, hasLineOfSight, lineClear } from '../../packages/shared/src/combat/geometry.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { arena, encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';

beforeEach(() => { setActivePinia(createPinia()); });

/** 12 × 12 room (rock border), a lone pillar at 5,6 east of the hero, and a wall stub on the edge between columns 7
 *  and 8 from the top border down to row 4 — its end is a grid corner the hero's corner can lean around. */
const PILLAR = '5,6';
const STUB = [1, 2, 3, 4].map(y => ({ a: { x: 7, y }, b: { x: 8, y } }));

function delve(heroAt: { x: number; y: number }) {
  const bf = arena(12, 12, { blocked: [PILLAR], walls: STUB });
  const state = encounter({ battlefield: bf, combatants: [
    pc('hero', { name: 'Ayla', pos: { ...heroAt, elev: 0 } }),
    monster('gob', { name: 'Goblin', pos: { x: 9, y: 2, elev: 0 } }),
  ] });
  return { state, v: view(state, 'party') };
}

async function shade(heroAt: { x: number; y: number }, v: ReturnType<typeof view>): Promise<Set<string>> {
  const store = useMapEditorStore();
  store.gridWidth = 12; store.gridHeight = 12; store.fogMode = 'lineOfSight';
  store.tokens.push({ id: 'hero', name: 'Ayla', x: heroAt.x, y: heroAt.y, size: 'medium', color: 0xffffff, initials: 'A',
    statusEffects: [], isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  const fog = useFogSync('c1', { value: false } as never, {
    suspendLoS: () => false,
    committedPositions: () => new Map(v.combatants.map(c => [c.id, { x: c.pos.x, y: c.pos.y }])),
    sightSource: () => v.battlefield,
  });
  fog.initLoS();
  fog.recomputeLoS();
  const first = new Set(store.currentlyVisibleCells);
  await fog.whenSightSettled();
  // The first shading is the centre lines only; the corner lines land between frames — never past the answer.
  for (const k of first) assert.ok(store.currentlyVisibleCells.has(k), `${k} was shaded early and then taken back`);
  return new Set(store.currentlyVisibleCells);
}

function engineSees(v: ReturnType<typeof view>, at: { x: number; y: number }): Set<string> {
  const t = buildTerrain(v.battlefield);
  const out = new Set<string>();
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    if ((x === at.x && y === at.y) || hasLineOfSight(t, at, 1, { x, y }, 1, 'hero')) out.add(`${x},${y}`);
  }
  return out;
}

for (const at of [{ x: 2, y: 6 }, { x: 7, y: 5 }, { x: 3, y: 2 }]) {
  test(`the shaded squares are exactly the engine's line of sight — hero at ${at.x},${at.y}`, async () => {
    const { v } = delve(at);
    const drawn = await shade(at, v);
    const engine = engineSees(v, at);
    assert.deepEqual([...drawn].sort(), [...engine].sort());
  });
}

test('a lone pillar gives cover, not a shadow: the square straight behind it is drawn', async () => {
  const at = { x: 2, y: 6 };
  const { v } = delve(at);
  assert.ok((await shade(at, v)).has('8,6'), 'the engine sees past the pillar by a corner line, so the map shows the square');
});

test("around the end of a wall: the goblin the engine shows Ayla stood in the old raycaster's dark — now drawn", async () => {
  const at = { x: 7, y: 5 };
  const { state, v } = delve(at);
  assert.ok(v.combatants.some(c => c.id === 'gob'), 'the engine puts the goblin in the party view (seen around the corner)');
  assert.ok((await shade(at, v)).has('9,2'), "the goblin's square is drawn");
  // What the map drew before: the raycaster from the token's centre, rock squares as four opaque edges each.
  const cs = 64;
  const walls: WallSegment[] = [
    ...blockingTerrainWalls(state.battlefield.blocked.map(cell => ({ cell, type: 'blocking' })), cs),
    ...STUB.map((w, i) => ({ id: `stub${i}`, x1: w.b.x * cs, y1: w.a.y * cs, x2: w.b.x * cs, y2: (w.a.y + 1) * cs, type: 'normal' as const })),
  ];
  const old = new LineOfSightSystem(cs, 12, 12).computeVisibility(
    [{ id: 'hero', x: at.x * cs + cs / 2, y: at.y * cs + cs / 2, isPlayerControlled: true, visionRange: 10 }], walls, []);
  assert.equal(old.has('9,2'), false, 'the old shading hid the goblin the engine lets Ayla target');
});

test('the corner rule is what the map now reads: squares only a corner line reaches are drawn', async () => {
  const at = { x: 7, y: 5 };
  const { v } = delve(at);
  const drawn = await shade(at, v);
  const t = buildTerrain(v.battlefield);
  const cornerOnly = [...engineSees(v, at)].filter(k => {
    const [x, y] = k.split(',').map(Number);
    return !(x === at.x && y === at.y) && !lineClear(t, at, { x, y }, 'sight', 'hero');
  });
  assert.ok(cornerOnly.length > 0, 'at the end of the wall stub some squares are seen only around the corner');
  for (const k of cornerOnly) assert.ok(drawn.has(k), `${k} is seen by a corner line and must be drawn`);
});

test('a creature in the seat\'s view never stands on a dark square', async () => {
  const at = { x: 7, y: 5 };
  const { v } = delve(at);
  const drawn = await shade(at, v);
  for (const c of v.combatants) if (c.side !== 'party') assert.ok(drawn.has(`${c.pos.x},${c.pos.y}`), `${c.name} is in the view but drawn dark`);
});

test('an ordinary campaign (no sight source) keeps the raycaster and the vision radius', () => {
  const store = useMapEditorStore();
  store.gridWidth = 30; store.gridHeight = 5; store.fogMode = 'lineOfSight';
  store.tokens.push({ id: 'pc', name: 'P', x: 1, y: 2, size: 'medium', color: 0, initials: 'P', statusEffects: [],
    isPlayerControlled: true, visionRange: 4 } as unknown as MapToken);
  const fog = useFogSync('c1', { value: false } as never, { suspendLoS: () => false });
  fog.initLoS();
  fog.recomputeLoS();
  assert.ok(store.currentlyVisibleCells.has('3,2'));
  assert.equal(store.currentlyVisibleCells.has('20,2'), false, 'the token sees only its radius');
});

// ── Review fixes (lane fix-client-1003) ─────────────────────────────────────

/** A small seeded generator, so a failing room can be rebuilt from its number. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let r = Math.imul(s ^ (s >>> 15), 1 | s); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}

test('fuzz: in a few hundred random small rooms the shading is exactly the engine\'s line of sight, both ways', async () => {
  const W = 14, H = 12;
  const misses: string[] = [];
  for (let room = 0; room < 300; room++) {
    const r = rng(1000 + room);
    // Three kinds of room: rock and thin walls; dense rock with a few walls; rock alone (a map with no wall segment at
    // all, where the engine's centre line slips between two rocks that meet at a corner — `crossesWall` is skipped).
    const [rock, wallRate] = ([[0.18, 0.12], [0.4, 0.03], [0.38, 0]] as const)[room % 3];
    const blocked: string[] = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (r() < rock) blocked.push(`${x},${y}`);
    const walls: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }> = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (x + 1 < W - 1 && r() < wallRate) walls.push({ a: { x, y }, b: { x: x + 1, y } });
      if (y + 1 < H - 1 && r() < wallRate) walls.push({ a: { x, y }, b: { x, y: y + 1 } });
    }
    const bf = arena(W, H, { blocked, walls });
    const t = buildTerrain(bf);
    const open: Array<{ x: number; y: number }> = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (!t.blocked.has(`${x},${y}`)) open.push({ x, y });
    if (!open.length) continue;
    const at = open[Math.floor(r() * open.length)];
    const drawn = engineVisibleCells(bf, [{ id: 'v', x: at.x, y: at.y, size: 1, radius: Infinity }]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const engine = (x === at.x && y === at.y) || hasLineOfSight(t, at, 1, { x, y }, 1, 'v');
      if (engine !== drawn.has(`${x},${y}`)) misses.push(`room ${room}: viewer ${at.x},${at.y} → ${x},${y} engine ${engine ? 'sees' : 'does not see'}, map ${drawn.has(`${x},${y}`) ? 'drawn' : 'dark'}`);
    }
  }
  assert.deepEqual(misses, []);
});

test('a step does not blink out what a corner line showed: a corner-only square stays drawn from the first shading on', async () => {
  const from = { x: 7, y: 5 }, to = { x: 7, y: 6 };
  const { v } = delve(from);
  const t = buildTerrain(v.battlefield);
  // The squares only a corner line reaches, from both squares (the engine's answer, not a copy of it).
  const cornerOnly = (at: { x: number; y: number }): Set<string> => {
    const out = new Set<string>();
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      if (hasLineOfSight(t, at, 1, { x, y }, 1, 'hero') && !lineClear(t, at, { x, y }, 'sight', 'hero')) out.add(`${x},${y}`);
    }
    return out;
  };
  const before = cornerOnly(from);
  const both = [...cornerOnly(to)].filter(k => before.has(k));
  assert.ok(both.length > 0, 'some square is seen only around the corner from both squares');

  const store = useMapEditorStore();
  store.gridWidth = 12; store.gridHeight = 12; store.fogMode = 'lineOfSight';
  store.tokens.push({ id: 'hero', name: 'Ayla', x: from.x, y: from.y, size: 'medium', color: 0xffffff, initials: 'A',
    statusEffects: [], isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  let at = from;
  const fog = useFogSync('c1', { value: false } as never, {
    suspendLoS: () => false,
    committedPositions: () => new Map([['hero', at]]),
    sightSource: () => v.battlefield,
  });
  // 0.8.353 (T-FOG2): stopSync now ends a fog for good (a left table never shades the next one) — forget the kept answers directly.
  clearEngineSight(); // this test starts from none
  assert.deepEqual(engineSightKept(), { answers: 0, cells: 0 });
  fog.initLoS();
  fog.recomputeLoS();
  await fog.whenSightSettled();
  for (const k of both) assert.ok(store.currentlyVisibleCells.has(k), `${k} is drawn before the step`);

  // WHEN the hero steps one square THEN the first shading (centre lines only, corner lines still to come) keeps them.
  at = to;
  fog.recomputeLoS();
  for (const k of both) assert.ok(store.currentlyVisibleCells.has(k), `${k} blinked dark on the step`);
  await fog.whenSightSettled();
  assert.deepEqual([...store.currentlyVisibleCells].sort(), [...engineSees(v, to)].sort(), 'and it settles on the engine\'s answer');
  assert.ok(engineSightKept().answers >= 2);
  fog.stopSync();
  assert.deepEqual(engineSightKept(), { answers: 0, cells: 0 }, 'stopSync empties the store');
});

test('a held square the engine no longer sees is dropped once asked: a far step does not hold at all', async () => {
  clearEngineSight();
  const { v } = delve({ x: 7, y: 5 });
  const hero = (x: number, y: number) => [{ id: 'hero', x, y, size: 1, radius: Infinity }];
  while (engineSightNow(v.battlefield, hero(7, 5)).pending) advanceEngineSight(Infinity);
  // A teleport across the room (more than two squares): the first shading is the centre lines alone.
  const far = engineSightNow(v.battlefield, hero(2, 9));
  const t = buildTerrain(v.battlefield);
  for (const k of far.visible) {
    const [x, y] = k.split(',').map(Number);
    assert.ok((x === 2 && y === 9) || lineClear(t, { x: 2, y: 9 }, { x, y }, 'sight', 'hero'), `${k} was carried across a teleport`);
  }
  clearEngineSight();
});

test('the kept answers are capped by the squares they hold, not by their count', async () => {
  clearEngineSight();
  // An open 70 × 52 hall: every answer is the whole floor (~3,400 squares).
  const hall = arena(70, 52);
  for (let x = 1; x < 69; x++) engineVisibleCells(hall, [{ id: 'v', x, y: 25, size: 1, radius: Infinity }]);
  const kept = engineSightKept();
  assert.ok(kept.cells <= 200_000, `${kept.cells} squares kept`);
  assert.ok(kept.answers < 68, 'the oldest answers were let go');
  clearEngineSight();
});

test('a cloud that blocks sight darkens the squares behind it as the engine does, and its maker sees through', async () => {
  const at = { x: 2, y: 6 };
  const { state } = delve(at);
  // A wall of cloud down column 4 (rows 1–10), between Ayla and the east of the room.
  const cells = Array.from({ length: 10 }, (_, i) => `4,${i + 1}`);
  const cloud = (ownerId: string, exceptOwner: boolean) => ({
    id: 'z1', label: 'Cloud of Darkness', ownerId, cells, createdRound: 1, enteredThisTurn: [],
    duration: { kind: 'untilEndOfThisTurn' as const },
    effects: { blocksSight: true, totalConcealment: true, ...(exceptOwner ? { exceptOwner: true } : {}) },
  });
  for (const [owner, exempt] of [['gob', true], ['hero', true]] as const) {
    state.zones = [cloud(owner, exempt) as never];
    const v = view(state, 'party');
    const zones = sightZonesOf(v.zones);
    assert.equal(zones.length, 1, 'the view carries the cloud\'s sight flags');
    setActivePinia(createPinia());
    const store = useMapEditorStore();
    store.gridWidth = 12; store.gridHeight = 12; store.fogMode = 'lineOfSight';
    store.tokens.push({ id: 'hero', name: 'Ayla', x: at.x, y: at.y, size: 'medium', color: 0xffffff, initials: 'A',
      statusEffects: [], isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
    const fog = useFogSync('c1', { value: false } as never, {
      suspendLoS: () => false,
      committedPositions: () => new Map([['hero', at]]),
      sightSource: () => v.battlefield,
      sightZones: () => zones,
    });
    fog.initLoS();
    fog.recomputeLoS();
    await fog.whenSightSettled();
    const t = buildTerrain(v.battlefield, state.zones);
    const engine = new Set<string>();
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      if ((x === at.x && y === at.y) || hasLineOfSight(t, at, 1, { x, y }, 1, 'hero')) engine.add(`${x},${y}`);
    }
    assert.deepEqual([...store.currentlyVisibleCells].sort(), [...engine].sort(), `owner ${owner}: the shading is the engine's sight through the cloud`);
    if (owner === 'gob') assert.equal(store.currentlyVisibleCells.has('8,6'), false, 'the goblin\'s cloud hides what lies beyond it');
    else assert.ok(store.currentlyVisibleCells.has('8,6'), 'Ayla\'s own cloud hides nothing from her');
    fog.stopSync();
  }
});
