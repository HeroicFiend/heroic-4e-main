/**
 * 0.8.363 (lane M) — yZ7aEull: "the zone marker attached itself to the mouse, and didn't stay put when I
 * clicked on the map", and "the description of the effect is ON THE MAP visible to everyone".
 *
 * Run: node --import tsx --test tests/unit/r363-m-zone-place.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ghostCells, pinDrag, pinPress, stagedCells, type PinnableTemplate,
} from '../../packages/client/src/engine/templates/templatePin.ts';
import { shortZoneName, zoneNameFit, zonesAtCell, zoneTipLines } from '../../packages/client/src/utils/zoneLabel.ts';

const burst = (o: Partial<PinnableTemplate> = {}): PinnableTemplate => ({
  type: 'areaBurst', size: 1, creatureSize: 1, originCell: null, wallCells: [], aimCell: null, ...o,
});
const apply = (s: PinnableTemplate, step: ReturnType<typeof pinPress>): PinnableTemplate =>
  ({ ...s, originCell: step.originCell, wallCells: step.wallCells, aimCell: step.aimCell });
const keys = (cells: Array<{ x: number; y: number }>) => cells.map(c => `${c.x},${c.y}`).sort();

test('hovering stages nothing: the ghost follows the pointer and "Place as Zone" has nothing to place', () => {
  const s = burst();
  assert.deepEqual(stagedCells(s), []);
  assert.equal(ghostCells(s, { x: 5, y: 5 }).length, 9);
});

test('a click pins the burst; moving to the button afterwards changes nothing that would be placed', () => {
  let s = burst();
  const step = pinPress(s, { x: 5, y: 5 });
  s = apply(s, step);
  assert.equal(step.dragging, true);
  const pinned = keys(stagedCells(s));
  assert.equal(pinned.length, 9);
  // The release, then the pointer travels across the map toward the panel: no drag, no change.
  for (const cell of [{ x: 6, y: 5 }, { x: 9, y: 2 }, { x: 14, y: 0 }]) assert.equal(pinDrag(s, cell, false), null);
  assert.deepEqual(keys(stagedCells(s)), pinned);
  assert.deepEqual(ghostCells(s, { x: 14, y: 0 }), [], 'no ghost while pinned');
});

test('a held press drags the pin; a later press moves it there (the same with a finger)', () => {
  let s = apply(burst(), pinPress(burst(), { x: 5, y: 5 }));
  const moved = pinDrag(s, { x: 7, y: 6 }, true);
  assert.deepEqual(moved, { x: 7, y: 6 });
  s = { ...s, aimCell: moved };
  assert.ok(keys(stagedCells(s)).includes('8,7'));
  s = apply(s, pinPress(s, { x: 2, y: 2 }));
  assert.deepEqual(s.aimCell, { x: 2, y: 2 });
});

test('a blast: the first click sets where it comes from, the second pins its aim; the aim then stays', () => {
  let s = burst({ type: 'closeBlast', size: 3 });
  s = apply(s, pinPress(s, { x: 4, y: 4 }));
  assert.deepEqual(s.originCell, { x: 4, y: 4 });
  assert.deepEqual(stagedCells(s), [], 'nothing to place until it is aimed');
  assert.ok(ghostCells(s, { x: 7, y: 4 }).length === 9, 'the ghost aims at the pointer');
  s = apply(s, pinPress(s, { x: 7, y: 4 }));
  const placed = keys(stagedCells(s));
  assert.equal(placed.length, 9);
  assert.equal(pinDrag(s, { x: 4, y: 9 }, false), null);
  assert.deepEqual(keys(stagedCells(s)), placed);
});

test('a wall places only the squares clicked — never the square the pointer last crossed', () => {
  let s = burst({ type: 'wall', size: 3 });
  s = apply(s, pinPress(s, { x: 1, y: 1 }));
  s = apply(s, pinPress(s, { x: 2, y: 1 }));
  assert.deepEqual(keys(stagedCells(s)), ['1,1', '2,1']);
  assert.deepEqual(ghostCells(s, { x: 3, y: 1 }), [{ x: 3, y: 1 }], 'the next square is a ghost');
  s = apply(s, pinPress(s, { x: 9, y: 9 }));
  assert.deepEqual(keys(stagedCells(s)), ['1,1', '2,1'], 'a square that does not touch the wall is not added');
});

test('a zone shows its name, cut to the squares it spans; what it does is on the hover / tap card', () => {
  assert.equal(shortZoneName('Stinking Cloud', zoneNameFit(3)), 'Stinking Cloud');
  const long = shortZoneName('Wall of Fire of the Endless Burning Pyre', zoneNameFit(3));
  assert.ok([...long].length <= zoneNameFit(3) && long.endsWith('…'), long);
  const zones = [
    { id: 'z1', cells: ['4,4', '5,4'], label: 'Stinking Cloud', description: 'Any creature that starts its turn in the zone takes 1d10 + 4 poison damage.', ownerName: 'Ilsa', powerName: 'Stinking Cloud' },
    { id: 'z2', cells: ['4,4'], label: 'Hidden snare', hidden: true },
  ];
  assert.deepEqual(zonesAtCell(zones, { x: 4, y: 4 }).map(z => z.id), ['z1'], 'a hidden zone is not described');
  assert.deepEqual(zonesAtCell(zones, { x: 9, y: 9 }), []);
  const tip = zoneTipLines(zones[0]);
  assert.equal(tip.title, 'Stinking Cloud');
  assert.match(tip.lines[0], /starts its turn in the zone/);
  assert.equal(tip.lines[1], 'Placed by Ilsa');
});

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('source: the zone overlay carries no description; the name sits inside the zone', () => {
  const eng = read('packages/client/src/engine/MapEditorEngine.ts');
  const zones = eng.slice(eng.indexOf('rebuildZones(zones: ZoneEffect[]): void {'), eng.indexOf('// ── Terrain markers'));
  assert.doesNotMatch(zones, /zone\.description/, 'the effect text is never drawn on the map');
  assert.match(zones, /this\.renderOverlay\(`zone-\$\{zone\.id\}`, cells, zone\.color, zone\.opacity\);/);
  assert.match(zones, /this\.addZoneNameLabel\(`zone-\$\{zone\.id\}`, cells, zone\.color, zone\.label\);/);
});

test('source: the template tool stages only the pin; Enter places, Escape cancels; the hover / tap card names zones', () => {
  const tool = read('packages/client/src/engine/tools/TemplateTool.ts');
  assert.match(tool, /const staged = stagedCells\(s\);\s*state\.previewCells = staged;/);
  assert.doesNotMatch(tool, /previewCells = cells/);
  const panel = read('packages/client/src/components/mapeditor/TemplatePanel.vue');
  assert.match(panel, /placeTemplateAsZone\(\);/);
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /if \(activeTool\.value === 'template' && \(e\.key === 'Enter' \|\| e\.key === 'Escape'\)\) \{/);
  assert.match(vtt, /if \(!placeTemplateAsZone\(\)\) toast\.info/);
  assert.match(vtt, /cancelTemplatePlacement\(\);\s*activeTool\.value = 'select';/);
  // 0.8.369 (ORhjG0BD): the card is utils/zoneLabel `zoneCard`, through the page's viewer-aware `tableZoneCard`.
  assert.match(vtt, /const zones = cell \? zonesAtCell\(store\.effects, cell\)\.map\(z => tableZoneCard\(z\)\) : \[\];/);
  assert.match(vtt, /data-testid="table-zone-tip"/);
  assert.match(vtt, /if \(e\.button === 0 && !templatePausedPan\) \{ templatePausedPan = true; engine\.pauseViewportDrag\(\); \}/);
});
