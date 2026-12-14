/**
 * A seat's battlefield starts from THIS campaign, never from the store a
 * previous page left behind.
 *
 * Fez7YzqA5g9lKr8P6zWr: the second player in a two-account delve
 * saw the end state of every previous run — inert figures, no scripting —
 * and only ever the joining account, never the host. Every run is a new
 * campaign with its own token docs, so the figures could not be Firestore's.
 * They were the map store's: one Pinia singleton across routes, still holding
 * the last delve's tokens when the next VTT page mounted. The host mounts
 * before the session has a map and takes the replace path (the map's baked
 * tokens win); a seat mounts after and takes the rejoin path, which keeps
 * `store.tokens` as the live battlefield — the previous run's, in this case.
 *
 * The mount now resets the store before anything else reads it. This test
 * pins the order in the real component and the reset's reach in the real store.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';
import type { MapToken } from '../../packages/client/src/engine/types.ts';

const source = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
const script = source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

test('VttPage mount resets the shared store before token sync starts and before the map loads', () => {
  const mount = script.indexOf('onMounted(async () => {');
  assert.ok(mount > 0, 'the mount hook');
  const reset = script.indexOf('store.resetMap();', mount);
  const startSync = script.indexOf('tokenSync.startSync();', mount);
  const load = script.indexOf('await loadMap(mapIdToLoad', mount);
  assert.ok(reset > mount, 'the mount resets the store');
  assert.ok(startSync > reset, 'token sync starts after the reset (the initial snapshot must land on an empty store)');
  assert.ok(load > reset, 'the map loads after the reset (the rejoin path keeps store.tokens as the battlefield)');
});

test('resetMap drops a previous run\'s tokens and explored fog', () => {
  setActivePinia(createPinia());
  const store = useMapEditorStore();
  const stale: MapToken = {
    id: 'ogre-from-last-run', name: 'Ogre Steading Warrior', x: 5, y: 20, size: 'large', color: 0xcc4444,
    initials: 'O', statusEffects: [], elevation: 0, hidden: false, ownerId: '', visionRange: 0,
    isPlayerControlled: false, currentHp: 0, maxHp: 90,
  };
  store.tokens.push(stale);
  store.exploredCells.add('5,20');
  store.lastDrivenBy = 'vtt';
  store.resetMap();
  assert.equal(store.tokens.length, 0);
  assert.equal(store.exploredCells.size, 0);
  assert.equal(store.lastDrivenBy, 'vtt', 'the ownership marker the editor reads survives');
});
