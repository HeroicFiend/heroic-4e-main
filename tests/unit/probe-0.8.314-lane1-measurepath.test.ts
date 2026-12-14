/**
 * Lane 1 probe — 0.8.314's measurePath tie-break (`detour`/`turns`/`diags`), attacking claims 1(a)-(e) of the
 * lane brief. Cross-checks the shipped tie-break against an independent reference search (plain BFS over
 * Chebyshev-cost moves) so the probe cannot share a bug with the code under test.
 *
 * Run: node --import tsx --test tests/unit/probe-0.8.314-lane1-measurepath.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measurePath } from '../../packages/client/src/engine/measurePath.js';

type P = { x: number; y: number };

/** Reference optimal COST (not path) on an open WxH grid: chess-king metric with blocked cells, via plain
 *  BFS layered by Chebyshev-esque cost — independent of measurePath's own A* and its tie-break entirely. */
function referenceCost(start: P, end: P, width: number, height: number, blocked: Set<string>): number {
  if (start.x === end.x && start.y === end.y) return 0;
  const dist = new Map<string, number>();
  const k = (p: P) => `${p.x},${p.y}`;
  dist.set(k(start), 0);
  let frontier: P[] = [start];
  while (frontier.length) {
    const next: P[] = [];
    for (const cur of frontier) {
      const cg = dist.get(k(cur))!;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const kk = `${nx},${ny}`;
        if (blocked.has(kk)) continue;
        const ng = cg + 1; // every move (diagonal or straight) costs 1 without the 1-2-1 rule
        if (dist.has(kk) && dist.get(kk)! <= ng) continue;
        dist.set(kk, ng);
        next.push({ x: nx, y: ny });
      }
    }
    frontier = next;
  }
  return dist.get(k(end)) ?? Infinity;
}

