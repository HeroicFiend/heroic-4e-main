/**
 * lane VB (cHJ1f77j), found verifying the fog brush in a browser: at a campaign table the DM hid the whole
 * map, revealed a strip with the brush, reloaded — and the table showed every square open (3 reloads of 3). The fog doc
 * was right; the map's own load (`deserializeMapState`: an empty saved fog opens every square) landed after the doc's
 * snapshot and replaced it, and only a delve re-applied the doc. The DM's next stroke then wrote the opened map back.
 * Now a table rejoining its session's map re-applies the doc (an empty revealed list kept: "hide the whole map"), and a
 * DM putting a map up writes that map's fog, so the doc never carries the last map's.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';

beforeEach(() => { setActivePinia(createPinia()); });

const all = (w: number, h: number): Set<string> => { const s = new Set<string>(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) s.add(`${x},${y}`); return s; };

test('a table rejoining its map puts the fog doc back over the map load: the brush strip, the rest hidden', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: true } as never, {});
  fog.setMapId('mapA');
  fog.applyFogDoc({ revealedCells: ['3,4', '4,4'], exploredCells: [], fogMode: 'manual', mapId: 'mapA' });
  store.fogRevealed = all(30, 20);           // the map's load, after the snapshot
  fog.reapplyFogDoc({ table: true });
  assert.deepEqual([...store.fogRevealed].sort(), ['3,4', '4,4']);
});

test('"Hide the whole map" (an empty revealed list) survives a reload at a table; a delve keeps its old reading', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: true } as never, {});
  fog.setMapId('mapA');
  fog.applyFogDoc({ revealedCells: [], exploredCells: [], fogMode: 'manual', mapId: 'mapA' });
  store.fogRevealed = all(10, 10);
  fog.reapplyFogDoc({ table: true });
  assert.equal(store.fogRevealed.size, 0, 'the table keeps everything hidden');
  store.fogRevealed = all(10, 10);
  fog.reapplyFogDoc();
  assert.equal(store.fogRevealed.size, 100, 'the delve path (no table flag) is unchanged');
});

test("the fog mode stays the map's at a table (the doc's is an echo); a delve still takes the doc's", () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: true } as never, {});
  fog.setMapId('mapA');
  fog.applyFogDoc({ revealedCells: ['1,1'], fogMode: 'manual', mapId: 'mapA' });
  store.fogMode = 'lineOfSight';             // the map, switched to line-of-sight in the Map Builder since
  fog.reapplyFogDoc({ table: true });
  assert.equal(store.fogMode, 'lineOfSight');
  fog.reapplyFogDoc();
  assert.equal(store.fogMode, 'manual');
});

// 0.8.362 (orchestrator's review): the doc names its map from this release, and only that map's doc is put back.
test("another map's fog, or a doc written before docs named their map, is never laid over the map being rejoined", () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: true } as never, {});
  fog.setMapId('mapB');
  fog.applyFogDoc({ revealedCells: [], exploredCells: ['9,9'], fogMode: 'manual', mapId: 'mapA' });
  store.fogRevealed = all(6, 6);             // map B's own load
  store.exploredCells = new Set();
  fog.reapplyFogDoc({ table: true });
  assert.equal(store.fogRevealed.size, 36, "map A's \"hide everything\" does not black out map B");
  assert.equal(store.exploredCells.size, 0, "nor does map A's explored trail reach it");
  fog.applyFogDoc({ revealedCells: [], fogMode: 'manual' });   // a doc from before 0.8.362: no mapId
  store.fogRevealed = all(6, 6);
  fog.reapplyFogDoc({ table: true });
  assert.equal(store.fogRevealed.size, 36, 'a doc that names no map is left to the listener, as before');
  const src = readFileSync('packages/client/src/composables/useFogSync.ts', 'utf8');
  assert.equal((src.match(/mapId: currentMapId[,} ]/g) ?? []).length, 3, 'both fog writes name the map (and 0.8.367: the map\'s own fog record)');
  assert.match(readFileSync('packages/client/src/pages/VttPage.vue', 'utf8'), /deserializeMapState\(store, data\);[\s\S]{0,260}fogSync\?\.setMapId\(mapId\);/, 'the table says which map it loaded');
});

test('no doc yet: the map load stands', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: true } as never, {});
  store.fogRevealed = all(4, 4);
  fog.reapplyFogDoc({ table: true });
  assert.equal(store.fogRevealed.size, 16);
});

test('page wiring: a resumed session re-applies the doc; a DM putting a map up writes its fog', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  // 0.8.366 (lane M): every table load puts the doc back when it names this map (a player following a switch too).
  assert.ok(src.includes('else fogSync.reapplyFogDoc({ table: true });'));
  assert.ok(src.includes('if (!isProving.value) void fogSync?.pushFogState();'));
});
