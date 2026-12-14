/**
 * 0.8.363 (mx8S7Tzl): "instead of '1d20+8 = 20', the log showed '1d20+8 = [12]+8 = 20'". The shared dice log
 * stores every kept die; the session log, the dice panel and a chat roll now print them term by term (utils/diceLine).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diceBreakdown, diceLine } from '../../packages/client/src/utils/diceLine.ts';

test('the reporter\'s own example', () => {
  assert.equal(diceLine('1d20+8', [12], 20), '1d20+8 = [12]+8 = 20');
});

test('every die of every term, in order; minus terms and keep-highest', () => {
  assert.equal(diceLine('2d6+1d4+3', [5, 2, 4], 14), '2d6+1d4+3 = [5, 2]+[4]+3 = 14');
  assert.equal(diceLine('1d20-2', [7], 5), '1d20-2 = [7]-2 = 5');
  assert.equal(diceLine('4d6kh3', [6, 5, 4], 15), '4d6kh3 = [6, 5, 4] = 15');
  assert.equal(diceLine('1d20', [12], 12), '1d20 = [12] = 12');
});

test('dice that do not add up to the stored total still show, and the total stands', () => {
  // A writer that folded a +2 into the total but not the expression.
  assert.equal(diceLine('1d20+8', [12], 22), '1d20+8 = [12] = 22');
  assert.equal(diceBreakdown('Hammer Shock', [3, 4], 7), '[3, 4]');
});

test('a roll with no dice stored reads as before', () => {
  assert.equal(diceLine('1d20+8', [], 20), '1d20+8 = 20');
  assert.equal(diceLine('5', null, 5), '5 = 5');
});

test('the session log, its export, the dice panel and chat rolls all print through it', () => {
  const log = readFileSync(new URL('../../packages/client/src/components/vtt/SessionLogPanel.vue', import.meta.url), 'utf8');
  assert.equal((log.match(/diceLine\(r\.expression, r\.results, r\.total\)/g) ?? []).length, 2);
  assert.doesNotMatch(log, /\$\{r\.expression\} = \$\{r\.total\}/);
  const roller = readFileSync(new URL('../../packages/client/src/components/vtt/DiceRoller.vue', import.meta.url), 'utf8');
  assert.match(roller, /diceBreakdown\(roll\.expression, roll\.results, roll\.total\)/);
  const msg = readFileSync(new URL('../../packages/client/src/components/vtt/vttMessaging.ts', import.meta.url), 'utf8');
  assert.match(msg, /diceLine\(r\.expression, r\.dice, r\.total\)/);
});