test('1(a) the reported 5x4 case and its four mirrors cost 4, matching an independent BFS', () => {
  const opts = { width: 5, height: 4, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  const cases: Array<[P, P]> = [
    [{ x: 0, y: 0 }, { x: 4, y: 2 }],
    [{ x: 4, y: 0 }, { x: 0, y: 2 }],
    [{ x: 0, y: 3 }, { x: 4, y: 1 }],
    [{ x: 4, y: 3 }, { x: 0, y: 1 }],
  ];
  for (const [from, to] of cases) {
    const res = measurePath(from, to, opts);
    const ref = referenceCost(from, to, opts.width, opts.height, opts.blocked);
    assert.equal(res.total, ref, `${from.x},${from.y} -> ${to.x},${to.y}`);
  }
});

test('1(b) a goal directly 4 squares to the right is a straight line, no diagonal wobble', () => {
  const opts = { width: 8, height: 3, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  const res = measurePath({ x: 1, y: 1 }, { x: 5, y: 1 }, opts);
  assert.equal(res.total, 4);
  assert.deepEqual(res.path.map(p => `${p.x},${p.y}`), ['2,1', '3,1', '4,1', '5,1']);
  assert.ok(res.path.every(p => p.y === 1), 'never leaves the row');
});

test('1(c) a knight-offset goal (2,1) takes one diagonal then one straight step, diagonal FIRST', () => {
  const opts = { width: 6, height: 6, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  const res = measurePath({ x: 0, y: 0 }, { x: 2, y: 1 }, opts);
  assert.equal(res.total, 2);
  assert.deepEqual(res.path.map(p => `${p.x},${p.y}`), ['1,1', '2,1'], 'diagonal to (1,1), then straight to (2,1)');
  // Mirror it in all four quadrants to make sure "diagonal first" isn't an accident of one sign combination.
  const mirrors: Array<[P, P, string[]]> = [
    [{ x: 5, y: 0 }, { x: 3, y: 1 }, ['4,1', '3,1']],
    [{ x: 0, y: 5 }, { x: 2, y: 4 }, ['1,4', '2,4']],
    [{ x: 5, y: 5 }, { x: 3, y: 4 }, ['4,4', '3,4']],
  ];
  for (const [from, to, want] of mirrors) {
    const r = measurePath(from, to, opts);
    assert.deepEqual(r.path.map(p => `${p.x},${p.y}`), want, `${from.x},${from.y} -> ${to.x},${to.y}`);
  }
});

test('1(d) a wall forcing a detour still finds the path, at the correct detour cost', () => {
  // A blocking column spans most of the height between start and goal, leaving a gap at y=0; the path must
  // detour up and around rather than walking straight through.
  const opts = {
    width: 7, height: 5, difficult: new Set<string>(), diag15: false, fitsNarrow: true,
    blocked: new Set(['3,1', '3,2', '3,3', '3,4']),
  };
  const res = measurePath({ x: 0, y: 2 }, { x: 6, y: 2 }, opts);
  assert.equal(res.blocked, false);
  assert.ok(res.path.every(s => !opts.blocked.has(`${s.x},${s.y}`)), 'never steps onto a blocked cell');
  const ref = referenceCost({ x: 0, y: 2 }, { x: 6, y: 2 }, opts.width, opts.height, opts.blocked);
  assert.equal(res.total, ref);
});

test('1(e) the tie-break never changes the COST: 50 random pairs on an open 20x20 grid match a plain BFS', () => {
  const opts = { width: 20, height: 20, blocked: new Set<string>(), difficult: new Set<string>(), diag15: false, fitsNarrow: true };
  // Deterministic PRNG so a failure is reproducible without a seed table.
  let s = 0x2f6e2b1;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s |= 0; return (s >>> 0) / 4294967296; };
  let mismatches = 0;
  for (let i = 0; i < 50; i++) {
    const from = { x: Math.floor(rnd() * 20), y: Math.floor(rnd() * 20) };
    const to = { x: Math.floor(rnd() * 20), y: Math.floor(rnd() * 20) };
    if (from.x === to.x && from.y === to.y) continue;
    const res = measurePath(from, to, opts);
    const ref = referenceCost(from, to, opts.width, opts.height, opts.blocked);
    if (res.total !== ref) mismatches++;
    assert.equal(res.total, ref, `pair ${i}: ${from.x},${from.y} -> ${to.x},${to.y}: got ${res.total}, BFS says ${ref}`);
  }
  assert.equal(mismatches, 0);
});

test('1(e-cont) the 1-2-1 diagonal-cost house rule: tie-break does not change cost vs. a reference 1-2-1 BFS', () => {
  // Reference cost under diag15: parity-aware BFS (same rule the engine implements, independent code path).
  function referenceCost121(start: P, end: P, width: number, height: number): number {
    const distByParity = new Map<string, number>();
    const k = (p: P, par: number) => `${p.x},${p.y},${par}`;
    distByParity.set(k(start, 0), 0);
    let frontier: Array<P & { parity: number }> = [{ ...start, parity: 0 }];
    let best = Infinity;
    while (frontier.length) {
      const next: Array<P & { parity: number }> = [];
      for (const cur of frontier) {
        const cg = distByParity.get(k(cur, cur.parity))!;
        if (cur.x === end.x && cur.y === end.y) { best = Math.min(best, cg); continue; }
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cur.x + dx, ny = cur.y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const isDiag = dx !== 0 && dy !== 0;
          let step = 1, parity = cur.parity;
          if (isDiag) { parity = 1 - cur.parity; step = parity === 0 ? 2 : 1; }
          const ng = cg + step;
          const kk = k({ x: nx, y: ny }, parity);
          if (distByParity.has(kk) && distByParity.get(kk)! <= ng) continue;
          distByParity.set(kk, ng);
          next.push({ x: nx, y: ny, parity });
        }
      }
      frontier = next;
    }
    return best;
  }
  const opts = { width: 12, height: 12, blocked: new Set<string>(), difficult: new Set<string>(), diag15: true, fitsNarrow: true };
  let s = 0x9e3779b9;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s |= 0; return (s >>> 0) / 4294967296; };
  for (let i = 0; i < 30; i++) {
    const from = { x: Math.floor(rnd() * 12), y: Math.floor(rnd() * 12) };
    const to = { x: Math.floor(rnd() * 12), y: Math.floor(rnd() * 12) };
    if (from.x === to.x && from.y === to.y) continue;
    const res = measurePath(from, to, opts);
    const ref = referenceCost121(from, to, opts.width, opts.height);
    assert.equal(res.total, ref, `pair ${i} (diag15): ${from.x},${from.y} -> ${to.x},${to.y}: got ${res.total}, ref ${ref}`);
  }
});
