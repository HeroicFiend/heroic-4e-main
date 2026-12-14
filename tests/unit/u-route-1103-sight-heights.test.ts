/**
 * 0.8.349 (U-ROUTE; D-SIGHT item 5's client half): the delve's map shading with heights.
 *
 * The engine judges sight to a SQUARE by `sightToSquare` (the viewer's column, the square's ground level) and sight to a
 * CREATURE by `combatantsSee` (both columns) — a fog bank that reaches only so high (`Zone.band`) hides by the levels its
 * centre lines pass through. The map shaded flat (`SightViewer` carried no altitude), so a flyer above a low fog bank
 * had the ground beyond it drawn dark although the engine let it target there, and a flyer seen over the fog stood in
 * an unseen square (the fog hides tokens there). These compare every square with the engine's own primitives — no copy
 * of the rule lives here — and drive the real `useFogSync` once with the view's heights.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import { clearEngineSight, engineVisibleCells, sightTargetsOf, sightZonesOf, type SightTarget } from '../../packages/client/src/engine/fog/engineSight.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';
import { buildTerrain, combatantsSee, heightOf, sightToSquare, type TerrainZone } from '../../packages/shared/src/combat/geometry.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import type { Combatant } from '../../packages/shared/src/combat/types.ts';
import { arena, encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';

beforeEach(() => { setActivePinia(createPinia()); clearEngineSight(); });

const W = 16, H = 10;
/** A fog bank two squares deep down columns 6–7 (rows 1–8) that reaches levels 0–1 — a flyer at 2 or more is above it. */
const FOG_CELLS = [6, 7].flatMap(x => Array.from({ length: H - 2 }, (_, i) => `${x},${i + 1}`));
const fog = (band: { low: number; high: number } | null): TerrainZone => ({
  cells: FOG_CELLS, ownerId: 'nobody', ...(band ? { band } : {}), effects: { blocksSight: true },
});

function viewerAt(x: number, y: number, altitude: number): Pick<Combatant, 'id' | 'pos' | 'sizeCells' | 'altitude'> {
  return { id: 'v', pos: { x, y, elev: 0 }, sizeCells: 1, altitude };
}

for (const altitude of [0, 1, 2, 4]) {
  test(`every square is shaded as sightToSquare judges it — viewer at 2,5 flying at ${altitude}`, () => {
    const bf = arena(W, H);
    const zones = [fog({ low: 0, high: 1 })];
    const t = buildTerrain(bf, zones);
    const drawn = engineVisibleCells(bf, [{ id: 'v', x: 2, y: 5, size: 1, radius: Infinity, altitude }], zones);
    const misses: string[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const engine = (x === 2 && y === 5) || sightToSquare(t, viewerAt(2, 5, altitude), { x, y }, 0);
      if (engine !== drawn.has(`${x},${y}`)) misses.push(`${x},${y}: engine ${engine ? 'sees' : 'does not'}, map ${drawn.has(`${x},${y}`) ? 'drawn' : 'dark'}`);
    }
    assert.deepEqual(misses, []);
    // The point of the change: on the ground the fog hides the far side; high enough, it does not.
    if (altitude === 0) assert.equal(drawn.has('12,5'), false, 'a ground viewer does not see past the fog bank');
    if (altitude === 4) assert.ok(drawn.has('12,5'), 'a flyer at 4 sees the ground beyond a fog bank that reaches 1');
  });
}

test('a fog bank with no band hides at every height — a flyer gains nothing (unchanged from before)', () => {
  const bf = arena(W, H);
  const zones = [fog(null)];
  const t = buildTerrain(bf, zones);
  const drawn = engineVisibleCells(bf, [{ id: 'v', x: 2, y: 5, size: 1, radius: Infinity, altitude: 4 }], zones);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const engine = (x === 2 && y === 5) || sightToSquare(t, viewerAt(2, 5, 4), { x, y }, 0);
    assert.equal(drawn.has(`${x},${y}`), engine, `${x},${y}`);
  }
  assert.equal(drawn.has('12,5'), false);
});

