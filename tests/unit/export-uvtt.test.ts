import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUvtt } from '../../packages/client/src/export/exportUvtt.ts';
import type { WallSegment, DoorSegment, LightSource } from '../../packages/client/src/engine/types.ts';

const cs = 64;
const walls: WallSegment[] = [
  { id: 'w1', x1: 2 * cs, y1: 3 * cs, x2: 8 * cs, y2: 3 * cs, type: 'normal' },
  { id: 'w2', x1: 8 * cs, y1: 3 * cs, x2: 8 * cs, y2: 7 * cs, type: 'invisible' },
  { id: 'w3', x1: 2 * cs, y1: 7 * cs, x2: 8 * cs, y2: 7 * cs, type: 'ethereal' },
  { id: 'w4', x1: 2 * cs, y1: 3 * cs, x2: 2 * cs, y2: 7 * cs, type: 'terrain' },
];
const doors: DoorSegment[] = [
  { id: 'd1', wallId: 'w1', position: 0.5, type: 'regular', state: 'closed' },
  { id: 'd2', wallId: 'w2', position: 0.25, type: 'regular', state: 'open' },
  { id: 'd3', wallId: 'missing', position: 0.5, type: 'regular', state: 'closed' },
];
const lights: LightSource[] = [
  { id: 'l1', x: 5 * cs, y: 5 * cs, radius: 4, color: 0xffb066, intensity: 0.85, animation: 'flicker' },
];

const doc = buildUvtt({
  gridWidth: 30, gridHeight: 20, cellSize: cs,
  walls, doors, lights, imageBase64: 'AAAA',
});

test('uvtt resolution and image are set', () => {
  assert.equal(doc.format, 0.3);
  assert.deepEqual(doc.resolution.map_size, { x: 30, y: 20 });
  assert.equal(doc.resolution.pixels_per_grid, 64);
  assert.equal(doc.image, 'AAAA');
});

test('only sight-blocking walls export to line_of_sight, in grid units', () => {
  assert.equal(doc.line_of_sight.length, 2); // normal + invisible only
  assert.deepEqual(doc.line_of_sight[0], [{ x: 2, y: 3 }, { x: 8, y: 3 }]);
});

test('doors become portals with correct position, state, and orphan safety', () => {
  assert.equal(doc.portals.length, 2); // d3's wall is missing → skipped
  const closed = doc.portals[0];
  assert.deepEqual(closed.position, { x: 5, y: 3 }); // midpoint of w1
  assert.equal(closed.closed, true);
  // gap bounds are ±0.4 cells along the wall direction
  assert.deepEqual(closed.bounds, [{ x: 4.6, y: 3 }, { x: 5.4, y: 3 }]);
  const open = doc.portals[1];
  assert.equal(open.closed, false);
  assert.deepEqual(open.position, { x: 8, y: 4 }); // t=0.25 along vertical w2
});

test('lights export in grid units with hex color and shadows', () => {
  assert.equal(doc.lights.length, 1);
  assert.deepEqual(doc.lights[0].position, { x: 5, y: 5 });
  assert.equal(doc.lights[0].range, 4);
  assert.equal(doc.lights[0].color, 'ffffb066');
  assert.equal(doc.lights[0].shadows, true);
});
