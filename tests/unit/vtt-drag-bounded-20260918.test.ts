/**
 * v9MKQkbepepSFuFnJDVu: "I can click and drag my PC over walls I shouldn't be able to cross and
 * thereby explore rooms I haven't reached yet."
 *
 * The record showed no crossing (see delve-ended-drag-20260918.test.ts): the drop was measured, a blocked
 * path snapped back with "a wall or blocking terrain is in the way", and sight stayed suspended for the whole
 * stroke, so no fog followed the sprite. What the player saw was the SPRITE, which followed the pointer
 * anywhere until the button came up. These rows pin the bound: while an engine-governed token is dragged, the
 * sprite only sits on squares its own pathfinder can reach from the square it started on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reachableFrom, lastReachableSquare, lineCells } from '../../packages/client/src/engine/dragReach.js';

const read = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const vttSrc = read('../../packages/client/src/pages/VttPage.vue');
const vttScript = vttSrc.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

const CS = 64;
interface Opts {
  width: number; height: number; blocked: Set<string>; difficult: Set<string>;
  narrow?: Set<string>; fitsNarrow?: boolean; diag15: boolean;
  walls?: Array<{ id: string; x1: number; y1: number; x2: number; y2: number; type?: string }>;
  doors?: Array<{ wallId: string; position: number; state: string }>;
  cellSize?: number;
}
const grid = (over: Partial<Opts> = {}): Opts => ({
  width: 10, height: 10, blocked: new Set<string>(), difficult: new Set<string>(),
  diag15: false, cellSize: CS, walls: [], doors: [], ...over,
});
/** A wall on the x=5 cell boundary, from row `y0` to row `y1` (exclusive). */
const wall = (y0: number, y1: number) => ({ id: 'w1', x1: 5 * CS, y1: y0 * CS, x2: 5 * CS, y2: y1 * CS });

const settle = (from: { x: number; y: number }, to: { x: number; y: number }, opts: Opts,
  allow?: (c: { x: number; y: number }) => boolean) =>
  lastReachableSquare(from, to, reachableFrom(from, opts as never, 14), allow);

// ── the grid half: where the sprite is allowed to be ──

test('a pointer past a wall leaves the sprite on this side of it', () => {
  const opts = grid({ walls: [wall(0, 10)] });
  // The room beyond is sealed: the drag used to put the token in it and snap back on release.
  assert.deepEqual(settle({ x: 1, y: 3 }, { x: 8, y: 3 }, opts), { x: 4, y: 3 },
    'the last reachable square along the way, not the pointer’s');
  assert.deepEqual(settle({ x: 1, y: 3 }, { x: 6, y: 6 }, opts), { x: 4, y: 5 },
    'diagonally too — the last square on the line before the wall');
});

test('a closed door stops it; the same door open lets it through', () => {
  const shut = grid({ walls: [wall(0, 10)], doors: [{ wallId: 'w1', position: 0.55, state: 'closed' }] });
  assert.deepEqual(settle({ x: 1, y: 5 }, { x: 8, y: 5 }, shut), { x: 4, y: 5 });
  const open = grid({ walls: [wall(0, 10)], doors: [{ wallId: 'w1', position: 0.55, state: 'open' }] });
  assert.deepEqual(settle({ x: 1, y: 5 }, { x: 8, y: 5 }, open), { x: 8, y: 5 },
    'an open door is a way through — the drag is bounded by reach, not by walls on a line');
});

test('blocking terrain and an enemy’s square stop it the same way', () => {
  // The delve merges living enemies' squares into `blocked` (SB1) — to this field they are terrain.
  const wallOfRubble = new Set<string>();
  for (let y = 0; y < 10; y++) wallOfRubble.add(`5,${y}`);
  assert.deepEqual(settle({ x: 1, y: 3 }, { x: 8, y: 3 }, grid({ blocked: wallOfRubble })), { x: 4, y: 3 },
    'the square before the blocked one');
  // One creature standing in a doorway is the same thing at one square: the pointer beyond it is refused,
  // and the walk stops on this side.
  const corridor = new Set<string>();
  for (let y = 0; y < 10; y++) if (y !== 3) corridor.add(`5,${y}`);
  corridor.add('5,3'); // the enemy's own square closes the only gap
  assert.deepEqual(settle({ x: 1, y: 3 }, { x: 8, y: 3 }, grid({ blocked: corridor })), { x: 4, y: 3 });
});

