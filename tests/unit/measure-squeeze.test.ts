/**
 * Squeeze cells (Map Diagonals ticket: sub-5ft spaces) — path math:
 * blocked for creatures that don't fit, difficult for those that do.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measurePath, terrainSets } from '../../packages/client/src/engine/measurePath.js';

// 5x1 corridor with a squeeze in the middle: S . # . E  (# = squeeze at 2,0)
const base = {
  width: 5, height: 1,
  blocked: new Set<string>(), difficult: new Set<string>(),
  narrow: new Set(['2,0']),
  diag15: false,
};

test('medium creature: squeeze blocks the only path', () => {
  const res = measurePath({ x: 0, y: 0 }, { x: 4, y: 0 }, { ...base, fitsNarrow: false });
  assert.equal(res.blocked, true);
});

test('small creature: passes, but the squeeze costs extra (difficult)', () => {
  const res = measurePath({ x: 0, y: 0 }, { x: 4, y: 0 }, { ...base, fitsNarrow: true });
  assert.equal(res.blocked, false);
  assert.equal(res.total, 5, 'four steps + 1 squeeze surcharge');
});

test('medium creature routes AROUND a squeeze when a detour exists', () => {
  // 3x3 open field, squeeze at the center — detour exists.
  const opts = {
    width: 3, height: 3,
    blocked: new Set<string>(), difficult: new Set<string>(),
    narrow: new Set(['1,1']), fitsNarrow: false,
    diag15: false,
  };
  const res = measurePath({ x: 0, y: 1 }, { x: 2, y: 1 }, opts);
  assert.equal(res.blocked, false);
  assert.ok(res.path.every(s => `${s.x},${s.y}` !== '1,1'), 'path avoids the crack');
});

test('squeeze destination itself is blocked for non-fitting creatures', () => {
  const res = measurePath({ x: 0, y: 0 }, { x: 2, y: 0 }, { ...base, fitsNarrow: false });
  assert.equal(res.blocked, true);
});

test('terrainSets classifies squeeze markers', () => {
  const { blocked, difficult, narrow } = terrainSets([
    { cell: '1,1', type: 'blocking' },
    { cell: '2,2', type: 'difficult' },
    { cell: '3,3', type: 'squeeze' },
  ]);
  assert.ok(blocked.has('1,1') && difficult.has('2,2') && narrow.has('3,3'));
  assert.ok(!blocked.has('3,3'), 'squeeze is its own class, not blocking');
});

// 0.8.303 (ahxDcAe8U6DfvqrRtyws): a walk straight along a corridor came out as a dog-leg —
// every same-length route ties on cost and the first-pushed neighbour (a diagonal) won the tie.
test('ties go to the straightest path: a horizontal walk is a straight line', () => {
  const opts = { width: 8, height: 5, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  const res = measurePath({ x: 1, y: 2 }, { x: 6, y: 2 }, opts);
  assert.equal(res.blocked, false);
  assert.equal(res.total, 5);
  assert.deepEqual(res.path.map(p => `${p.x},${p.y}`), ['2,2', '3,2', '4,2', '5,2', '6,2']);
  const back = measurePath({ x: 6, y: 2 }, { x: 1, y: 2 }, opts);
  assert.deepEqual(back.path.map(p => `${p.x},${p.y}`), ['5,2', '4,2', '3,2', '2,2', '1,2']);
  const down = measurePath({ x: 3, y: 0 }, { x: 3, y: 4 }, opts);
  assert.deepEqual(down.path.map(p => `${p.x},${p.y}`), ['3,1', '3,2', '3,3', '3,4']);
  // A true diagonal stays a diagonal (one bend at most is never needed).
  const diag = measurePath({ x: 0, y: 0 }, { x: 3, y: 3 }, opts);
  assert.deepEqual(diag.path.map(p => `${p.x},${p.y}`), ['1,1', '2,2', '3,3']);
  // A knight's-move destination: one straight run and one diagonal run, never a zigzag.
  const bent = measurePath({ x: 0, y: 0 }, { x: 4, y: 2 }, opts);
  assert.equal(bent.total, 4);
  const dirs = bent.path.map((p, i) => { const q = i ? bent.path[i - 1] : { x: 0, y: 0 }; return `${p.x - q.x},${p.y - q.y}`; });
  let bends = 0; for (let i = 1; i < dirs.length; i++) if (dirs[i] !== dirs[i - 1]) bends++;
  assert.equal(bends, 1, JSON.stringify(bent.path));
});

// 0.8.314 (ZLQOtpmB4se7ja5rc4aS): the turn tie-break cannot separate two routes that each bend
// once, so a drag from the top-left of a small room to a door on the right wall overshot the door's row and
// came back up. Ties now go to the MONOTONE route first (no step that grows the gap on either axis).
test('ties go to the monotone path: no overshoot-and-return in a small room', () => {
  // 5x4 room, token at the top-left, door on the right wall two rows down.
  const room = { width: 5, height: 4, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  const monotone = (from: { x: number; y: number }, to: { x: number; y: number }, path: Array<{ x: number; y: number }>) => {
    let cx = from.x, cy = from.y;
    for (const s of path) {
      assert.ok(Math.abs(to.x - s.x) <= Math.abs(to.x - cx), `step to ${s.x},${s.y} moved away on x`);
      assert.ok(Math.abs(to.y - s.y) <= Math.abs(to.y - cy), `step to ${s.x},${s.y} moved away on y`);
      cx = s.x; cy = s.y;
    }
  };
  const cases: Array<[{ x: number; y: number }, { x: number; y: number }, string[]]> = [
    [{ x: 0, y: 0 }, { x: 4, y: 2 }, ['1,1', '2,2', '3,2', '4,2']],   // the reported drag
    [{ x: 4, y: 0 }, { x: 0, y: 2 }, ['3,1', '2,2', '1,2', '0,2']],   // mirrored left/right
    [{ x: 0, y: 3 }, { x: 4, y: 1 }, ['1,2', '2,1', '3,1', '4,1']],   // mirrored top/bottom
    [{ x: 4, y: 3 }, { x: 0, y: 1 }, ['3,2', '2,1', '1,1', '0,1']],   // both
  ];
  for (const [from, to, want] of cases) {
    const res = measurePath(from, to, room);
    assert.equal(res.blocked, false);
    assert.equal(res.total, 4);
    monotone(from, to, res.path);
    assert.deepEqual(res.path.map(p => `${p.x},${p.y}`), want, `${from.x},${from.y} -> ${to.x},${to.y}`);
  }
  // Tall-and-narrow: the same shape with the long axis vertical.
  const tall = { width: 4, height: 5, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  const up = measurePath({ x: 0, y: 0 }, { x: 2, y: 4 }, tall);
  monotone({ x: 0, y: 0 }, { x: 2, y: 4 }, up.path);
  assert.deepEqual(up.path.map(p => `${p.x},${p.y}`), ['1,1', '2,2', '2,3', '2,4']);
  // 0.8.303's corridor case still comes out straight.
  const corridor = { width: 8, height: 5, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  const straight = measurePath({ x: 1, y: 2 }, { x: 6, y: 2 }, corridor);
  assert.deepEqual(straight.path.map(p => `${p.x},${p.y}`), ['2,2', '3,2', '4,2', '5,2', '6,2']);
  // And a route that MUST detour (a wall of blocking cells) still finds its way round.
  const around = measurePath({ x: 0, y: 2 }, { x: 4, y: 2 }, {
    ...corridor, blocked: new Set(['2,1', '2,2', '2,3']),
  });
  assert.equal(around.blocked, false);
  assert.ok(around.path.every(s => !['2,1', '2,2', '2,3'].includes(`${s.x},${s.y}`)));
});
