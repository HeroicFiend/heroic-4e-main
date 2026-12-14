/**
 * 0.8.354 (tracker xjItNLBcNLYw8eiZ62VC — "When the token is too far up on the screen, the menu to select the
 * options displays out of reach. I cannot for example choose to 'reveal' a token if it is in a certain location on the
 * map."): viewport 1920x911 (the report's). The old rule flipped a menu that ran past the bottom to open UPWARD by its
 * whole height: a 700-pixel DM token menu opened at y=300 went to top = −400.
 *
 * Run: node --import tsx --test tests/unit/r354-place-menu.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { placeMenu } from '../../packages/client/src/utils/placeMenu.js';

const W = 1920, H = 911;

describe('0.8.354 — a pop-up menu stays on screen', () => {
  it('opens at the pointer when it fits', () => {
    assert.deepEqual(placeMenu(400, 200, 220, 300, W, H), { left: 400, top: 200 });
  });

  it('the report: a tall menu on a token in the upper part of the map keeps its first rows on screen', () => {
    const at = placeMenu(900, 300, 220, 700, W, H);
    assert.ok(at.top >= 8, `top ${at.top} is on screen (it was ${300 - 700})`);
    assert.ok(at.top + 700 <= H - 8, 'and so is its last row');
    assert.equal(at.top, H - 700 - 8, 'slid up just far enough');
  });

  it('near the bottom or the right edge it slides back, never past the opposite edge', () => {
    assert.deepEqual(placeMenu(1900, 900, 220, 300, W, H), { left: W - 220 - 8, top: H - 300 - 8 });
    assert.deepEqual(placeMenu(2, 3, 220, 300, W, H), { left: 8, top: 8 });
  });

  it('a menu taller than the window is pinned to the top margin (the component scrolls it)', () => {
    assert.equal(placeMenu(900, 500, 220, 1200, W, H).top, 8);
    assert.equal(placeMenu(100, 100, 600, 300, 390, 844).left, 8, 'a phone: wider than the screen');
  });
});