test('a legal corridor is followed, corner and all', () => {
  // Solid rock with an L carved through it: (0,0) → (4,0) → (4,4).
  const blocked = new Set<string>();
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) blocked.add(`${x},${y}`);
  for (let x = 0; x <= 4; x++) blocked.delete(`${x},0`);
  for (let y = 0; y <= 4; y++) blocked.delete(`4,${y}`);
  const opts = grid({ width: 8, height: 8, blocked });
  assert.deepEqual(settle({ x: 0, y: 0 }, { x: 4, y: 4 }, opts), { x: 4, y: 4 },
    'the straight line to the pointer runs through rock, but the mover can get there — so the sprite goes');
  assert.deepEqual(settle({ x: 0, y: 0 }, { x: 4, y: 2 }, opts), { x: 4, y: 2 });
  // A pointer inside the rock never reached a legal square: the sprite never leaves (the drop says so).
  assert.deepEqual(settle({ x: 0, y: 0 }, { x: 2, y: 2 }, opts), { x: 0, y: 0 });
});

test('it settles on the last reachable square along the way, not the first legal one', () => {
  const blocked = new Set(['5,0']);
  const opts = grid({ blocked });
  assert.deepEqual(settle({ x: 0, y: 0 }, { x: 7, y: 0 }, opts), { x: 7, y: 0 },
    'a one-square pillar on row 0 is routed around — that square IS reachable');
  // Seal the map across and the walk stops where the reach stops — on the near square, not the far one.
  const sealed = grid({ walls: [wall(0, 10)] });
  assert.deepEqual(settle({ x: 0, y: 0 }, { x: 7, y: 0 }, sealed), { x: 4, y: 0 });
  assert.deepEqual(settle({ x: 0, y: 0 }, { x: 9, y: 9 }, sealed), { x: 4, y: 4 });
});

test('the delve’s painted floor is a settle test, not a crossing test', () => {
  const opts = grid();
  const floor = (c: { x: number; y: number }) => c.x <= 6; // tiles stop at column 6
  assert.deepEqual(settle({ x: 1, y: 1 }, { x: 9, y: 1 }, opts, floor), { x: 6, y: 1 },
    'the void beyond the tiles is not a square you can drop on');
  assert.deepEqual(settle({ x: 1, y: 1 }, { x: 5, y: 1 }, opts, floor), { x: 5, y: 1 });
});

test('a squeeze cell is passable only for the creature that fits', () => {
  const crack = { narrow: new Set(['5,3']), walls: [wall(0, 3), wall(4, 10)] };
  const medium = grid({ ...crack, fitsNarrow: false });
  assert.deepEqual(settle({ x: 1, y: 3 }, { x: 8, y: 3 }, medium), { x: 4, y: 3 });
  const small = grid({ ...crack, fitsNarrow: true });
  assert.deepEqual(settle({ x: 1, y: 3 }, { x: 8, y: 3 }, small), { x: 8, y: 3 });
});

test('the reach field is a flood, bounded by radius and honest about it', () => {
  const near = reachableFrom({ x: 5, y: 5 }, grid() as never, 2);
  assert.equal(near.cells.has('7,5'), true);
  assert.equal(near.cells.has('8,5'), false);
  assert.equal(near.truncated, true, 'a square outside the radius is unknown, not unreachable');
  assert.equal(reachableFrom({ x: 5, y: 5 }, grid() as never, 14).truncated, false);
});

test('the line the walk follows is the pointer’s, one square per step', () => {
  assert.deepEqual(lineCells({ x: 0, y: 0 }, { x: 3, y: 0 }), [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }]);
  assert.deepEqual(lineCells({ x: 0, y: 0 }, { x: 2, y: 2 }), [{ x: 1, y: 1 }, { x: 2, y: 2 }]);
  assert.deepEqual(lineCells({ x: 0, y: 0 }, { x: 0, y: 0 }), []);
});

// ── the seat half: who is bounded, and where it is applied ──

/** The predicate itself, lifted out of VttPage and run against stub refs. */
function boundedPredicate(isDm: boolean, isProving: boolean): (t: { passWalls?: boolean }) => boolean {
  const start = vttScript.indexOf('function dragIsBounded');
  const src = vttScript.slice(start, vttScript.indexOf('\n}', start) + 2)
    .replace(/: MapToken/g, '').replace(/\): boolean/g, ')'); // types off, body untouched
  assert.ok(src.includes('return'), 'dragIsBounded must still be a function declaration');
  return new Function('isDm', 'isProving', `${src}; return dragIsBounded;`)(
    { value: isDm }, { value: isProving }) as (t: { passWalls?: boolean }) => boolean;
}

test('a player’s hero is bounded; a campaign DM’s free placement is not', () => {
  const player = boundedPredicate(false, false);
  assert.equal(player({}), true, 'a player dragging their own hero in a campaign VTT');
  const dm = boundedPredicate(true, false);
  assert.equal(dm({}), false, 'the DM drops monsters and props where they like — that stays free');
  const delveHost = boundedPredicate(true, true);
  assert.equal(delveHost({}), true, 'a delve host is dmUid for plumbing but PLAYS as a player');
  assert.equal(player({ passWalls: true }), false, 'phasing opts a creature out, as it does at the drop');
  assert.equal(delveHost({ passWalls: true }), false);
});

