/**
 * 0.8.354 (fOfPtIzfh1Vo3LxXHxUz — "Rogue Deft Strike doesn't have an option for the rogue to not move."):
 * the move window's banner always offers Stay put when the mover's own square is a legal answer.
 *
 * RECORD (#242): Deft Strike ("Special: You can move 2 squares before the attack") opened a
 * moveDestination window for Han Solo at (25,13) with 20 candidates, row by row from (23,11); his own square was the
 * thirteenth. The banner listed the first six — no Stay put — and "Engine picks". At #416 (he stood at (24,13)) the player
 * pressed Engine picks: the engine walked him to (23,12), and the attack on a goblin out of reach became a thrown one.
 *
 * Run: node --import tsx --test tests/unit/r354-stay-put-banner.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveDestinationBanner } from '../../packages/client/src/components/proving/engineUi.js';
import type { Decision } from '@heroic4e/shared/combat/types.js';

type MoveDecision = Extract<Decision, { kind: 'moveDestination' }>;
const grid = (xs: number[], ys: number[]) => ys.flatMap(y => xs.map(x => ({ x, y })));
const window1: MoveDecision = {
  id: 'dc-8', kind: 'moveDestination', forId: 'han', moverId: 'han', mode: 'move', squares: 2, reason: 'Deft Strike',
  candidates: grid([23, 24, 25, 26, 27], [11, 12, 13, 14]), defaultChoice: 'engine', pending: {} as MoveDecision['pending'],
};

test('the record\'s first window (20 squares, his own the thirteenth): Stay put is the first button', () => {
  const b = moveDestinationBanner(window1, { x: 25, y: 13 });
  assert.equal(b.options[0].label, 'Stay put');
  assert.equal(b.options[0].key, '25,13', 'it answers with his own square');
  const squares = b.options.filter(o => /^\d+,\d+$/.test(o.key));
  assert.equal(squares.length, 6, 'six square buttons still: his own and five others');
  assert.deepEqual(squares.slice(1).map(o => o.key), ['23,11', '24,11', '25,11', '26,11', '27,11']);
  assert.equal(b.options.at(-1)!.key, 'engine');
  assert.match(b.sub, /stay put/);
  assert.match(b.title, /^Deft Strike: move up to 2 squares/);
});

test('the second window (14 squares, his own the eighth) too', () => {
  const cands = [[23, 11], [24, 11], [25, 11], [26, 11], [23, 12], [24, 12], [26, 12], [24, 13], [25, 13], [26, 13], [23, 14], [24, 14], [25, 14], [26, 14]].map(([x, y]) => ({ x, y }));
  const b = moveDestinationBanner({ ...window1, id: 'dc-o', candidates: cands }, { x: 24, y: 13 });
  assert.equal(b.options[0].label, 'Stay put');
  assert.equal(b.options[0].key, '24,13');
});

test('a window whose squares do not include the mover\'s own offers no Stay put (the move is not optional there)', () => {
  const b = moveDestinationBanner({ ...window1, candidates: window1.candidates.filter(c => !(c.x === 25 && c.y === 13)) }, { x: 25, y: 13 });
  assert.ok(!b.options.some(o => o.label === 'Stay put'));
  assert.equal(b.options.filter(o => /^\d+,\d+$/.test(o.key)).length, 6);
  assert.doesNotMatch(b.sub, /stay put/);
});

test('a teleport keeps its short banner: Stay put (when legal) and Engine picks', () => {
  const b = moveDestinationBanner({ ...window1, mode: 'teleport' }, { x: 25, y: 13 });
  assert.deepEqual(b.options.map(o => o.label), ['Stay put', 'Engine picks']);
});
