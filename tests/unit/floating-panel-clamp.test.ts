/**
 * Floating panels stay on screen and can be taken hold of from the foot (ticket 5q7iSrscb83CUyYVhOXR item 9,
 * "various windows can appear partially off screen and be difficult to move. a grabble part on the bottom
 * might help?"). The clamp is one pure function every floating panel on the table uses.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clampPanelPosition, displayedPanelSpots, samePanelPoint, samePanelSpots, watchPanelSizes } from '../../packages/client/src/utils/floatingPanel.ts';

const src = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const LAPTOP = { width: 1280, height: 720 };

test('a panel that fits is kept whole inside the window, a margin from every edge', () => {
  const size = { w: 380, h: 400 };
  assert.deepEqual(clampPanelPosition({ x: 100, y: 100 }, size, LAPTOP), { x: 100, y: 100 }, 'already inside: untouched');
  assert.deepEqual(clampPanelPosition({ x: 1200, y: 600 }, size, LAPTOP), { x: 1280 - 380 - 8, y: 720 - 400 - 8 }, 'off the right and bottom');
  assert.deepEqual(clampPanelPosition({ x: -300, y: -50 }, size, LAPTOP), { x: 8, y: 8 }, 'off the left and top');
  assert.deepEqual(clampPanelPosition({ x: 1200, y: 600 }, size, LAPTOP, 0), { x: 900, y: 320 }, 'margin 0 is flush');
});

test("a spot saved on a wide screen comes back in on a phone that turned (the reporter's panel half off screen)", () => {
  const saved = { x: 2200, y: 900 }; // where the panel sat on an ultrawide
  const phoneLandscape = { width: 844, height: 390 };
  const at = clampPanelPosition(saved, { w: 380, h: 300 }, phoneLandscape);
  assert.ok(at.x + 380 <= 844 && at.y + 300 <= 390 && at.x >= 0 && at.y >= 0, JSON.stringify(at));
});

test('a panel bigger than the window keeps its top-left edge in, where its title bar is — it can always be moved', () => {
  const tall = clampPanelPosition({ x: 40, y: 500 }, { w: 300, h: 900 }, LAPTOP);
  assert.deepEqual(tall, { x: 40, y: 8 }, 'taller than the window: the top edge at the margin');
  const wide = clampPanelPosition({ x: 500, y: 40 }, { w: 2000, h: 200 }, LAPTOP);
  assert.deepEqual(wide, { x: 8, y: 40 }, 'wider than the window: the left edge at the margin');
});

test('a position that is not a number lands at the margin; a negative size counts as none', () => {
  assert.deepEqual(clampPanelPosition({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, { w: 100, h: 100 }, LAPTOP), { x: 8, y: 8 });
  assert.deepEqual(clampPanelPosition({ x: 5000, y: 5000 }, { w: -10, h: -10 }, LAPTOP), { x: 1272, y: 712 });
});

test('the same spot to within half a pixel is the same (a reclamp writes only a real move)', () => {
  assert.equal(samePanelPoint({ x: 10, y: 10 }, { x: 10.4, y: 9.6 }), true);
  assert.equal(samePanelPoint({ x: 10, y: 10 }, { x: 11, y: 10 }), false);
  assert.equal(samePanelPoint(null, { x: 1, y: 1 }), false);
});

test('wiring: every floating panel clamps with it and has a grab bar along its foot', () => {
  const vtt = src('packages/client/src/pages/VttPage.vue');
  const floats = vtt.match(/class="panel-drag" title="Drag panel" @pointerdown\.prevent="startPanelDrag\('([a-z0-9]+)', \$event\)">⠿<\/div>/g) ?? [];
  const grips = vtt.match(/class="panel-grab-bottom" title="Drag panel" aria-hidden="true" @pointerdown\.prevent="startPanelDrag\('([a-z0-9]+)', \$event\)">/g) ?? [];
  assert.ok(floats.length >= 10, `the sidebar's floating panels (${floats.length})`);
  assert.equal(grips.length, floats.length, 'every floating sidebar panel has a foot grab bar');
  assert.match(vtt, /const stopFloatViewportWatch = onViewportChange\(reclampFloats\);/, 'floats come back in when the window changes');
  assert.match(vtt, /target\.closest\('\.prh-head, \.eap-eyebrow, \.float-grip'\)/, "the delve's room and hero panels drag by their foot too");
  for (const [file, grip] of [
    ['packages/client/src/components/proving/EngineActorPanel.vue', 'class="float-grip"'],
    ['packages/client/src/components/proving/ProvingRunHud.vue', 'class="float-grip"'],
    ['packages/client/src/components/proving/EngineTargetPanel.vue', 'class="float-grip" title="Drag to move the Targets panel" aria-hidden="true" @pointerdown="onGrab"'],
    ['packages/client/src/components/vtt/TokenEffectsPanel.vue', 'class="float-grip" title="Drag to move the Targets panel" aria-hidden="true" @pointerdown="onGrab"'],
    ['packages/client/src/components/vtt/TokenInfoPopup.vue', 'class="popup-grip" title="Drag to move" aria-hidden="true" @pointerdown.prevent="onDragStart"'],
  ] as const) {
    const s = src(file);
    assert.ok(s.includes(grip), `${file}: a foot grab bar`);
    assert.match(s, /min-height: 44px/, `${file}: a finger-sized target on touch screens`);
  }
  for (const file of ['packages/client/src/components/proving/EngineTargetPanel.vue', 'packages/client/src/components/vtt/TokenEffectsPanel.vue',
    'packages/client/src/components/vtt/TokenInfoPopup.vue', 'packages/client/src/components/vtt/AttackResolutionOverlay.vue']) {
    assert.match(src(file), /clampPanelPosition\(/, `${file}: the shared clamp`);
  }
});

// ── 0.8.331 review: a panel that grows is brought back in; the clamp is drawn, never saved ──────────────────────

test('the drawn spot is the saved spot clamped; the saved spots are never touched (a narrowed window does not move them for good)', () => {
  const saved = { log: { x: 1500, y: 300 }, dice: { x: 40, y: 40 }, chat: { x: 900, y: 900 } };
  const before = JSON.stringify(saved);
  const sizes: Record<string, { w: number; h: number } | null> = { log: { w: 380, h: 500 }, dice: { w: 300, h: 200 }, chat: null };
  const narrow = displayedPanelSpots(saved, id => sizes[id] ?? null, LAPTOP);
  assert.deepEqual(narrow.log, { x: 1280 - 380 - 8, y: 720 - 500 - 8 }, 'the log is drawn inside the narrow window');
  assert.deepEqual(narrow.dice, { x: 40, y: 40 }, 'a panel already inside is drawn where it was put');
  assert.equal('chat' in narrow, false, 'a floated panel that is not open is not measured, and not drawn in');
  assert.equal(JSON.stringify(saved), before, 'the remembered layout is untouched');
  // Widened again: the log is drawn back at the spot the user gave it.
  assert.deepEqual(displayedPanelSpots(saved, id => sizes[id] ?? null, { width: 2560, height: 1440 }).log, { x: 1500, y: 300 });
  // The Session Log grows from 200 to 500 px under a spot near the foot: its grab bar is drawn back on screen.
  const low = { log: { x: 100, y: 480 } };
  assert.equal(displayedPanelSpots(low, () => ({ w: 380, h: 200 }), LAPTOP).log.y, 480);
  assert.equal(displayedPanelSpots(low, () => ({ w: 380, h: 500 }), LAPTOP).log.y, 720 - 500 - 8);
  assert.equal(samePanelSpots({ a: { x: 1, y: 1 } }, { a: { x: 1.2, y: 0.9 } }), true);
  assert.equal(samePanelSpots({ a: { x: 1, y: 1 } }, { a: { x: 1, y: 1 }, b: { x: 0, y: 0 } }), false);
});

test('watchPanelSizes observes each panel once, lets go of the ones gone, and disconnects on stop', () => {
  const calls: string[] = [];
  const g = globalThis as { ResizeObserver?: unknown };
  const had = g.ResizeObserver;
  g.ResizeObserver = class {
    constructor(_cb: unknown) { calls.push('new'); }
    observe(el: { id: string }) { calls.push(`observe ${el.id}`); }
    unobserve(el: { id: string }) { calls.push(`unobserve ${el.id}`); }
    disconnect() { calls.push('disconnect'); }
  };
  try {
    const a = { id: 'a' } as unknown as Element, b = { id: 'b' } as unknown as Element;
    const w = watchPanelSizes(() => {});
    w.observe([a]);
    w.observe([a, b]);   // only b is new
    w.observe([b]);      // a has closed
    w.stop();
    assert.deepEqual(calls, ['new', 'observe a', 'observe b', 'unobserve a', 'disconnect']);
  } finally { g.ResizeObserver = had; }
});

test('wiring: the sidebar floats are watched for size, drawn from floatShown, and only a drag writes the saved layout', () => {
  const vtt = src('packages/client/src/pages/VttPage.vue');
  assert.match(vtt, /const floatSizes = watchPanelSizes\(\(\) => reclampFloats\(\)\);/);
  assert.match(vtt, /floatSizes\.observe\(document\.querySelectorAll\('\.sidebar-panel--floating'\)\);/);
  assert.match(vtt, /onUnmounted\(\(\) => \{ stopFloatViewportWatch\(\); floatSizes\.stop\(\); endPanelDrag\(\); \}\);/);
  const reclamp = vtt.slice(vtt.indexOf('function reclampFloats(): void {'), vtt.indexOf('const stopFloatViewportWatch'));
  assert.ok(reclamp.length > 0 && !/floatingPanels\.value\s*=/.test(reclamp), 'the reclamp never writes the remembered layout');
  assert.match(vtt, /const f = floatShown\.value\[p\] \?\? floatingPanels\.value\[p\];/, 'panels are drawn at the clamped spot');
});
