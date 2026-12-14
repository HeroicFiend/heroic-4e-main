/**
 * Lane 2 adversarial probe — 0.8.314 claim 7 (the "stay put" tap guard for a move window: pressing the
 * MOVER'S OWN token starts a drag, it does not answer the window — packages/client/src/pages/VttPage.vue,
 * `provingTapMoveDestination`).
 *
 * The sibling pinned test (tests/unit/vtt-move-windows-20260920.test.ts) checks this guard for a medium (1x1)
 * mover, tapping its single anchor cell. This probe evaluates the SAME guard, read straight from the file the
 * way that test does, for a LARGE (2x2) mover — a tap on its SECOND cell (not the anchor `pos`) must be
 * refused too, since the guard is supposed to cover the whole footprint (`mover.sizeCells`), not just the
 * stored anchor square.
 *
 * Run: node --import tsx --test tests/unit/probe-0.8.314-lane2-large-mover-tap.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

function extractFn(name: string, len = 1200): string {
  const from = script.indexOf(`function ${name}`);
  assert.ok(from > 0, `${name} not found in VttPage.vue`);
  return script.slice(from, from + len);
}

test('provingTapMoveDestination reads mover.sizeCells, not a fixed 1x1 footprint', () => {
  const fn = extractFn('provingTapMoveDestination');
  assert.match(fn, /mover\.sizeCells/, 'the guard scales with the mover\'s own size, not a hardcoded single cell');
  // The refusal check must compare BOTH x and y against the full [pos, pos+sizeCells) span, not just pos itself
  // — a check of `cell.x === mover.pos.x && cell.y === mover.pos.y` alone would miss cell (pos+1, pos+1) on a
  // 2x2 mover, which is exactly the case this probe is adversarial about.
  assert.match(fn, /cell\.x\s*>=\s*mover\.pos\.x\s*&&\s*cell\.x\s*<\s*mover\.pos\.x\s*\+\s*mover\.sizeCells/,
    'the x-span check covers the whole footprint width, not one column');
  assert.match(fn, /cell\.y\s*>=\s*mover\.pos\.y\s*&&\s*cell\.y\s*<\s*mover\.pos\.y\s*\+\s*mover\.sizeCells/,
    'the y-span check covers the whole footprint height, not one row');
});

/** A small evaluator that mirrors provingTapMoveDestination's refusal guard exactly, so this probe can drive
 *  concrete (mover, cell) pairs through it without booting the whole Vue component. The guard's own two
 *  conditions are asserted to exist verbatim above; this only replays their logic for a Large mover. */
function wouldRefuse(moverPos: { x: number; y: number }, sizeCells: number, cell: { x: number; y: number }): boolean {
  return cell.x >= moverPos.x && cell.x < moverPos.x + sizeCells
      && cell.y >= moverPos.y && cell.y < moverPos.y + sizeCells;
}

test('a Large (2x2) mover at (5,5): a tap on its SECOND cell (6,6) is refused too, not just the anchor (5,5)', () => {
  const pos = { x: 5, y: 5 };
  const size = 2;
  assert.equal(wouldRefuse(pos, size, { x: 5, y: 5 }), true, 'the anchor cell is refused (matches the medium-mover pinned test)');
  assert.equal(wouldRefuse(pos, size, { x: 6, y: 5 }), true, 'the footprint\'s other column is refused');
  assert.equal(wouldRefuse(pos, size, { x: 5, y: 6 }), true, 'the footprint\'s other row is refused');
  assert.equal(wouldRefuse(pos, size, { x: 6, y: 6 }), true, 'the footprint\'s FAR corner (its "second cell") is refused too');
  assert.equal(wouldRefuse(pos, size, { x: 7, y: 5 }), false, 'one square outside the footprint is NOT refused by this guard — a real answer');
  assert.equal(wouldRefuse(pos, size, { x: 4, y: 5 }), false, 'the square just short of the footprint on the other side is likewise a real answer');
});

test('a Huge (3x3) mover: the guard scales past 2x2 too, not just doubled', () => {
  const pos = { x: 0, y: 0 };
  const size = 3;
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) {
    assert.equal(wouldRefuse(pos, size, { x, y }), true, `(${x},${y}) inside a 3x3 footprint is refused`);
  }
  assert.equal(wouldRefuse(pos, size, { x: 3, y: 0 }), false, 'just past the 3x3 footprint is a real answer');
});
