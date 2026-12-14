/**
 * 0.8.363 (lane T2 item 5 — JDcwN44n): zones at the by-hand table, by class of wording.
 *
 * The table asks the shared zone reader (utils/zoneTiming → parseZoneText) when a zone acts. Now:
 *   - a zone that acts on its OWNER's turn ("At the start of your turn, each creature within the zone takes …") prompts
 *     every creature inside at the owner's turn (`ownerStart` / `ownerEnd`), not each creature at its own start;
 *   - a zone with nothing timed but whose every sentence was read (concealment, difficult terrain) is `standing` — "while
 *     inside", not a start-of-turn effect;
 *   - a zone the reader cannot time says so plainly ("the table does not read this zone's text …"), with the reader's own
 *     by-hand note when it has one, instead of the old "starts its turn in" reminder that claimed a moment.
 *
 * The client imports the shared package by name; the battery reads its built dist, so `npm run build -w packages/shared`
 * (done at release) must run before this file — or run it with an alias to the shared source.
 *
 * Run: node --import tsx --test tests/unit/t2-zone-moments-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { zoneTimingOf, unreadZoneLine } from '../../packages/client/src/utils/zoneTiming.ts';

const RAIN = 'The burst creates a zone of colorless fire that lasts until the end of your next turn. At the start of your turn, each creature within the zone takes 3d10 + your Wisdom modifier fire damage.';
const AGONY = 'The attack creates a zone in a close burst 1. The zone lasts until the end of your next turn. When you move, the zone moves with you, remaining centered on you. Whenever you take damage from an attack, each enemy within the zone takes 5 psychic damage.';
const FOG = 'The burst creates a zone of fog that lasts until the end of your next turn. The zone is heavily obscured.';
const CELERITY = 'The burst creates a zone that lasts until the end of your next turn. The zone is difficult terrain for your enemies. When you or an ally starts his or her turn in the zone, that character can move from one square in the zone to another as a free action.';
const CLOSING = 'The burst creates a zone that lasts until the end of your next turn. At the end of your next turn, each creature within the zone takes 10 thunder damage.';

test('Rain of Colorless Fire: one tick at the owner\'s start, for every creature inside; none at a creature\'s own start', () => {
  const t = zoneTimingOf(RAIN, 20);
  assert.equal(t.read, true);
  assert.deepEqual(t.ticks.map(k => `${k.moment}:${k.dmgExpr} ${k.type}/${k.filter}`), ['ownerStart:3d10 fire/creature']);
  assert.equal(t.ticks[0].ability?.toLowerCase().startsWith('wis'), true);
});

test('"at the end of your next turn": an ownerEnd tick that skips the turn the zone was placed', () => {
  const t = zoneTimingOf(CLOSING, 5);
  assert.deepEqual(t.ticks.map(k => k.moment), ['ownerEnd']);
  assert.equal(t.ownerTickNext, true);
});

test('Agony Field is unread and says what is by hand; the line never claims a start-of-turn effect', () => {
  const t = zoneTimingOf(AGONY, 5);
  assert.equal(t.read, false);
  assert.ok(t.byHand?.some(s => /whenever you take damage/i.test(s)));
  const line = unreadZoneLine('Orc', 'Agony Field', t, AGONY);
  // 0.8.365 (lane Z): every leftover has its own reason, so the line gives the reasons, not the generic "does not read".
  assert.match(line, /^Orc is in Agony Field — by hand: /);
  assert.match(line, /whenever you take damage/i);
  assert.doesNotMatch(line, /starts its turn/i);
});

test('a zone that only obscures is "while inside" (standing), not unread', () => {
  const t = zoneTimingOf(FOG, 5);
  assert.equal(t.read, false);
  assert.equal(t.standing, true);
  assert.equal(unreadZoneLine('Orc', 'Fog', t, FOG), `Orc is in Fog — while inside: ${FOG}`);
});

// 0.8.365 (lane Z): the free move is now read — an action of the creature in the zone, reminded at its turn.
test('a zone whose action is a free move gives it to the creature inside (standing, with the action)', () => {
  const t = zoneTimingOf(CELERITY, 5);
  assert.equal(t.read, false);
  assert.equal(t.standing, true);
  assert.deepEqual(t.actions?.map(a => `${a.who}/${a.action}`), ['allyOrSelf/free']);
});

test('source: the table prompts the owner\'s zones at the owner\'s turn, and unread zones with the plain line', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /ownerZonePromptsFor\(entry\.endedId, 'ownerEnd'/);
  assert.match(src, /ownerZonePromptsFor\(entry\.startedId, 'ownerStart'/);
  assert.match(src, /unreadZoneLine\(/);
  assert.doesNotMatch(src, /description\s*\?\?\s*''\)\.slice\(0,\s*300\)/, 'the zone text is no longer cut at 300 characters');
});
