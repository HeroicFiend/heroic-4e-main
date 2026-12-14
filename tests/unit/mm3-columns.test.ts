/**
 * 0.8.319 (4e Discord): the two-column MM3 stat block failed to print from Safari. WebKit balances CSS
 * columns over the whole block and then cuts them at each page edge, so where the browser can't carry CSS columns
 * across pages the block prints as two explicit column boxes. These are the numbers that fill the boxes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MM3_GAP_LINES, itemLines, needsExplicitPrintColumns, setExplicitPrintColumns, splitIndex, splitSections, textLines, wholeSections } from '../../packages/client/src/utils/mm3Columns.ts';

test('a run of text is at least one line, and nothing is none', () => {
  assert.equal(textLines('', 60), 0);
  assert.equal(textLines('   ', 60), 0);
  assert.equal(textLines(null, 60), 0);
  assert.equal(textLines('Trance', 60), 1);
  assert.equal(textLines('x'.repeat(60), 60), 1);
  assert.equal(textLines('x'.repeat(61), 60), 2);
  assert.equal(textLines('x'.repeat(10), 0), 10, 'a nonsense width still counts lines');
});

test("an item is its heading, its indented lines and the gap under it", () => {
  // 60 characters: one heading line; the same 60 on an indented line (58 a line) take two.
  const sixty = 'x'.repeat(60);
  assert.equal(itemLines(sixty, [], 60), 1 + MM3_GAP_LINES);
  assert.equal(itemLines('Shadow Step', [sixty, null, 'Effect: You teleport 3 squares.'], 60), 1 + 2 + 0 + 1 + MM3_GAP_LINES);
});

test('the split makes the taller column as short as it can be, in reading order', () => {
  assert.equal(splitIndex([]), 0);
  assert.equal(splitIndex([5]), 1, 'one item stays on the left');
  assert.equal(splitIndex([1, 1]), 1);
  assert.equal(splitIndex([1, 1, 1, 1]), 2);
  assert.equal(splitIndex([10, 1, 1, 1]), 1, 'one tall power alone on the left');
  assert.equal(splitIndex([1, 1, 1, 10]), 3, 'one tall power alone on the right');
  // Taller column 3 either way (1 | 2+1, or 1+2 | 1): the tie goes left, the way CSS columns balance.
  assert.equal(splitIndex([1, 2, 1]), 2);
  // Lines that don't print weigh nothing and don't move the split.
  assert.equal(splitIndex([0, 0, 0]), 3, 'nothing prints: everything stays in the left box');
  assert.equal(splitIndex([2, 0, 0, 2]), 3);
  assert.equal(splitIndex([2, Number.NaN, -4, 2]), 3, 'a bad weight counts as nothing');
});

test('sections split into two columns keep their order; a cut band carries on without a second title', () => {
  // Traits [1,1,1], Standard [4,4], Move [1]: 12 lines, the best split is after the first Standard power (7 | 5).
  const [left, right] = splitSections([[1, 1, 1], [4, 4], [1]]);
  assert.deepEqual(left, [
    { section: 0, start: 0, end: 3, head: true, cut: false },
    { section: 1, start: 0, end: 1, head: true, cut: true },
  ]);
  assert.deepEqual(right, [
    { section: 1, start: 1, end: 2, head: false, cut: false },
    { section: 2, start: 0, end: 1, head: true, cut: false },
  ]);
});

test('a split on a band boundary opens the right column with that band and its title', () => {
  const [left, right] = splitSections([[2, 2], [2, 2]]);
  assert.deepEqual(left, [{ section: 0, start: 0, end: 2, head: true, cut: false }]);
  assert.deepEqual(right, [{ section: 1, start: 0, end: 2, head: true, cut: false }]);
});

test('every item lands in exactly one column, in order, for any weights', () => {
  const shapes = [[[3]], [[1, 9, 1]], [[5], [0, 0], [1, 1, 1, 1]], [[2, 7], [1], [8, 1, 1], [3]], [[0], [0, 0]]];
  for (const w of shapes) {
    const [left, right] = splitSections(w);
    const seen: string[] = [];
    for (const p of [...left, ...right]) for (let i = p.start; i < p.end; i++) seen.push(`${p.section}:${i}`);
    const want = w.flatMap((items, s) => items.map((_, i) => `${s}:${i}`));
    assert.deepEqual(seen, want, JSON.stringify(w));
    // Only the last part on the left can be cut, and only the first on the right can lack its title.
    assert.ok(left.slice(0, -1).every(p => !p.cut), JSON.stringify(w));
    assert.ok(right.slice(1).every(p => p.head), JSON.stringify(w));
  }
});

test('one column: every section whole, each with its title', () => {
  assert.deepEqual(wholeSections([3, 0, 2]), [
    { section: 0, start: 0, end: 3, head: true, cut: false },
    { section: 1, start: 0, end: 0, head: true, cut: false },
    { section: 2, start: 0, end: 2, head: true, cut: false },
  ]);
});

test('without a page to test in, the block keeps CSS columns; the hook forces either way', () => {
  assert.equal(needsExplicitPrintColumns(), false, 'no DOM (server, tests): nothing to print');
  setExplicitPrintColumns(true);
  assert.equal(needsExplicitPrintColumns(), true);
  setExplicitPrintColumns(false);
  assert.equal(needsExplicitPrintColumns(), false);
  setExplicitPrintColumns(null);
});
