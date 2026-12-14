/**
 * lane V (Discord): line an imported map picture up by marking ONE of its squares. Its size gives the
 * scale and its corner gives where the picture's grid lines fall; the picture is placed at a fraction of a square so
 * those lines sit on the map's, even when they do not start at the picture's corner or it is 15.8 squares across.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { squareFromCorners, placeImageGrid, lineOffset, gridFromCounts } from '../../packages/client/src/utils/gridAlign.ts';
import { buildImportedMapStore } from '../../packages/client/src/utils/mapImport.ts';

const MAX = { w: 60, h: 40 };

test('a square marked corner to corner, either direction, a slightly uneven drag averaged', () => {
  assert.deepEqual(squareFromCorners({ x: 77, y: 83 }, { x: 137, y: 143 }), { size: 60, offX: 77, offY: 83 });
  assert.deepEqual(squareFromCorners({ x: 137, y: 143 }, { x: 77, y: 83 }), { size: 60, offX: 77, offY: 83 });
  assert.equal(squareFromCorners({ x: 0, y: 0 }, { x: 61, y: 59 })!.size, 60);
  assert.equal(squareFromCorners({ x: 5, y: 5 }, { x: 6, y: 7 }), null, 'a click is not a square');
});

test('a picture whose grid starts 17 px in: the partial strip gets a square, the lines land on whole squares', () => {
  // 1800 × 1200 px, 60 px squares, first vertical line at x = 17, first horizontal at y = 23 (the probe's picture).
  const g = squareFromCorners({ x: 77, y: 83 }, { x: 137, y: 143 })!;
  const p = placeImageGrid(1800, 1200, g, MAX);
  assert.equal(lineOffset(g.offX, g.size), 17);
  // Picture pixel 17 must map to a whole square: x + 17/60 = 1.
  assert.ok(Math.abs(p.transform.x + 17 / 60 - 1) < 0.001);
  assert.ok(Math.abs(p.transform.y + 23 / 60 - 1) < 0.001);
  assert.equal(p.transform.w, 30);
  assert.equal(p.transform.h, 20);
  assert.equal(p.gridWidth, 31, 'the picture runs into a 31st square');
  assert.equal(p.gridHeight, 21);
  assert.equal(p.clipped, false);
});

test('a picture that is 15.8 × 22.3 squares with its grid on its corner: placed at 0, the map rounds up', () => {
  const p = placeImageGrid(15.8 * 50, 22.3 * 50, { size: 50, offX: 0, offY: 0 }, MAX);
  assert.deepEqual(p.transform, { x: 0, y: 0, w: 15.8, h: 22.3 });
  assert.equal(p.gridWidth, 16);
  assert.equal(p.gridHeight, 23);
  assert.equal(p.across, 15.8);
});

test('too large for a map: the map stops at the limit and says the far edge is cut off', () => {
  const p = placeImageGrid(4000, 1000, { size: 50, offX: 0, offY: 0 }, MAX);
  assert.equal(p.gridWidth, 60);
  assert.equal(p.clipped, true);
  assert.equal(p.transform.w, 80, 'the picture keeps its scale');
});

test('a line a hair from the edge counts as on it; the count-based start', () => {
  const p = placeImageGrid(600, 600, { size: 60, offX: 0.5, offY: 59.6 }, MAX);
  assert.equal(p.transform.x, 0);
  assert.equal(p.transform.y, 0);
  assert.equal(gridFromCounts(1800, 1200, 30, 20).size, 60);
});

test('an imported map carries the placement; without one it is stretched as before', () => {
  const base = { name: 'X', createdBy: 'u', gridWidth: 31, gridHeight: 21, backgroundImageUrl: 'data:image/png;base64,AA' };
  assert.deepEqual(buildImportedMapStore({ ...base, backgroundTransform: { x: 0.717, y: 0.617, w: 30, h: 20 } }).backgroundTransform, { x: 0.717, y: 0.617, w: 30, h: 20 });
  assert.equal(buildImportedMapStore(base).backgroundTransform, null);
});

test('the Map Builder, the table import and the table use it', () => {
  const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');
  const modal = src('components/mapeditor/AutoWallModal.vue');
  assert.match(modal, /<GridAlignPicker :image-url="imageUrl"/);
  assert.match(modal, /emit\('align-grid', p\);/);
  const page = src('pages/MapEditorPage.vue');
  assert.match(page, /@align-grid="onAlignGridToImage"/);
  assert.match(page, /store\.backgroundTransform = \{ \.\.\.p\.transform \};/);
  assert.match(page, /async function onFitGridToImage[\s\S]{0,300}store\.backgroundTransform = null;/);
  assert.match(modal, /placement: store\.backgroundTransform \?\? null,/);
  assert.match(page, /const n = parseFloat\(raw\);/);
  const detector = src('engine/importers/AutoWallDetector.ts');
  assert.match(detector, /const shiftX = place \? place\.x \* opts\.cellSize : 0;/);
  assert.match(detector, /x1 \+= shiftX; x2 \+= shiftX; y1 \+= shiftY; y2 \+= shiftY;/);
  const dialog = src('components/vtt/MapImportDialog.vue');
  assert.match(dialog, /backgroundTransform: \{ \.\.\.p\.transform \}/);
  const vtt = src('pages/VttPage.vue');
  assert.match(vtt, /engine\.setBackgroundTransform\(store\.backgroundTransform \?\? null\);\s+void engine\.setBackgroundImage\(store\.backgroundImageUrl \?\? null\);/);
  assert.match(vtt, /pendingImport\.kind === 'image' && v\.backgroundTransform \? \{ backgroundTransform: v\.backgroundTransform \}/);
});
