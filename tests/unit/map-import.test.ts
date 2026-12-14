/**
 * VTT direct map import — the pure half (utils/mapImport.ts).
 *
 * The import dialog and Firestore flow are page-layer; everything the
 * flow DECIDES with (file classification, name cleanup, grid suggestion,
 * store-literal construction) is pinned here so a refactor can't quietly
 * misroute a format or ship a fully-fogged import.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  classifyMapJson, isNativeMapPayload, isMapJsonFileName,
  mapNameFromFileName, suggestGridFromImage, buildImportedMapStore,
  GRID_MAX_W, GRID_MAX_H,
} from '../../packages/client/src/utils/mapImport.js';

test('classification: native export vs UVTT vs junk', () => {
  const native = { version: 2, meta: { name: 'X' }, grid: { width: 10 }, tiles: {} };
  const uvtt = { resolution: { map_size: { x: 20, y: 15 } }, line_of_sight: [] };
  assert.equal(classifyMapJson(native), 'native');
  assert.equal(classifyMapJson(uvtt), 'uvtt');
  assert.equal(classifyMapJson({ foo: 1 }), 'unknown');
  assert.equal(classifyMapJson(null), 'unknown');
  // A UVTT payload must not sniff as native and vice versa.
  assert.ok(!isNativeMapPayload(uvtt));
});

test('file-name routing: JSON family vs images', () => {
  for (const f of ['dungeon.uvtt', 'Keep.DD2VTT', 'cave.df2vtt', 'export.json']) {
    assert.ok(isMapJsonFileName(f), `${f} routes to the JSON parser`);
  }
  for (const f of ['map.png', 'map.jpg', 'map.webp', 'mapjson.png']) {
    assert.ok(!isMapJsonFileName(f), `${f} routes to the image path`);
  }
});

test('map names from file names: separators, casing, extension, length', () => {
  assert.equal(mapNameFromFileName('goblin_warrens-final.jpg'), 'Goblin Warrens Final');
  assert.equal(mapNameFromFileName('Keep of the Shadowfell.uvtt'), 'Keep of the Shadowfell');
  assert.equal(mapNameFromFileName('.json'), 'Imported Map');
  assert.ok(mapNameFromFileName(`${'x'.repeat(90)}.png`).length <= 60, 'capped at 60 chars');
});

test('grid suggestion: 70px squares, HD halving, clamps, degenerate input', () => {
  // A 2100×1400 map at the standard 70px/square = 30×20.
  assert.deepEqual(suggestGridFromImage(2100, 1400), { width: 30, height: 20 });
  // An "HD" export at 140px/square that would burst the grid bounds
  // halves back into range (5600×4200 = 80×60 naive → 40×30).
  assert.deepEqual(suggestGridFromImage(5600, 4200), { width: 40, height: 30 });
  // Absurd sizes clamp into the editor's grid bounds.
  const huge = suggestGridFromImage(50_000, 50_000);
  assert.ok(huge.width <= GRID_MAX_W && huge.height <= GRID_MAX_H);
  const tiny = suggestGridFromImage(40, 40);
  assert.ok(tiny.width >= 4 && tiny.height >= 4);
  // No dimensions (decode failed upstream) → sane default, no NaN.
  assert.deepEqual(suggestGridFromImage(0, 0), { width: 30, height: 20 });
});

test('imported-map store literal: fog fully revealed, defaults, content carried', () => {
  const store = buildImportedMapStore({
    name: 'Test Map',
    createdBy: 'uid-1',
    gridWidth: 10,
    gridHeight: 8,
    backgroundImageUrl: 'data:image/jpeg;base64,xxx',
    walls: [{ id: 'w1' } as never],
    lights: [{ id: 'l1' } as never],
  });
  // Fog: an empty revealed set means a BLANKET of fog in the VTT — a fresh
  // import must arrive fully revealed, exactly like a fresh editor map.
  assert.equal(store.fogRevealed.size, 10 * 8, 'every cell starts revealed');
  assert.equal(store.cellSize, 64);
  assert.equal(store.feetPerSquare, 5);
  assert.equal(store.walls.length, 1);
  assert.equal(store.lights.length, 1);
  assert.equal(store.doors.length, 0, 'unset content defaults to empty');
  assert.ok(store.layers.some(l => l.id === 'tokens'), 'default layer stack present');
  assert.equal(store.backgroundImageUrl, 'data:image/jpeg;base64,xxx');
  // Lighting: lights present → dim ambient so they matter; no lights →
  // full daylight (the "imported map is dark with no explanation" fix).
  assert.equal(store.ambientIntensity, 0.15, 'with lights: dim ambient');
  const noLights = buildImportedMapStore({
    name: 'Bright', createdBy: 'u', gridWidth: 10, gridHeight: 8, backgroundImageUrl: null,
  });
  assert.equal(noLights.ambientIntensity, 1, 'no lights: daylight');
  // Out-of-range dims clamp instead of building a broken map.
  const clamped = buildImportedMapStore({
    name: 'Big', createdBy: 'u', gridWidth: 500, gridHeight: 0, backgroundImageUrl: null,
  });
  assert.equal(clamped.gridWidth, GRID_MAX_W);
  assert.ok(clamped.gridHeight >= 4);
});
