/**
 * 0.8.309 (the 0.8.308 residual, Howl of Fury): WHERE A MID-LINE BLAST FALLS is the seat's call.
 * `Effect.areaEffect` — "You then howl in a blast 3 that includes the target" — used to be anchored by the
 * engine on the placement catching the most enemies, and the seat was only told where it had landed. The engine
 * now opens an `areaAnchor` decision with every legal placement; the delve has to render it and send the answer
 * back, exactly as it does for the two move windows.
 *
 * The words and the option list live in `areaAnchorBanner` (engineUi.ts), beside the move window's own banner
 * model, and are tested here directly. The half that turns a pressed button into a command lives in
 * `VttPage.vue`, so that arm is sliced out of its own source and evaluated — the way rest-surges-banner.test.ts
 * and choose-effect-banner.test.ts pin theirs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { areaAnchorBanner } from '../../packages/client/src/components/proving/engineUi.js';
import type { Decision } from '@heroic4e/shared/combat/types.js';

// Line endings are the editor's business: these assertions are about the shape of the code, and a working
// copy checked out with CRLF must read the same as one with LF.
const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

type AnchorDecision = Extract<Decision, { kind: 'areaAnchor' }>;

/** Howl of Fury from (6,6): three legal placements of the blast 3, best first. */
const howl: AnchorDecision = {
  id: 'dc-a', kind: 'areaAnchor', forId: 'barb', actorId: 'barb',
  reason: 'Howl of Fury: where does the blast 3 fall?',
  area: { kind: 'closeBlast', size: 3 },
  options: [
    { cell: { x: 7, y: 6 }, enemies: 3 },
    { cell: { x: 7, y: 5 }, enemies: 2 },
    { cell: { x: 5, y: 7 }, enemies: 1 },
  ],
  defaultChoice: 'engine',
};

test('every legal placement is a button, named by its square and what it catches', () => {
  const beat = areaAnchorBanner(howl, { x: 6, y: 6 });

  assert.match(beat.title, /Howl of Fury/, 'the banner names the card that opened the area');
  assert.match(beat.title, /tap a square/i, 'and says the map is the primary surface');
  assert.match(beat.sub, /blast 3/, 'the shape the seat is placing');
  assert.match(beat.sub, /highlighted square/i);
  assert.match(beat.sub, /catches the most enemies/i, 'what "let the engine pick" would do');

  assert.deepEqual(beat.options.map(o => o.key), ['7,6', '7,5', '5,7', 'engine'],
    'the engine’s order is kept — best placement first — and the fallback is last');
  assert.deepEqual(beat.options.map(o => o.hint), ['3 enemies', '2 enemies', '1 enemy', undefined],
    'each placement says how many enemies it would catch, singular when it is one');
  assert.match(beat.options[0].label, /square 7,6/);
  assert.equal(beat.options.at(-1)!.label, 'Let the engine pick');
  assert.equal(beat.options.at(-1)!.primary, true, 'the engine’s pick is the default action');
});

test('a placement is named by its bearing from the howler when the map knows where it stands', () => {
  const withPos = areaAnchorBanner(howl, { x: 6, y: 6 });
  assert.match(withPos.options[0].label, /\(/, 'a bearing rides the square');
  const without = areaAnchorBanner(howl, null);
  assert.equal(without.options[0].label, 'square 7,6', 'and with no position it is just the square');
});

test('a long list is trimmed to the buttons worth reading; the rest stay on the map', () => {
  const many: AnchorDecision = {
    ...howl,
    options: Array.from({ length: 9 }, (_, i) => ({ cell: { x: i, y: 1 }, enemies: 9 - i })),
  };
  const beat = areaAnchorBanner(many, { x: 4, y: 4 });
  assert.equal(beat.options.length, 7, 'six placements and the engine’s pick');
  assert.equal(beat.options.at(-1)!.key, 'engine');
});

test('a burst says burst, not blast', () => {
  const burst: AnchorDecision = { ...howl, area: { kind: 'closeBurst', size: 2 } };
  assert.match(areaAnchorBanner(burst, null).sub, /burst 2/);
});

test('0.8.317 (E1): an area burst a seat places is CENTRED on its square; the engine centres it on its creature', () => {
  // A seat that answers a reaction window with an area burst (Thunder Riposte's shape) now places it itself.
  const burst: AnchorDecision = { ...howl, reason: 'Thunder Riposte: where is the burst 1 centred?', area: { kind: 'areaBurst', size: 1, within: 10 } };
  const sub = areaAnchorBanner(burst, null).sub;
  assert.match(sub, /centre the burst 1 there/);
  assert.match(sub, /centre it on the creature it was aimed at/, 'what "let the engine pick" does for a burst');
  assert.doesNotMatch(sub, /catches the most enemies/, 'the blast wording is not the burst\'s');
});

test('VttPage turns a pressed button into the engine’s own command', () => {
  // The arm that answers the window: a named square is a `ChooseAreaAnchor`; "engine" is the ordinary default.
  const from = script.indexOf('async function provingBannerChoose');
  assert.ok(from > 0, 'provingBannerChoose not found');
  const start = script.indexOf("case 'areaAnchor':", from);
  assert.ok(start > 0, "the areaAnchor arm of provingBannerChoose not found");
  const arm = script.slice(start, script.indexOf("case 'moveDestination':", start));

  assert.match(arm, /key === 'engine'/, '"Let the engine pick" is the default resolution');
  assert.match(arm, /type: 'ResolveDecision'/);
  assert.match(arm, /type: 'ChooseAreaAnchor'/, 'and a named square is the engine’s own command');
  assert.match(arm, /key\.split\(','\)\.map\(Number\)/, 'the button key IS the square');
});

test('VttPage lights the window’s anchors and answers a tap on one', () => {
  assert.match(script, /provingAreaAnchorDecision/, 'the window is found for my seat');
  assert.match(script, /provingAreaAnchorDecision\.value\?\.options\.map\(o => \(\{ x: o\.cell\.x, y: o\.cell\.y \}\)\)/,
    'its anchors join the lit cells the two move windows already use');
  const tap = script.slice(script.indexOf('function provingTapAreaAnchor'));
  assert.match(tap.slice(0, 600), /d\.options\.some\(o => o\.cell\.x === cell\.x && o\.cell\.y === cell\.y\)/,
    'a tap off the lit anchors is not an answer');
  assert.match(tap.slice(0, 600), /type: 'ChooseAreaAnchor'/);
});
