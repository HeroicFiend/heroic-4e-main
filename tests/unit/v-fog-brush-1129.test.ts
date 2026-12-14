/**
 * lane V (cHJ1f77j): "VTT will not add/remove fog selectively" — the Fog menu's Reveal squares / Hide
 * squares did nothing at the table. The pointer handlers had no branch for either tool. Now a stroke paints square by
 * square (no gaps on a fast drag), shows at once, and is written once on the release; under the map's own
 * line-of-sight fog a reveal reads as explored and a hide forgets the trail there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cellsOnLine, startFogStroke, extendFogStroke, fogStrokeCells, fogBrushHint } from '../../packages/client/src/utils/fogBrush.ts';
import { fogExploredFor } from '../../packages/client/src/utils/seatVisibility.ts';

test('cellsOnLine: every square between two pointer events, ends included', () => {
  assert.deepEqual(cellsOnLine({ x: 0, y: 0 }, { x: 3, y: 0 }), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }]);
  assert.deepEqual(cellsOnLine({ x: 2, y: 2 }, { x: 2, y: 2 }), [{ x: 2, y: 2 }]);
  const diag = cellsOnLine({ x: 5, y: 5 }, { x: 2, y: 2 });
  assert.equal(diag.length, 4);
  assert.deepEqual(diag[3], { x: 2, y: 2 });
});

test('a reveal stroke adds the squares it crosses, once each, inside the grid', () => {
  const revealed = new Set<string>();
  const s = startFogStroke(true, 1, { x: 0, y: 0 });
  assert.equal(extendFogStroke(s, { x: 0, y: 0 }, revealed, 10, 10).length, 1);
  assert.equal(extendFogStroke(s, { x: 4, y: 0 }, revealed, 10, 10).length, 4);
  assert.equal(extendFogStroke(s, { x: 2, y: 0 }, revealed, 10, 10).length, 0, 'squares already painted are not new');
  extendFogStroke(s, { x: 12, y: 0 }, revealed, 10, 10);
  assert.ok(!revealed.has('10,0') && revealed.has('9,0'), 'off the grid is skipped');
  assert.equal(fogStrokeCells(s).length, 10);
});

test('a hide stroke takes the squares back out', () => {
  const revealed = new Set(['1,1', '2,1', '3,1', '5,5']);
  const s = startFogStroke(false, 7, { x: 1, y: 1 });
  extendFogStroke(s, { x: 1, y: 1 }, revealed, 10, 10);
  extendFogStroke(s, { x: 3, y: 1 }, revealed, 10, 10);
  assert.deepEqual([...revealed], ['5,5']);
});

test('line-of-sight fog: the DM\'s reveals read as explored; the menu says what the brush does there', () => {
  const explored = new Set(['0,0']);
  const out = fogExploredFor(true, explored, new Set(['4,4']));
  assert.ok(out.has('4,4') && out.has('0,0'));
  assert.match(fogBrushHint('fog-reveal', 'lineOfSight'), /dimmed/);
  assert.match(fogBrushHint('fog-hide', 'lineOfSight'), /dark/);
  assert.match(fogBrushHint('fog-reveal', 'manual'), /show squares to the players/);
});

const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const fog = readFileSync(new URL('../../packages/client/src/composables/useFogSync.ts', import.meta.url), 'utf8');
const toolbar = readFileSync(new URL('../../packages/client/src/components/vtt/VttToolbar.vue', import.meta.url), 'utf8');

test('VttPage: a press with a fog brush paints fog; move and release follow the stroke; the release writes once', () => {
  assert.match(page, /if \(activeTool\.value === 'fog-reveal' \|\| activeTool\.value === 'fog-hide'\) \{ fogBrushDown\(e\); return; \}/);
  assert.match(page, /if \(fogStroke\) \{ fogBrushMove\(e\); return; \}/);
  assert.match(page, /if \(fogStroke\) \{ fogBrushEnd\(_e\); return; \}/);
  assert.match(page, /function fogBrushDown\(e: PointerEvent\): void \{\s+(?:\/\/[^\n]*\n\s*)?if \(!engine \|\| !fogSync \|\| !dmTable\.value\) return;/, '0.8.366 lane A: the DM of a campaign table (never a delve) — a fight the table runs included');
  assert.match(page, /void \(stroke\.reveal \? fogSync\.revealCells\(cells\) : fogSync\.hideCells\(cells\)\);/);
  assert.match(page, /fogExploredFor\(engineTable \|\| store\.fogMode === 'lineOfSight'/);
  assert.match(page, /:fog-mode="fogModeFor\(engineTableFog, store\.fogMode\)"/);
});

test('useFogSync: a hide under line-of-sight fog forgets the explored trail there (not at an engine-run table)', () => {
  assert.match(fog, /const forgetExplored = modeNow\(\) === 'lineOfSight' && !opts\?\.seatOwnsExplored\?\.\(\);/);
  assert.match(fog, /if \(forgetExplored\) store\.exploredCells\.delete/);
  assert.match(toolbar, /hint: fogBrushHint\('fog-reveal', props\.fogMode \?\? 'manual'\)/);
});
