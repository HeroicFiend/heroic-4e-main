/**
 * Chamfered diagonals (Map Diagonals ticket) — the detection rule must
 * cut staircase corners and ONLY staircase corners: true 90° room
 * corners keep their square, cover-granting shape.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeChamfers, cellPolygon, CUT_NW, CUT_NE, CUT_SE, CUT_SW,
} from '../../packages/client/src/engine/chamfer.js';

function tiles(cells: string[], type = 'stone'): Record<string, string> {
  return Object.fromEntries(cells.map(c => [c, type]));
}

test('1-wide 45° corridor: middle cell cut on both wall-side corners', () => {
  // (0,2) (1,1) (2,0) — a NE-running diagonal corridor.
  const cuts = computeChamfers(tiles(['0,2', '1,1', '2,0']));
  assert.equal(cuts.get('1,1'), CUT_NW | CUT_SE);
});

test('true 90° room corner stays square (cover cue preserved)', () => {
  // 3×3 room — its corner cells have empty orthogonals but the diagonal
  // continuations are empty too, so no cut.
  const room: string[] = [];
  for (let x = 1; x <= 3; x++) for (let y = 1; y <= 3; y++) room.push(`${x},${y}`);
  const cuts = computeChamfers(tiles(room));
  assert.equal(cuts.size, 0);
});

test('slant-edged room boundary: staircase cells get single cuts', () => {
  // Room fills below-right of a NE-running diagonal edge:
  // rows y=0: x>=3; y=1: x>=2; y=2: x>=1 — boundary (3,0),(2,1),(1,2).
  const cells: string[] = [];
  for (let y = 0; y <= 2; y++) for (let x = 3 - y; x <= 5; x++) cells.push(`${x},${y}`);
  const cuts = computeChamfers(tiles(cells));
  assert.equal(cuts.get('2,1'), CUT_NW);
  // Interior cells stay square.
  assert.equal(cuts.get('4,1'), undefined);
});

test('wall-band tiles chamfer as their own group', () => {
  // Diagonal band of wall tiles over a floor field: the band cells cut
  // against band neighbors, not against the floor beneath them.
  const t: Record<string, string> = {
    '0,2': 'wall:stone', '1,1': 'wall:stone', '2,0': 'wall:stone',
    // floor filling around — must not merge with the wall group
    '0,1': 'stone', '1,0': 'stone', '1,2': 'stone', '2,1': 'stone',
  };
  const cuts = computeChamfers(t);
  assert.equal(cuts.get('1,1'), CUT_NW | CUT_SE);
});

test('cellPolygon: NW cut replaces the corner with a midpoint diagonal', () => {
  const pts = cellPolygon(0, 0, 64, CUT_NW);
  // First two points are the cut edge: left-mid (0,32) → top-mid (32,0).
  assert.deepEqual(pts.slice(0, 4), [0, 32, 32, 0]);
  // Remaining corners stay square.
  assert.deepEqual(pts.slice(4), [64, 0, 64, 64, 0, 64]);
});

test('cellPolygon: no cuts = plain square', () => {
  assert.deepEqual(cellPolygon(2, 3, 10, 0), [20, 30, 30, 30, 30, 40, 20, 40]);
});

test('opposite diagonal (NW-running) corridor cuts NE and SW', () => {
  // (0,0) (1,1) (2,2) — a SE-running diagonal.
  const cuts = computeChamfers(tiles(['0,0', '1,1', '2,2']));
  assert.equal(cuts.get('1,1'), CUT_NE | CUT_SW);
});
