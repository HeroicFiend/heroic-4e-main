/**
 * 0.8.363 (lane M) — yDWy27sz: "if I release the middle mouse button too quickly the map keeps scrolling for
 * quite some time". A mouse or pen pan stops where it is let go; a finger's fling glides briefly.
 *
 * Run: node --import tsx --test tests/unit/r363-m-pan-inertia.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glideDistance, panGlides, TOUCH_GLIDE_FRICTION } from '../../packages/client/src/engine/panInertia.ts';

test('only a finger\'s drag glides; a mouse, a pen or an unknown pointer stops dead', () => {
  assert.equal(panGlides('touch'), true);
  for (const p of ['mouse', 'pen', '', null, undefined]) assert.equal(panGlides(p), false, String(p));
});

test('a finger\'s glide is short: a quick 2 px/ms fling travels well under a fifth of what the old default did', () => {
  const old = glideDistance(2, 0.98); // pixi-viewport's default friction
  const now = glideDistance(2, TOUCH_GLIDE_FRICTION);
  assert.ok(old > 1500, `the old glide: ${Math.round(old)} px`);
  assert.ok(now < old / 5 && now < 400, `the new glide: ${Math.round(now)} px`);
});

test('source: the viewport\'s decelerate is set for a finger and paused for every other press', () => {
  const eng = readFileSync(new URL('../../packages/client/src/engine/MapEditorEngine.ts', import.meta.url), 'utf8');
  assert.match(eng, /\.decelerate\(\{ friction: TOUCH_GLIDE_FRICTION, minSpeed: TOUCH_GLIDE_MIN_SPEED \}\)/);
  assert.doesNotMatch(eng, /\.decelerate\(\)/, 'no default-friction decelerate');
  assert.match(eng, /this\.viewport\.on\('pointerdown', \(e: \{ pointerType\?: string \}\) => \{\s*if \(panGlides\(e\.pointerType\)\) this\.viewport\.plugins\.resume\('decelerate'\);\s*else \{\s*this\.viewport\.plugins\.pause\('decelerate'\);/);
});