test('a creature seen over the fog (combatantsSee, both columns) has its square lit; one the engine does not see stays dark', () => {
  const bf = arena(W, H);
  const zones = [fog({ low: 0, high: 1 })];
  const t = buildTerrain(bf, zones);
  const hero = pc('hero', { pos: { x: 2, y: 5, elev: 0 }, sizeCells: 1 });
  // Just beyond the fog: one flying at 3, one on the ground, one far beyond flying at 2.
  const flyer = monster('flyer', { pos: { x: 8, y: 5, elev: 0 }, altitude: 3, sizeCells: 1 } as Partial<Combatant>);
  const walker = monster('walker', { pos: { x: 8, y: 3, elev: 0 }, sizeCells: 1 });
  const low = monster('low', { pos: { x: 13, y: 7, elev: 0 }, altitude: 2, sizeCells: 1 } as Partial<Combatant>);
  const targets: SightTarget[] = sightTargetsOf([flyer, walker, low]);
  const drawn = engineVisibleCells(bf, [{ id: 'hero', x: 2, y: 5, size: 1, radius: Infinity, altitude: heightOf(hero) }], zones, targets);
  for (const m of [flyer, walker, low]) {
    const engine = combatantsSee(t, hero, m) || sightToSquare(t, hero, m.pos, 0);
    assert.equal(drawn.has(`${m.pos.x},${m.pos.y}`), engine, `${m.id}: the map ${drawn.has(`${m.pos.x},${m.pos.y}`) ? 'lights' : 'darkens'} its square, the engine ${engine ? 'sees' : 'does not see'} it`);
  }
  assert.ok(combatantsSee(t, hero, flyer) && !sightToSquare(t, hero, flyer.pos, 0), 'the fixture has a flyer seen only at its height');
  assert.ok(drawn.has('8,5'), 'so its square is lit');
  assert.equal(drawn.has('8,3'), false, 'the walker behind the fog stays in the dark');
  // The ground around the flyer is not lit by it.
  assert.equal(drawn.has('9,5'), false);
});

test('useFogSync passes the view\'s heights through: a hero flying over the fog sees beyond it on the map', async () => {
  const state = encounter({ battlefield: arena(W, H), combatants: [
    pc('hero', { name: 'Ayla', pos: { x: 2, y: 5, elev: 0 }, sizeCells: 1 }),
    monster('gob', { name: 'Goblin', pos: { x: 13, y: 2, elev: 0 }, sizeCells: 1 }),
  ] });
  state.combatants.hero.altitude = 4; // flying
  state.zones = [{ id: 'z1', label: 'Fog Bank', ownerId: 'gob', cells: FOG_CELLS, createdRound: 1, enteredThisTurn: [],
    duration: { kind: 'untilEndOfThisTurn' as const }, band: { low: 0, high: 1 }, effects: { blocksSight: true } } as never];
  const v = view(state, 'party');
  assert.equal(v.combatants.find(c => c.id === 'hero')?.altitude, 4, 'the view carries the hero height');
  const zones = sightZonesOf(v.zones);
  assert.equal(zones[0]?.band?.high, 1, 'the view carries the band');
  const store = useMapEditorStore();
  store.gridWidth = W; store.gridHeight = H; store.fogMode = 'lineOfSight';
  store.tokens.push({ id: 'hero', name: 'Ayla', x: 2, y: 5, size: 'medium', color: 0xffffff, initials: 'A',
    statusEffects: [], isPlayerControlled: true, visionRange: 10 } as unknown as MapToken);
  const run = async (withHeights: boolean): Promise<Set<string>> => {
    clearEngineSight();
    const fogSync = useFogSync('c1', { value: false } as never, {
      suspendLoS: () => false,
      committedPositions: () => new Map(v.combatants.map(c => [c.id, { x: c.pos.x, y: c.pos.y, ...(withHeights ? { altitude: heightOf(c) } : {}) }])),
      sightSource: () => v.battlefield,
      sightZones: () => zones,
      sightTargets: () => sightTargetsOf(v.combatants),
    });
    fogSync.initLoS();
    fogSync.recomputeLoS();
    await fogSync.whenSightSettled();
    const out = new Set(store.currentlyVisibleCells);
    fogSync.stopSync();
    return out;
  };
  assert.equal((await run(false)).has('12,5'), false, 'flat (no heights), the far side is dark');
  assert.ok((await run(true)).has('12,5'), 'with the view\'s heights, the flyer sees past the fog bank');
});
