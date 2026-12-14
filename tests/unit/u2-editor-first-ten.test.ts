/**
 * Update 2 (B2): the map editor's first ten minutes (source pins; the browser probe is scripts/qa-tmp/u2-editor.mjs).
 *
 * Four things were on the list (August): a hand tool, "fit image to grid" in front on import, fog drawn as
 * fog, and the difficult-terrain marker the size of its square. The last two turned out to be fixed already (August
 * 11); they are pinned here so they stay fixed. The first two are new.
 *
 * Run: node --import tsx --test tests/unit/u2-editor-first-ten.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { suggestGridFromImage, GRID_MAX_W, GRID_MAX_H } from '../../packages/client/src/utils/mapImport.js';

const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const page = read('packages/client/src/pages/MapEditorPage.vue');
const modal = read('packages/client/src/components/mapeditor/AutoWallModal.vue');

describe('Update 2 — the editor\'s Hand', () => {
  it('is in the top bar with a word, and shows when it is the tool in hand', () => {
    assert.match(page, /class="zoom-btn zoom-btn--hand"\s+:class="\{ active: store\.activeTool === 'pan' \}"\s+:aria-pressed="store\.activeTool === 'pan'"/);
    assert.match(page, /<span class="zoom-btn__word">Hand<\/span>/);
  });
  it('pressed again, it gives back the tool that was in hand', () => {
    assert.match(page, /if \(store\.activeTool === 'pan'\) \{ store\.activeTool = toolBeforeHand && toolBeforeHand !== 'pan' \? toolBeforeHand : 'select'; toolBeforeHand = null; return; \}/);
    assert.match(page, /toolBeforeHand = store\.activeTool;\n\s*store\.activeTool = 'pan';/);
  });
  it('the top bar\'s undo, redo and zoom are Lucide icons with names', () => {
    for (const name of ['Undo', 'Redo', 'Zoom out', 'Zoom in', 'Fit map to screen']) assert.match(page, new RegExp(`aria-label="${name}"><[A-Z][A-Za-z]+Icon `), name);
  });
});

describe('Update 2 — the grid is matched to the picture in front', () => {
  it('it is the step after choosing a picture: the picture, the grid over it, the two counts, one button', () => {
    const step = modal.slice(modal.indexOf('data-testid="fit-grid-step"'));
    assert.match(step, /<div class="step-title">Match the grid to the picture<\/div>/);
    assert.match(step, /<div class="fit-overlay" :style="fitOverlayStyle"/);
    assert.match(step, /data-testid="fit-grid-w"[\s\S]{0,400}data-testid="fit-grid-h"/);
    assert.match(step, /\{\{ fitApplied \? 'The grid matches' : `Make the grid \$\{clampFitW\} × \$\{clampFitH\}` \}\}/);
  });
  it('it comes before the wall-detection settings', () => {
    assert.ok(modal.indexOf('Match the grid to the picture') < modal.indexOf('Adjust detection settings'));
  });
  it('the counts are held to the editor\'s own limits, and applying them is the page\'s grid resize', () => {
    assert.match(modal, /Math\.min\(GRID_MAX_W, Math\.max\(4, Math\.round\(Number\(fitW\.value\)\) \|\| 4\)\)/);
    assert.match(modal, /emit\('fit-grid', \{ width: clampFitW\.value, height: clampFitH\.value \}\);/);
    assert.match(page, /async function onFitGridToImage\(dims: \{ width: number; height: number \}\): Promise<void> \{\n\s*store\.gridWidth = dims\.width;\n\s*store\.gridHeight = dims\.height;\n[\s\S]{0,300}?await applyGridSize\(\);/);
  });
  it('the first guess comes from the picture and stays inside the limits', () => {
    assert.deepEqual(suggestGridFromImage(1400, 1050), { width: 20, height: 15 });
    const huge = suggestGridFromImage(20000, 20000);
    assert.ok(huge.width <= GRID_MAX_W && huge.height <= GRID_MAX_H);
    assert.deepEqual(suggestGridFromImage(0, 0), { width: 30, height: 20 });
  });
  it('the old one-button offer is gone (it kept the width and only squared the cells)', () => {
    assert.doesNotMatch(modal, /fit-grid-btn|Fit grid to image shape/);
  });
});

describe('Update 2 — already fixed in August, pinned so they stay', () => {
  it('fog reads as fog in the DM\'s view: a hatch over every hidden square', () => {
    const fog = read('packages/client/src/engine/fog/FogRenderer.ts');
    assert.match(fog, /if \(isDMView\) \{\s*this\.graphics\s*\.moveTo\(x \* cs, \(y \+ 1\) \* cs\)\s*\.lineTo\(\(x \+ 1\) \* cs, y \* cs\)\s*\.stroke\(/);
  });
  it('the difficult-terrain marker is drawn inside its own square', () => {
    const engine = read('packages/client/src/engine/MapEditorEngine.ts');
    const at = engine.indexOf("case 'difficult':");
    const block = engine.slice(at, engine.indexOf('break;', at));
    // Every stripe runs between two edges of the marked square: from its left edge to its top, or bottom to right.
    assert.match(block, /g\.moveTo\(px, py \+ off\)\.lineTo\(px \+ off, py\)/);
    assert.match(block, /g\.moveTo\(px \+ off, py \+ cs\)\.lineTo\(px \+ cs, py \+ off\)/);
    assert.match(block, /for \(let off = 10; off <= cs; off \+= 10\)/);
  });
});