test('the same predicate the drop measures under — preview and drop cannot disagree', () => {
  assert.match(vttScript, /function dragIsBounded\(token: MapToken\): boolean \{\s*\n\s*return \(!isDm\.value \|\| isProving\.value\) && !token\.passWalls;/);
  assert.match(vttScript, /if \(\(!isDm\.value \|\| isProving\.value\) && !token\.passWalls\)/,
    'the drop’s own wall-collision branch, unchanged');
});

test('the pointer move puts the sprite on the bounded square, and the preview reads that square', () => {
  const move = vttScript.slice(vttScript.indexOf('  // Update token position in store'),
    vttScript.indexOf('// ── Measure tool'));
  assert.match(move, /const at = dragBoundCell\(token, cell\);/);
  assert.match(move, /token\.x = at\.x;\s*\n\s*token\.y = at\.y;/);
  assert.match(move, /provingDragPreview\(token, at\)/, 'the cost readout follows the square, not the pointer');
  assert.doesNotMatch(move, /token\.x = cell\.x/);
});

test('a stroke that never reached a legal square still says why', () => {
  const up = vttScript.slice(vttScript.indexOf('function onPointerUp'));
  assert.match(up, /if \(token && dragStartWorld && dragBoundStop\s*\n\s*&& token\.x === dragStartWorld\.x && token\.y === dragStartWorld\.y\)/);
  assert.match(up, /can't reach that square — a wall or blocking terrain is in the way\./);
  assert.match(up, /There is nothing out there — stay on the dungeon floor\./);
  assert.match(up, /tighter than 5 ft/);
});

test('the delve readout knows the sprite stopped, so the hint can change while the square does not', () => {
  assert.match(vttScript, /const key = `\$\{token\.id\}:\$\{cell\.x\},\$\{cell\.y\}:\$\{dragBoundStop \? 'stopped' : 'free'\}`;/);
  assert.match(vttScript, /const stopped = dragBoundStop \? ' · a wall is in the way' : '';/);
  assert.match(vttScript, /provingDragHint\.value = dragBoundStop \? 'No path — a wall or blocking terrain is in the way\.' : null;/);
});

test('the bound is reach, not budget — the engine still rules on the cost', () => {
  // Nothing in the drag path consults speed: an over-budget square is still refused at the drop, by the
  // engine, with the engine's words.
  const bound = vttScript.slice(vttScript.indexOf('const DRAG_REACH_RADIUS'),
    vttScript.indexOf('function onPointerDown'));
  assert.doesNotMatch(bound, /effectiveSpeed|moveInProgress|\.speed\b/);
  assert.match(vttScript, /suspendLoS: \(\) => dragTokenId !== null,/, '0.8.267 still holds: fog is the engine’s square');
});

// ── the stroke owns the pointer: an overlay no longer ends it ──
//
// Found while probing the bound: the canvas binds `pointerleave` to onPointerUp, and the map wears DOM
// chrome (a door's OPEN/CLOSE pill, floating panels, the action banner). A drag whose pointer crossed one
// of them left the canvas and COMMITTED there, mid-stroke, button still down. The stroke now captures the
// pointer; a stroke that ends without a pointerup snaps back instead.

/** The capture functions, lifted out of VttPage and run against stubs. */
function captureHarness() {
  const pick = (name: string): string => {
    const start = vttScript.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} must still be a function declaration`);
    return vttScript.slice(start, vttScript.indexOf('\n}', start) + 2)
      .replace(/: PointerEvent/g, '').replace(/\): void/g, ')');
  };
  const src = ['dragCaptureStart', 'dragCaptureEnd', 'onPointerLeave', 'onLostPointerCapture', 'onWindowBlur']
    .map(pick).join('\n');
  const calls: string[] = [];
  const held = new Set<number>();
  const canvas = {
    setPointerCapture: (id: number) => { calls.push(`set:${id}`); held.add(id); },
    releasePointerCapture: (id: number) => { calls.push(`release:${id}`); held.delete(id); },
    hasPointerCapture: (id: number) => held.has(id),
  };
  const api = new Function('canvasStub', 'calls', `
    let dragCapturedPointerId = null;
    let dragTokenId = null;
    const engine = { getCanvas: () => canvasStub };
    function cancelTokenDrag() { calls.push('cancelTokenDrag'); }
    function onPointerUp() { calls.push('onPointerUp'); }
    ${src}
    return {
      state: (captured, token) => { dragCapturedPointerId = captured; dragTokenId = token; },
      captured: () => dragCapturedPointerId,
      dragCaptureStart, dragCaptureEnd, onPointerLeave, onLostPointerCapture, onWindowBlur,
    };
  `)(canvas, calls);
  return { api, calls, held };
}

test('a token stroke takes the pointer, and gives it back', () => {
  const { api, calls, held } = captureHarness();
  api.dragCaptureStart({ pointerId: 7 });
  assert.equal(api.captured(), 7);
  assert.equal(held.has(7), true, 'the canvas holds the pointer: moves over the pill still reach it');
  api.dragCaptureEnd();
  assert.equal(api.captured(), null);
  assert.deepEqual(calls, ['set:7', 'release:7']);
  api.dragCaptureEnd();
  assert.deepEqual(calls, ['set:7', 'release:7'], 'releasing twice asks the canvas nothing');
});

test('leaving the canvas mid-drag no longer ends the drag', () => {
  const { api, calls } = captureHarness();
  api.state(7, 'tok-1');
  api.onPointerLeave({ pointerId: 7 });
  assert.deepEqual(calls, [], 'the pill, a floating panel, the banner: the stroke carries on');
  // Nothing captured (a measure stroke, a capture the browser refused): the old behaviour stands.
  api.state(null, null);
  api.onPointerLeave({ pointerId: 7 });
  assert.deepEqual(calls, ['onPointerUp']);
  // Captured with no drag live is not a state we make, but it must not swallow the stroke's end.
  api.state(7, null);
  api.onPointerLeave({ pointerId: 7 });
  assert.deepEqual(calls, ['onPointerUp', 'onPointerUp']);
});

test('a stroke that ends without a pointerup snaps back — it never commits', () => {
  const { api, calls } = captureHarness();
  // The window goes away with the button down.
  api.state(7, 'tok-1');
  api.onWindowBlur();
  assert.deepEqual(calls, ['cancelTokenDrag'], 'cancelTokenDrag restores the engine’s square');
  // No drag: blur is nothing to do with us.
  api.state(null, null);
  api.onWindowBlur();
  assert.deepEqual(calls, ['cancelTokenDrag']);
  // Capture lost from under a live drag (the canvas re-created, the browser taking it).
  api.state(7, 'tok-1');
  api.onLostPointerCapture();
  assert.deepEqual(calls, ['cancelTokenDrag', 'cancelTokenDrag']);
  assert.equal(api.captured(), null);
  // Our own release on the way out of onPointerUp: the drop is already being made, do not undo it.
  api.state(null, 'tok-1');
  api.onLostPointerCapture();
  assert.deepEqual(calls, ['cancelTokenDrag', 'cancelTokenDrag']);
});

test('capture starts on a token drag and nowhere else, so the door pill keeps its own taps', () => {
  const starts = [...vttScript.matchAll(/dragCaptureStart\(/g)];
  assert.equal(starts.length, 2, 'one declaration, one call site');
  const branch = vttScript.slice(vttScript.indexOf("if (canDrag && activeTool.value === 'select') {"),
    vttScript.indexOf('// No token hit'));
  assert.match(branch, /dragCaptureStart\(e\);/, 'inside the drag branch — not on every pointerdown');
  // The pill outranks tokens earlier in the same handler, and a pointerdown on the pill is a DOM element's
  // own event that never reaches the canvas at all.
  const beforeDrag = vttScript.slice(vttScript.indexOf('function onPointerDown'),
    vttScript.indexOf("if (canDrag && activeTool.value === 'select') {"));
  assert.doesNotMatch(beforeDrag, /dragCaptureStart/);
});

test('the canvas is wired for it: leave is its own handler, cancel still cancels, capture loss is watched', () => {
  assert.match(vttScript, /canvas\.addEventListener\('pointerleave', onPointerLeave\);/);
  assert.doesNotMatch(vttScript, /canvas\.addEventListener\('pointerleave', onPointerUp\);/);
  assert.match(vttScript, /canvas\.addEventListener\('pointercancel', cancelTokenDrag\);/, 'touch: a cancel is a snap back');
  assert.match(vttScript, /canvas\.addEventListener\('lostpointercapture', onLostPointerCapture\);/);
  assert.match(vttScript, /window\.addEventListener\('blur', onWindowBlur\);/);
  assert.match(vttScript, /onUnmounted\(\(\) => window\.removeEventListener\('blur', onWindowBlur\)\);/);
  // Both ends of a normal stroke give the pointer back.
  // 0.8.351 (T-TOUCH): only another finger's release (`releaseIsForeign`) returns before it — not this stroke's drop.
  assert.match(vttScript, /function onPointerUp\(_e: PointerEvent\): void \{\s*\n(?:\s*\/\/[^\n]*\n\s*if \(releaseIsForeign\([^\n]*\) return;\s*\n)?\s*clearLongPress\(\);\s*\n\s*dragCaptureEnd\(\);/);
  assert.match(vttScript, /function cancelTokenDrag\(\): void \{\s*\n\s*clearLongPress\(\);\s*\n\s*dragCaptureEnd\(\);/);
});
