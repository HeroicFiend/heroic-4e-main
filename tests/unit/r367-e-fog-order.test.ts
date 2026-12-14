/**
 * 0.8.367 lane E fix round (ohCi0atm): the verifier's slow-device run. The DM painted fog on a map set up
 * ahead and moved the table there; the player's listener never brought the session's fog doc, and the player's map kept
 * its own load (every square open) until a reload. Fog for map M is now laid only when M is the loaded map, whichever of
 * "map loaded" / "fog doc arrived" comes second lays it, and a player's map is covered while its fog is not known.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import { useFogSync } from '../../packages/client/src/composables/useFogSync.ts';

beforeEach(() => { setActivePinia(createPinia()); });

const all = (w: number, h: number): Set<string> => { const s = new Set<string>(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) s.add(`${x},${y}`); return s; };
const nine = ['1,1', '1,2', '1,3', '2,1', '2,2', '2,3', '3,1', '3,2', '3,3'];

test('doc first, then the map: the map load lays the doc (it is this map\'s)', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: false } as never, {});
  fog.setMapId('brindol');
  fog.fogDocAnswer({ revealedCells: nine, fogMode: 'manual', mapId: 'crypt' }, false);
  store.fogRevealed = all(14, 10);            // the Crypt's own load
  fog.setMapId('crypt');
  fog.placeTableFog();
  assert.equal(store.fogRevealed.size, 9);
  assert.equal(fog.waitingForFog(), null);
  fog.stopSync();
});

test('the map first, then the doc: the player is covered until the doc arrives, then it is laid', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: false } as never, {});
  fog.setMapId('brindol');
  fog.fogDocAnswer(null, false);              // a fresh campaign: no fog doc yet
  store.fogRevealed = all(14, 10);
  fog.setMapId('crypt');                      // the table moved
  fog.placeTableFog();
  assert.equal(store.fogRevealed.size, 0, 'covered, not revealed, while the fog is not known');
  assert.equal(fog.waitingForFog(), 'crypt');
  fog.fogDocAnswer(null, false);              // "no doc" right after a move is only "not yet"
  assert.equal(store.fogRevealed.size, 0);
  fog.fogDocAnswer({ revealedCells: nine, fogMode: 'manual', mapId: 'brindol' }, false); // the old map's: not laid
  assert.equal(store.fogRevealed.size, 0);
  fog.fogDocAnswer({ revealedCells: nine, fogMode: 'manual', mapId: 'crypt' }, false);
  assert.equal(store.fogRevealed.size, 9);
  assert.equal(fog.waitingForFog(), null);
  fog.stopSync();
});

test('the doc of a map the player has left never lands on the next one (moving back)', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: false } as never, {});
  fog.setMapId('crypt');
  fog.fogDocAnswer({ revealedCells: nine, fogMode: 'manual', mapId: 'crypt' }, false);
  store.fogRevealed = all(14, 10);
  fog.setMapId('brindol');                    // the DM moves the table back
  fog.placeTableFog();
  assert.equal(store.fogRevealed.size, 0, 'covered: the Crypt\'s doc is not Brindol\'s fog');
  fog.fogDocAnswer({ revealedCells: ['5,5'], fogMode: 'manual', mapId: 'brindol' }, false);
  assert.deepEqual([...store.fogRevealed], ['5,5']);
  fog.stopSync();
});

test('a player opening a table that never had a fog doc sees the map\'s own fog; an old unnamed doc is laid as before', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: false } as never, {});
  fog.fogDocAnswer(null, false);
  store.fogRevealed = all(14, 10);
  fog.setMapId('brindol');
  fog.placeTableFog();
  assert.equal(store.fogRevealed.size, 140);
  assert.equal(fog.waitingForFog(), null);
  fog.stopSync();
  setActivePinia(createPinia());
  const store2 = useMapEditorStore();
  const fog2 = useFogSync('c1', { value: false } as never, {});
  fog2.fogDocAnswer({ revealedCells: ['0,0'], fogMode: 'manual' }, false);
  store2.fogRevealed = all(14, 10);
  fog2.setMapId('brindol');
  fog2.placeTableFog();
  assert.equal(store2.fogRevealed.size, 140, 'a doc from before docs named their map is left to the listener, as before');
  fog2.stopSync();
});

test('a player opening mid-move (session on the new map, the doc still the old map\'s) is covered until it turns', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: false } as never, {});
  fog.fogDocAnswer({ revealedCells: ['0,0'], fogMode: 'manual', mapId: 'brindol' }, false);
  store.fogRevealed = all(14, 10);
  fog.setMapId('crypt');
  fog.placeTableFog();
  assert.equal(store.fogRevealed.size, 0);
  fog.fogDocAnswer({ revealedCells: nine, fogMode: 'manual', mapId: 'crypt' }, false);
  assert.equal(store.fogRevealed.size, 9);
  fog.stopSync();
});

test('the DM\'s screen is unchanged: never covered while a map loads', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: true } as never, {});
  fog.setMapId('brindol');
  fog.fogDocAnswer({ revealedCells: ['0,0'], fogMode: 'manual', mapId: 'brindol' }, false);
  store.fogRevealed = all(14, 10);
  fog.setMapId('crypt');
  fog.placeTableFog();
  assert.equal(store.fogRevealed.size, 140);
  assert.equal(fog.waitingForFog(), null);
  fog.stopSync();
});

test('a cached "no doc" is not taken as the server\'s word; leaving the table stops the wait', () => {
  const store = useMapEditorStore();
  const fog = useFogSync('c1', { value: false } as never, {});
  fog.setMapId('brindol');
  fog.fogDocAnswer({ revealedCells: ['0,0'], fogMode: 'manual', mapId: 'brindol' }, false);
  store.fogRevealed = all(14, 10);
  fog.setMapId('crypt');
  fog.placeTableFog();
  fog.fogDocAnswer(null, true);
  assert.equal(store.fogRevealed.size, 0);
  fog.stopSync();
  assert.equal(fog.waitingForFog(), null);
});

test('VttPage lays a table\'s fog right after the map becomes the loaded map, before anything is drawn', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  const set = src.indexOf('fogSync?.setMapId(mapId);');
  const place = src.indexOf('fogSync?.placeTableFog();', set);
  const preload = src.indexOf('await eng.preloadTerrainTextures(store.tiles);', set);
  assert.ok(set > 0 && place > set && place < preload, 'placeTableFog follows setMapId, before the map is drawn');
});
