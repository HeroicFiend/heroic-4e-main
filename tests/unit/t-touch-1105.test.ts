/**
 * 0.8.351 T-TOUCH — 85114FjKwyEp3VtD4ouQ: on a Pixel phone, after Ethereal
 * Sidestep all three foes "disappeared from the battlefield"; Center and zoom did not bring them back, Eldritch Bolt
 * could not pick one, and they came back after the player's next action. D-OPEN2 proved the engine never hid them.
 *
 * What a touch rebuild of the reporter's dungeon (scripts/qa-tmp/teleport-touch-probe-1105.mjs, a 412×915 phone screen) showed:
 * - every foe in sight sat under the run's room card or off the open strip of map after Center (a finger on one touched
 *   the card), and the toolbar "−" zoomed about the map's top-left corner, carrying them further away;
 * - a token stroke whose release never came kept the drag latch set: the fog stopped following, one-finger panning
 *   stayed off, and the next tap anywhere was read as that stroke's drop (a Move from where it began) while the hero
 *   was drawn back on the stroke's start, a square from where the engine had him;
 * - (not the reported run: every token of it was a plain circle) token art loaded one image after another with no time limit.
 *
 * Run: node --import tsx --test tests/unit/t-touch-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { frameInRect, largestOpenBand, rowIsOpen, zoomAbout } from '../../packages/client/src/utils/mapOpenBand.ts';
import { releaseIsForeign, staleStrokeOnPress } from '../../packages/client/src/utils/strokeLatch.ts';
import { withTimeout } from '../../packages/client/src/utils/withTimeout.ts';

const VTT = fs.readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const ENGINE = fs.readFileSync(new URL('../../packages/client/src/engine/MapEditorEngine.ts', import.meta.url), 'utf8');

// ── The open strip ────────────────────────────────────────────────────────────────────────────────────────────────

test('the open strip is the tallest run of open rows; a short one does not count', () => {
  // A phone in combat, 8 px rows: room card (closed), a strip of map, the bottom panels (closed), a sliver below.
  const rows = [false, false, false, true, true, true, true, true, false, false, true];
  assert.deepEqual(largestOpenBand(rows, 8, 0), { top: 24, bottom: 64 });
  assert.deepEqual(largestOpenBand(rows, 8, 100), { top: 124, bottom: 164 });
  assert.equal(largestOpenBand(rows, 8, 0, 48), null, 'under the minimum: the whole canvas stands in');
  assert.equal(largestOpenBand([false, false], 8), null);
  assert.deepEqual(largestOpenBand([true, true], 8), { top: 0, bottom: 16 }, 'a run that reaches the bottom closes');
});

test('a row is open when most of its samples reach the canvas (one side panel does not close it)', () => {
  assert.equal(rowIsOpen([true, true, true, true, false]), true);
  assert.equal(rowIsOpen([true, true, false, false, false]), false);
  assert.equal(rowIsOpen([]), false);
});

// ── Center: the hero and the foes in sight, inside the strip ───────────────────────────────────────────────────────

const CS = 50;
/** The strip a 412×915 phone left open in the rebuild: about 175 px between the room card and the bottom panels. */
const STRIP = { x: 0, y: 385, w: 412, h: 175 };
const onScreen = (cam: { scale: number; x: number; y: number }, c: { x: number; y: number }) => ({
  x: (c.x + 0.5) * CS * cam.scale + cam.x, y: (c.y + 0.5) * CS * cam.scale + cam.y,
});
const inside = (p: { x: number; y: number }, r: typeof STRIP) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

test('Center frames the hero and the foes in sight inside the open strip (the reported room: hero (9,26), foes 3 rows up)', () => {
  const hero = { x: 9, y: 26 };
  const foes = [{ x: 6, y: 23 }, { x: 8, y: 23 }, { x: 6, y: 27 }];
  const cam = frameInRect({ hero, others: foes, cellSize: CS, rect: STRIP, scale: 1, minScale: 0.4, readable: 0.9, maxScale: 4 });
  for (const c of [hero, ...foes]) assert.ok(inside(onScreen(cam, c), STRIP), `(${c.x},${c.y}) drawn inside the strip`);
  assert.ok(cam.scale <= 1 && cam.scale >= 0.4, `zoomed out only as far as needed (${cam.scale})`);
});

test('the OLD centre (the canvas middle) left those foes under the room card', () => {
  // focusOn: the hero at the middle of a 412×(915-ish) canvas whose top 385 px are covered.
  const canvasMid = { x: 206, y: 440 };
  const cam = { scale: 0.9, x: canvasMid.x - (9.5 * CS) * 0.9, y: canvasMid.y - (26.5 * CS) * 0.9 };
  const hamadryad = onScreen(cam, { x: 6, y: 23 });
  assert.ok(hamadryad.y < STRIP.y, 'the Hamadryad sat above the strip, under the card');
});

test('foes too spread to fit at a usable zoom leave the hero alone at the strip\'s middle, at a readable zoom', () => {
  const hero = { x: 9, y: 26 };
  const cam = frameInRect({ hero, others: [{ x: 40, y: 2 }], cellSize: CS, rect: STRIP, scale: 0.5, minScale: 0.4, readable: 0.9, maxScale: 4 });
  assert.equal(cam.scale, 0.9);
  const p = onScreen(cam, hero);
  assert.ok(Math.abs(p.x - (STRIP.x + STRIP.w / 2)) < 1 && Math.abs(p.y - (STRIP.y + STRIP.h / 2)) < 1);
});

