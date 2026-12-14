/**
 * A delve reveals from the ENGINE's square, never from the dragged sprite.
 *
 * 0.8.266 (owner): dragging the hero updated the fog live with the cursor —
 * across the whole map, and out over the void beyond the dungeon floor —
 * so rooms the party had never entered lit up; and because `updateExplored`
 * merges whatever is currently visible into the PERSISTED explored set, a
 * refused drop snapped the token back and left the reveal standing. The
 * explored set rides `pushFogState` into Firestore, so the leak outlived the
 * run for every seat.
 *
 * The sprite was the vision input (`store.tokens`). The only thing holding
 * the leak back was a side-channel flag (`suspendLoS`) plus a
 * restore-the-square-before-you-clear-the-flag dance repeated in every drop
 * branch — so ANY writer of a sprite position that was not that one guarded
 * drag revealed the map. Vision now reads `committedPositions()`: the
 * engine's own square for every creature the seat's view places.
 *
 * The owner's rule, verbatim: "only update vision when the token lands and
 * settles on a valid tile." The three cases below are exactly that.
 *
 * This drives the REAL `useFogSync` over the REAL map store and the REAL
 * line-of-sight system — no copy of the rule lives here.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';

type Store = ReturnType<typeof useMapEditorStore>;
type Cell = { x: number; y: number };

const HERO = 'hero-1';

/** Two rooms separated by a solid wall, with a doorless gap nowhere: what the
 *  hero sees from the west room cannot include the east room. Cell size 64. */
function buildMap(store: Store): void {
  const cs = store.cellSize;
  store.gridWidth = 20;
  store.gridHeight = 12;
  store.fogMode = 'lineOfSight';
  // A full-height wall down x = 10 — no door, no gap.
  store.walls.push({ id: 'divider', x1: 10 * cs, y1: 0, x2: 10 * cs, y2: 12 * cs, type: 'normal' });
}

function heroToken(at: Cell, visionRange = 10): MapToken {
  return {
    id: HERO, name: 'Hero', x: at.x, y: at.y, size: 'medium', color: 0xffffff,
    initials: 'H', statusEffects: [], isPlayerControlled: true, visionRange,
  } as unknown as MapToken;
}

/** The seat's view row, as VttPage hands it to the fog: committed squares by
 *  combatant id, read out of a REF — in the page that ref is
 *  `engineClient.view`, and the watcher below depends on its reactivity to
 *  carry each step the engine reports. */
function committedHolder(at: Cell) {
  const view = ref<Cell>({ ...at });
  return {
    get pos() { return view.value; },
    move(to: Cell) { view.value = { ...to }; },
    read: () => new Map<string, Cell>([[HERO, { x: view.value.x, y: view.value.y }]]),
  };
}

/** A delve's fog: committed squares are the vision input. */
function delveFog(store: Store, committed: ReturnType<typeof committedHolder>) {
  const fog = useFogSync('c1', { value: true } as never, {
    // No drag is in flight in these tests — the point is that vision does not
    // depend on that flag any more.
    suspendLoS: () => false,
    committedPositions: () => committed.read(),
  });
  fog.initLoS();
  fog.watchTokensForLoS();
  fog.recomputeLoS();
  return fog;
}

const eastCells = (cells: Iterable<string>): string[] =>
  [...cells].filter(k => Number(k.split(',')[0]) > 10);

beforeEach(() => {
  setActivePinia(createPinia());
});

// ── Case 1 ────────────────────────────────────────────────────────────────
test('a drag changes the sprite but not the vision input', async () => {
  const store = useMapEditorStore();
  buildMap(store);
  const hero = heroToken({ x: 2, y: 6 });
  store.tokens.push(hero);
  const committed = committedHolder({ x: 2, y: 6 });
  const fog = delveFog(store, committed);

  const exploredAtRest = new Set(store.exploredCells);
  const visibleAtRest = new Set(store.currentlyVisibleCells);
  assert.ok(exploredAtRest.size > 0, 'the hero sees its own room to begin with');
  assert.equal(eastCells(exploredAtRest).length, 0, 'the far room starts unexplored');

  // The drag: the sprite follows the cursor across the wall into the room
  // nobody has entered, and then out over the void past the dungeon floor.
  for (const at of [{ x: 6, y: 6 }, { x: 11, y: 6 }, { x: 16, y: 2 }, { x: 19, y: 11 }]) {
    hero.x = at.x; hero.y = at.y;
    await nextTick();
    fog.recomputeLoS();
    assert.deepEqual(
      [...store.currentlyVisibleCells].sort(), [...visibleAtRest].sort(),
      `sight moved with the sprite at ${at.x},${at.y}`,
    );
    assert.deepEqual(
      [...store.exploredCells].sort(), [...exploredAtRest].sort(),
      `the drag stamped explored at ${at.x},${at.y}`,
    );
  }
  // Nothing of the far room leaked, at any point in the drag.
  assert.equal(eastCells(store.exploredCells).length, 0);
  assert.equal(committed.pos.x, 2, 'the engine was never told');
});

