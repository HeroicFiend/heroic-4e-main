import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inTapOrder, pickRuleMarks } from '../../packages/client/src/utils/targetPickRules.ts';

/**
 * 0.8.353 (lane U-VERIFY-DELVE, T-TARGET's "not driven in a browser" line). In a live delve with Split the Tree ("Two
 * creatures within 3 squares of each other") the seat tapped A, B, then a third creature C: the "takes 2 targets" mark
 * landed on B (an earlier pick) and C's card read as fine, because the Targets model handed `pickRuleMarks` the picks in
 * the MAP's token order, not the order they were tapped. The model now reads the selection's own (tap) order.
 */

const creatures = [
  { id: 'a', name: 'A', pos: { x: 5, y: 5, elev: 0 }, sizeCells: 1 },
  { id: 'b', name: 'B', pos: { x: 7, y: 5, elev: 0 }, sizeCells: 1 },
  { id: 'c', name: 'C', pos: { x: 12, y: 9, elev: 0 }, sizeCells: 1 },
];
const SPLIT = { count: 'two', filter: 'creature', mutual: { within: 3 } };

test('inTapOrder: the selection order wins; ids it does not list keep their place after it', () => {
  assert.deepEqual(inTapOrder(['c', 'a', 'b'], ['a', 'b', 'c']), ['a', 'b', 'c']);
  assert.deepEqual(inTapOrder(['c', 'x', 'a'], ['a', 'c']), ['a', 'c', 'x']);
  assert.deepEqual(inTapOrder([], ['a']), []);
});

test('a third pick is the one marked, whatever the map\'s token order', () => {
  const tokenOrder = ['c', 'b', 'a']; // the map lists the third pick first
  const tapped = ['a', 'b', 'c'];
  const marks = pickRuleMarks(inTapOrder(tokenOrder, tapped), creatures as never, SPLIT as never, 'Split the Tree');
  assert.deepEqual(Object.keys(marks), ['c'], JSON.stringify(marks));
  assert.match(marks.c, /takes 2 targets/);
  // In token order (the old read) the mark fell on an earlier pick.
  const old = pickRuleMarks(tokenOrder, creatures as never, SPLIT as never, 'Split the Tree');
  assert.ok(!old.c && Object.keys(old).length > 0, `the token order marked earlier picks instead: ${JSON.stringify(old)}`);
});

test('the far pick is the one marked: A then C (7 squares apart) marks C', () => {
  const marks = pickRuleMarks(inTapOrder(['c', 'a'], ['a', 'c']), creatures as never, SPLIT as never, 'Split the Tree');
  assert.deepEqual(Object.keys(marks), ['c']);
  assert.match(marks.c, /within 3 squares/);
});

test('VttPage: the Targets model reads the picks in tap order', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /const selected = inTapOrder\(effectsTokens\.value\.map\(t => t\.id\), \[\.\.\.selectedTokenIds\.value\]\)/);
});
