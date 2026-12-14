/**
 * Universal VTT importer — the interchange format from Dungeondraft /
 * DungeonFog / Arkenforge (.uvtt/.dd2vtt/.df2vtt). Fixture mirrors the
 * documented shape: grid-unit coordinates, wall polylines, portals with
 * bounds, lights with range/intensity/color, base64 image.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUvtt, isUvttPayload, UVTT_EXTENSIONS } from '../../packages/client/src/engine/importers/UvttImporter.ts';

const CELL = 64;

const FIXTURE = {
  format: 0.3,
  resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 12, y: 9 }, pixels_per_grid: 128 },
  line_of_sight: [
    [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 4 }],   // polyline → 2 segments
  ],
  objects_line_of_sight: [
    [{ x: 7, y: 2 }, { x: 8, y: 2 }],                    // pillar → 1 segment
  ],
  portals: [
    { position: { x: 3, y: 4 }, bounds: [{ x: 2.5, y: 4 }, { x: 3.5, y: 4 }], rotation: 0, closed: true, freestanding: false },
    { position: { x: 6, y: 1 }, bounds: [{ x: 6, y: 0.5 }, { x: 6, y: 1.5 }], rotation: 0, closed: false, freestanding: false },
  ],
  environment: { baked_lighting: true, ambient_light: 'ffffffff' },
  lights: [
    { position: { x: 4, y: 2 }, range: 3.5, intensity: 1.96, color: 'ff9955ff', shadows: true },
  ],
  image: 'aGVsbG8=',
};

test('sniffs UVTT payloads and extensions', () => {
  assert.equal(isUvttPayload(FIXTURE), true);
  assert.equal(isUvttPayload({ foo: 1 }), false);
  assert.equal(isUvttPayload({ resolution: {} }), false);
  assert.ok(UVTT_EXTENSIONS.test('cave.dd2vtt'));
  assert.ok(UVTT_EXTENSIONS.test('keep.UVTT'));
  assert.ok(UVTT_EXTENSIONS.test('fort.df2vtt'));
  assert.ok(!UVTT_EXTENSIONS.test('map.jpg'));
});

test('grid, walls, portals→doors, lights, and image all convert', () => {
  const r = parseUvtt(FIXTURE, CELL);
  assert.equal(r.gridWidth, 12);
  assert.equal(r.gridHeight, 9);

  // 2 (polyline) + 1 (object) + 2 (portal walls) = 5 wall segments
  assert.equal(r.walls.length, 5);
  const first = r.walls[0];
  assert.deepEqual([first.x1, first.y1, first.x2, first.y2], [64, 64, 320, 64]); // grid → px

  // Doors ride the portal walls; closed flag maps to state
  assert.equal(r.doors.length, 2);
  assert.equal(r.doors[0].state, 'closed');
  assert.equal(r.doors[1].state, 'open');
  const doorWallIds = new Set(r.walls.map(w => w.id));
  for (const d of r.doors) assert.ok(doorWallIds.has(d.wallId));

  // Light: range in cells, intensity clamped to 1, color hex parsed
  assert.equal(r.lights.length, 1);
  assert.equal(r.lights[0].radius, 3.5);
  assert.equal(r.lights[0].intensity, 1);
  // 8-char UVTT hex is AARRGGBB ('ff9955ff' = alpha ff, rgb 0x9955ff) —
  // the old reader sliced the first six and shifted every color; this
  // assertion used to enshrine that bug (import audit gap #2).
  assert.equal(r.lights[0].color, 0x9955ff);
  assert.deepEqual([r.lights[0].x, r.lights[0].y], [256, 128]);

  assert.equal(r.backgroundDataUrl, 'data:image/png;base64,aGVsbG8=');
  // baked_lighting:true + kept lights → one advisory warning, ambient 1.
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /baked-in lighting/);
  assert.equal(r.ambient, 1);
});

test('ambient_light hex → luminance when lighting is not baked', () => {
  const lit = { ...FIXTURE, environment: { baked_lighting: false, ambient_light: 'ff808080' } };
  const r = parseUvtt(lit, CELL);
  // 0x808080 → ~0.5 luminance
  assert.ok(r.ambient !== null && Math.abs(r.ambient - 0.5) < 0.02, `ambient=${r.ambient}`);
});

test('zero-range/intensity lights are OFF in the source — skipped, not coerced on', () => {
  const off = {
    ...FIXTURE,
    environment: {},
    lights: [
      { position: { x: 1, y: 1 }, range: 0, intensity: 1, color: 'ffffff' },
      { position: { x: 2, y: 1 }, range: 4, intensity: 0, color: 'ffffff' },
      { position: { x: 3, y: 1 }, range: 4, intensity: 0.5, color: 'ffffff' },
    ],
  };
  const r = parseUvtt(off, CELL);
  assert.equal(r.lights.length, 1);
  assert.ok(r.warnings.some(w => /2 light/.test(w)));
});

test('geometry beyond the clamped grid is dropped with a warning', () => {
  const big = {
    ...FIXTURE,
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 80, y: 55 }, pixels_per_grid: 64 },
    line_of_sight: [
      [{ x: 1, y: 1 }, { x: 2, y: 1 }],     // in bounds
      [{ x: 70, y: 50 }, { x: 71, y: 50 }], // beyond the 60×40 clamp
    ],
    objects_line_of_sight: [], portals: [],
    lights: [{ position: { x: 75, y: 50 }, range: 4, intensity: 1, color: 'ffffff' }],
    environment: {},
  };
  const r = parseUvtt(big, CELL);
  assert.equal(r.walls.length, 1);
  assert.equal(r.lights.length, 0);
  assert.ok(r.warnings.some(w => /beyond the .* grid were dropped/.test(w)));
});

test('embedded JPEG/WebP images get their real mime type', () => {
  const jpeg = { ...FIXTURE, environment: {}, image: '/9j/4AAQSkZJRg==' };
  assert.match(parseUvtt(jpeg, CELL).backgroundDataUrl!, /^data:image\/jpeg;base64,/);
  const webp = { ...FIXTURE, environment: {}, image: 'UklGRhoAAABXRUJQ' };
  assert.match(parseUvtt(webp, CELL).backgroundDataUrl!, /^data:image\/webp;base64,/);
});

test('oversize maps clamp to the editor grid with a warning; origin offsets apply', () => {
  const big = {
    ...FIXTURE,
    resolution: { map_origin: { x: 2, y: 2 }, map_size: { x: 80, y: 55 }, pixels_per_grid: 128 },
    line_of_sight: [[{ x: 2, y: 2 }, { x: 3, y: 2 }]],
    portals: [], lights: [], objects_line_of_sight: [],
  };
  const r = parseUvtt(big, CELL);
  assert.equal(r.gridWidth, 60);
  assert.equal(r.gridHeight, 40);
  assert.ok(r.warnings.some(w => /caps at 60×40/.test(w)));
  // origin (2,2) subtracts: wall starts at world 0,0
  assert.deepEqual([r.walls[0].x1, r.walls[0].y1], [0, 0]);
});

test('image-less files import geometry with a warning', () => {
  const noImg = { ...FIXTURE, image: undefined };
  const r = parseUvtt(noImg, CELL);
  assert.equal(r.backgroundDataUrl, null);
  assert.ok(r.warnings.some(w => /no embedded image/.test(w)));
  assert.equal(r.walls.length, 5);
});
