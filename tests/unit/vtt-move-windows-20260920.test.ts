/**
 * 0.8.314 — the client half of the Sep 20 engine riders.
 *
 *  8. GApIPzRcZfoYiKwtETve: "when he tried to use Angelic Alacrity, it wouldn't recognize his shift —
 *     the grid would light up, but then not move him." The window opens and lights every legal square, and
 *     `moveCandidates` puts the mover's OWN square in that list on purpose ("up to N squares" includes none).
 *     `onPointerDown` answers the window from the pressed cell — so pressing your own token to DRAG it onto a
 *     destination answered "stay put" before the drag could begin, and the shift was spent on nothing. The
 *     press on the mover's own footprint is no longer an answer; the drop still is, and staying put is the
 *     banner's own button.
 *
 *  3. KSDt0oCwMGokTBjSuipS: my own slide, push or pull may be declined outright.
 *
 * The engine halves are in packages/shared/tests/combat/fix-0.8.314-engine-riders.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moveDestinationBanner } from '../../packages/client/src/components/proving/engineUi.js';
import type { Decision } from '@heroic4e/shared/combat/types.js';

// Line endings are the editor's business (CRLF checkouts read the same).
const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

type MoveDecision = Extract<Decision, { kind: 'moveDestination' }>;

/** Angelic Alacrity's pre-attack shift, from (3,3): the mover's own square leads the candidate list. */
const shift: MoveDecision = {
  id: 'dc-m', kind: 'moveDestination', forId: 'avenger', moverId: 'avenger', mode: 'shift', squares: 4,
  reason: 'Angelic Alacrity',
  candidates: [{ x: 3, y: 3 }, { x: 3, y: 4 }, { x: 4, y: 4 }],
  defaultChoice: 'engine',
  pending: {} as MoveDecision['pending'],
};

test('the mover\'s own square is named "Stay put", not "square 3,3 (here)"', () => {
  const beat = moveDestinationBanner(shift, { x: 3, y: 3 });
  assert.equal(beat.options[0].key, '3,3', 'it is still the same square the engine offered');
  assert.equal(beat.options[0].label, 'Stay put');
  assert.match(beat.options[1].label, /square 3,4/, 'the other squares read as before');
  assert.equal(beat.options.at(-1)!.key, 'engine');
});

test('with no position known, every option keeps its plain square label', () => {
  const beat = moveDestinationBanner(shift, null);
  assert.equal(beat.options[0].label, 'square 3,3');
});

test('a press on the mover\'s own token is a drag, not an answer', () => {
  const from = script.indexOf('function provingTapMoveDestination');
  assert.ok(from > 0, 'provingTapMoveDestination not found');
  const fn = script.slice(from, from + 1200);
  assert.match(fn, /d\.moverId/, 'the tap looks the mover up');
  assert.match(fn, /mover\.sizeCells/, 'and refuses the whole footprint, not just the anchor square');
  const guard = fn.indexOf('return false');
  const send = fn.indexOf('provingAnswerMoveDestination');
  assert.ok(guard > 0 && guard < send, 'the refusal comes before the answer is sent');
  assert.match(fn, /d\.candidates\.some\(c => c\.x === cell\.x && c\.y === cell\.y\)/, 'a tap off the lit squares is still no answer');
});

test('the drop of my own token still answers the window', () => {
  assert.match(script, /provingDropAnswersMoveWindow/, 'the drag/drop path is still the way to aim it');
  const drop = script.slice(script.indexOf('function provingDropAnswersMoveWindow'));
  assert.match(drop.slice(0, 700), /d\.candidates\.some/, 'and only onto a lit square');
});

test('a forced-move window I own offers "Leave it where it is", and it becomes a decline', () => {
  const from = script.indexOf("case 'forcedMoveDestination': {");
  assert.ok(from > 0, 'the forcedMoveDestination banner arm not found');
  const banner = script.slice(from, from + 1600);
  assert.match(banner, /d\.canDecline/, 'the option appears only when the window allows it');
  assert.match(banner, /Leave it where it is/);

  const armFrom = script.indexOf("case 'forcedMoveDestination': {", script.indexOf('async function provingBannerChoose'));
  assert.ok(armFrom > 0, 'the forcedMoveDestination arm of provingBannerChoose not found');
  const arm = script.slice(armFrom, script.indexOf("case 'areaAnchor':", armFrom));
  assert.match(arm, /key === 'stay'/, 'the button maps to a decline');
  assert.match(arm, /decline: true/);
});
