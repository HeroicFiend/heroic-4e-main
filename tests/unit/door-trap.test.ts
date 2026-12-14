import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { useMapEditorStore } from '../../packages/client/src/stores/mapEditor.ts';

beforeEach(() => {
  setActivePinia(createPinia());
});

function setupTrappedDoor(store: ReturnType<typeof useMapEditorStore>) {
  const cs = store.cellSize; // 64
  store.walls.push({ id: 'w1', x1: 4 * cs, y1: 6 * cs, x2: 10 * cs, y2: 6 * cs, type: 'normal' });
  store.doors.push({
    id: 'd1', wallId: 'w1', position: 0.5, type: 'regular', state: 'closed',
    isTrapped: true, trapName: 'Scything Blade', trapNote: 'A blade sweeps the corridor!',
  });
}

test('springDoorTrap fires once, drops a 3x3 hazard zone at the door, returns info', () => {
  const store = useMapEditorStore();
  setupTrappedDoor(store);

  const info = store.springDoorTrap('d1');
  assert.deepEqual(info, { name: 'Scything Blade', note: 'A blade sweeps the corridor!' });
  assert.equal(store.doors[0].trapSprung, true);
  assert.equal(store.effects.length, 1);
  const zone = store.effects[0];
  assert.equal(zone.label, 'Scything Blade');
  assert.equal(zone.cells.length, 9);
  // Door midpoint is (7*64, 6*64) → cell (7, 6); the 3x3 surrounds it
  assert.ok(zone.cells.includes('7,6'));
  assert.ok(zone.cells.includes('6,5'));
  assert.ok(zone.cells.includes('8,7'));

  // Second open: already sprung → no double fire
  assert.equal(store.springDoorTrap('d1'), null);
  assert.equal(store.effects.length, 1);
});

test('springDoorTrap ignores untrapped and unknown doors', () => {
  const store = useMapEditorStore();
  const cs = store.cellSize;
  store.walls.push({ id: 'w1', x1: 0, y1: 0, x2: 4 * cs, y2: 0, type: 'normal' });
  store.doors.push({ id: 'plain', wallId: 'w1', position: 0.5, type: 'regular', state: 'closed' });
  assert.equal(store.springDoorTrap('plain'), null);
  assert.equal(store.springDoorTrap('nope'), null);
  assert.equal(store.effects.length, 0);
});

test('trap fields survive the save codec round-trip', async () => {
  const store = useMapEditorStore();
  setupTrappedDoor(store);
  const { serializeMapState, deserializeMapState } = await import(
    '../../packages/client/src/api/editorMaps.ts'
  );
  const wire = JSON.parse(JSON.stringify(serializeMapState(store as never)));
  store.doors.splice(0);
  deserializeMapState(store as never, wire);
  const door = store.doors[0];
  assert.equal(door.isTrapped, true);
  assert.equal(door.trapName, 'Scything Blade');
  assert.equal(door.trapSprung, undefined);
});
