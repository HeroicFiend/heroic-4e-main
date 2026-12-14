/**
 * 0.8.357 (P1) — token names in a tight group do not run into each other (engine/nameplateLayout.ts).
 *
 * Run: node --import tsx --test tests/unit/u2-nameplate-layout.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { choosePlateSpot, plateRect, plateSpots, type Rect } from '../../packages/client/src/engine/nameplateLayout.js';
import { overflows } from '../../packages/client/src/directives/overflowFlag.js';

const CELL = 64, LINE = 15;
const body = (col: number, row: number): Rect => ({ x1: col * CELL, x2: col * CELL + CELL, y1: row * CELL, y2: row * CELL + CELL });
const touch = (a: Rect, b: Rect): boolean => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;

/** Lay the names of a group out the way the engine does: in order, each avoiding every body and every name before it. */
function layout(tokens: Array<{ col: number; row: number; width: number }>): Rect[] {
  const bodies = tokens.map(t => body(t.col, t.row));
  const plates: Rect[] = [];
  for (const t of tokens) {
    const spots = plateSpots({ left: t.col * CELL, top: t.row * CELL, size: CELL }, t.width, LINE);
    plates.push(plateRect(choosePlateSpot(spots, t.width, LINE, bodies.concat(plates)), t.width, LINE));
  }
  return plates;
}

describe('token names: a place for each', () => {
  it('a token alone keeps its name on its top edge, centred', () => {
    const [p] = layout([{ col: 3, row: 3, width: 90 }]);
    assert.deepEqual(p, { x1: 3 * CELL + 32 - 45, x2: 3 * CELL + 32 + 45, y1: 3 * CELL - 2 - LINE + 1, y2: 3 * CELL - 2 });
  });

  it('four heroes in a plus, names wider than a square: no name over another, none over a neighbour\'s token', () => {
    // top, middle-left, middle-right, bottom — the QA fixture's party, where two names were drawn on one line.
    const tokens = [{ col: 5, row: 4, width: 92 }, { col: 5, row: 5, width: 88 }, { col: 6, row: 5, width: 96 }, { col: 5, row: 6, width: 84 }];
    const plates = layout(tokens);
    const bodies = tokens.map(t => body(t.col, t.row));
    for (let i = 0; i < plates.length; i++) {
      for (let j = i + 1; j < plates.length; j++) assert.equal(touch(plates[i], plates[j]), false, `names ${i} and ${j} overlap`);
      for (let j = 0; j < bodies.length; j++) assert.equal(touch(plates[i], bodies[j]), false, `name ${i} lies on token ${j}`);
    }
  });

  it('with no clear place at all, the name goes where it covers least — not just where it started', () => {
    const spots = plateSpots({ left: 0, top: 0, size: CELL }, 80, LINE);
    // Every place is covered by a wall of obstacles, except that the right side is covered only by a sliver.
    const everywhere: Rect = { x1: -500, x2: 64 + 4 + 2, y1: -500, y2: 500 };
    const chosen = choosePlateSpot(spots, 80, LINE, [everywhere]);
    assert.deepEqual(chosen, spots[5], 'the right side: 2px of it is covered, the rest is clear');
    assert.notDeepEqual(chosen, spots[0]);
  });
});

describe('v-overflow-flag: when a row counts as cut', () => {
  it('content wider than its box by more than a pixel of rounding', () => {
    assert.equal(overflows(454, 390), true);
    assert.equal(overflows(390, 390), false);
    assert.equal(overflows(391, 390), false, 'a rounding pixel is not an overflow');
    assert.equal(overflows(392, 390), true);
  });
});