test('Center never zooms in past where the player had it when everything already fits', () => {
  const cam = frameInRect({ hero: { x: 2, y: 2 }, others: [{ x: 3, y: 2 }], cellSize: CS, rect: { x: 0, y: 0, w: 1000, h: 800 }, scale: 1.5, minScale: 0.4, readable: 0.9, maxScale: 4 });
  assert.equal(cam.scale, 1.5);
});

// ── Zoom steps ────────────────────────────────────────────────────────────────────────────────────────────────────

test('a zoom step keeps the point under the strip\'s middle where it is', () => {
  const cam = { scale: 1, x: -200, y: -900 };
  const at = { x: 206, y: 472 };
  const world = { x: (at.x - cam.x) / cam.scale, y: (at.y - cam.y) / cam.scale };
  const out = zoomAbout(cam, at, 0.9);
  assert.ok(Math.abs(world.x * out.scale + out.x - at.x) < 1e-9);
  assert.ok(Math.abs(world.y * out.scale + out.y - at.y) < 1e-9);
});

test('source: the engine zooms about a point; the page passes the open strip\'s middle', () => {
  assert.match(ENGINE, /zoomOut\(at\?: \{ x: number; y: number \}\): void \{\s*this\.zoomStep\(/);
  assert.doesNotMatch(ENGINE, /zoomOut\(\): void \{\s*const newScale[^}]*\n\s*this\.viewport\.scale\.set\(newScale\);/);
  assert.match(VTT, /function onZoomOut\(\): void \{ engine\?\.zoomOut\(mapOpenCentre\(\)\); \}/);
  assert.match(VTT, /zoomOut: \(\) => onZoomOut\(\),/);
  assert.match(VTT, /engine\.setCamera\(frameInRect\(\{/);
});

// ── The stroke latch ──────────────────────────────────────────────────────────────────────────────────────────────

test('a new press while a stroke is still live puts that stroke down', () => {
  assert.equal(staleStrokeOnPress('hero', 5, 6), true, 'another finger: the old release never came');
  assert.equal(staleStrokeOnPress('hero', 1, 1), true, 'the same mouse pressing again: its release was lost');
  assert.equal(staleStrokeOnPress(null, null, 6), false);
});

test('a release by another finger is not the stroke\'s drop; the stroke\'s own (and a replayed drop) is', () => {
  assert.equal(releaseIsForeign('hero', 5, 6), true);
  assert.equal(releaseIsForeign('hero', 5, 5), false);
  assert.equal(releaseIsForeign('hero', null, 0), false, 'replayTableDrop: no capture, a synthesized pointerup');
  assert.equal(releaseIsForeign(null, 5, 6), false);
});

test('source: the canvas puts a hung stroke down on a new press, on the page hiding, and back on the engine square', () => {
  assert.match(VTT, /if \(staleStrokeOnPress\(dragTokenId, dragCapturedPointerId, e\.pointerId\)\) cancelTokenDrag\(\);/);
  assert.match(VTT, /if \(releaseIsForeign\(dragTokenId, dragCapturedPointerId, _e\.pointerId\)\) return;/);
  assert.match(VTT, /document\.addEventListener\('visibilitychange', onVisibilityHidden\);/);
  assert.match(VTT, /if \(document\.visibilityState === 'hidden' && dragTokenId !== null\) cancelTokenDrag\(\);/);
  // 0.8.353 (T-TOUCH2): the same rule through putDownSquare (engine square, else the stroke's start).
  assert.match(VTT, /const back = putDownSquare\(isProving\.value \? provingEngineSquareOf\(token\.id\) : null, dragStartWorld\);/);
  // The stale-stroke check runs before any delve answer on the press (the move window's tap is the first of them).
  const down = VTT.slice(VTT.indexOf('function onPointerDown('));
  assert.ok(down.indexOf('staleStrokeOnPress(') < down.indexOf('provingMoveDestinationDecision.value'));
});

// ── Token art ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('a load that never answers rejects after its time; one that answers in time resolves', async () => {
  await assert.rejects(withTimeout(new Promise(() => { /* never */ }), 20, 'image load timed out'), /image load timed out/);
  assert.equal(await withTimeout(Promise.resolve(7), 20), 7);
});

test('source: token art loads in parallel, each with a time limit; backgrounds keep no limit', () => {
  // 0.8.363 (lane M, NehLY8Ak): only the sprites whose picture changed are built — still all at once.
  assert.match(ENGINE, /await Promise\.all\(toBuild\.map\(p => this\.buildTokenContainer\(p\.token, isDMView, p\.suppressPlate\)\)\)/);
  assert.doesNotMatch(ENGINE, /for \(const token of tokenList\) \{\s*const suppressPlate[^\n]*\n\s*const container = await this\.buildTokenContainer/);
  assert.match(ENGINE, /decodeImageTexture\(url, 2, MapEditorEngine\.TOKEN_IMAGE_TIMEOUT_MS\)/);
  assert.match(ENGINE, /withTimeout\(Assets\.load\(url\), MapEditorEngine\.TOKEN_IMAGE_TIMEOUT_MS\)/);
  assert.match(ENGINE, /const texture = await this\.decodeImageTexture\(url\);\s*this\.backgroundSprite = new Sprite/);
});