// ── Case 2 ────────────────────────────────────────────────────────────────
test('a refused drop reveals nothing — the explored set gains nothing from a drag', async () => {
  const store = useMapEditorStore();
  buildMap(store);
  const hero = heroToken({ x: 2, y: 6 });
  store.tokens.push(hero);
  const committed = committedHolder({ x: 2, y: 6 });
  const fog = delveFog(store, committed);

  const before = new Set(store.exploredCells);

  // Drag deep into the unentered room, then the engine refuses and the drop
  // snaps back. The committed square never moved.
  hero.x = 17; hero.y = 3;
  await nextTick();
  fog.recomputeLoS();
  hero.x = 2; hero.y = 6;            // snap back
  await nextTick();
  fog.recomputeLoS();

  assert.deepEqual([...store.exploredCells].sort(), [...before].sort(),
    'the reveal outlived the refused drop');
  assert.equal(eastCells(store.exploredCells).length, 0);
  assert.equal(committed.pos.x, 2);
});

// ── Case 3 ────────────────────────────────────────────────────────────────
test('an accepted move reveals from the committed position, one committed step at a time', async () => {
  const store = useMapEditorStore();
  buildMap(store);
  // A short-sighted hero, so each committed step genuinely uncovers ground.
  const hero = heroToken({ x: 1, y: 6 }, 3);
  store.tokens.push(hero);
  const committed = committedHolder({ x: 1, y: 6 });
  const fog = delveFog(store, committed);

  const start = new Set(store.exploredCells);

  // The sprite is dropped on a legal square; the engine then walks the leg
  // one square at a time and reports each committed step. Sight follows the
  // ENGINE's steps, not the drop.
  hero.x = 8; hero.y = 6;
  await nextTick();
  const afterDropBeforeEngine = new Set(store.exploredCells);
  assert.deepEqual([...afterDropBeforeEngine].sort(), [...start].sort(),
    'the drop revealed before the engine had ruled');

  // NOTE: no recomputeLoS() call below — the committed watcher is what must
  // carry each step, so the test fails if it stops firing.
  let grew = 0;
  let prev = new Set(store.exploredCells);
  for (const step of [{ x: 2, y: 6 }, { x: 3, y: 6 }, { x: 4, y: 6 }, { x: 5, y: 6 }, { x: 6, y: 6 }, { x: 7, y: 6 }, { x: 8, y: 6 }]) {
    committed.move(step);
    await nextTick();                 // the committed watcher fires
    assert.ok(store.exploredCells.size >= prev.size, 'explored never shrinks');
    if (store.exploredCells.size > prev.size) grew++;
    prev = new Set(store.exploredCells);
  }
  assert.equal(grew, 7, 'every committed step should have uncovered new ground');
  assert.ok(store.exploredCells.size > start.size, 'the accepted move revealed nothing');

  // Still only the near room: the wall stands, and the hero stopped short of it.
  assert.equal(eastCells(store.exploredCells).length, 0);

  // And the reveal is exactly what the committed square sees — recomputing
  // from a sprite parked anywhere else changes nothing.
  const settled = new Set(store.currentlyVisibleCells);
  hero.x = 19; hero.y = 11;
  await nextTick();
  fog.recomputeLoS();
  assert.deepEqual([...store.currentlyVisibleCells].sort(), [...settled].sort());
});

// ── The ordinary VTT is untouched ─────────────────────────────────────────
test('an ordinary campaign still sees from the sprite — its drop IS the commit', async () => {
  const store = useMapEditorStore();
  buildMap(store);
  const hero = heroToken({ x: 2, y: 6 });
  store.tokens.push(hero);

  const fog = useFogSync('c1', { value: true } as never, {
    suspendLoS: () => false,
    committedPositions: () => null,   // not a delve
  });
  fog.initLoS();
  fog.watchTokensForLoS();
  fog.recomputeLoS();

  const before = new Set(store.currentlyVisibleCells);
  hero.x = 15; hero.y = 6;            // a committed move on a normal map
  await nextTick();
  fog.recomputeLoS();
  assert.notDeepEqual([...store.currentlyVisibleCells].sort(), [...before].sort(),
    'a normal campaign stopped following its own tokens');
  assert.ok(eastCells(store.currentlyVisibleCells).length > 0,
    'the far room should be visible from inside it');
});
