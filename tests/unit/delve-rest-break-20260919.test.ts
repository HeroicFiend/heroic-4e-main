/**
 * aghgnNITqPLIfxtZXDOt (veteran L7, seed 225408941):
 * "I didn't see an opportunity to rest after the 3rd fight (it said I had 1 rest left).
 * The fight ended outside of the room (in the corridor), maybe that's why?"
 *
 * The corridor was not why. The engine credited that clear from a corridor square exactly
 * as it does from inside a room (`RoomCleared room-4` is in the record at seq 940). The
 * third fight was the SIDE chamber, and `onRoomCleared` reset `restUsedThisBreak` only in
 * its main-room arm — so a party that had rested after a main room and then cleared the
 * side chamber carried the flag for the rest of the delve and the Short rest button never
 * came back, while the HUD went on saying "1 rest left".
 *
 * Two things follow from that record and both are checked here: the reset is now
 * unconditional in `onRoomCleared`, and the HUD's chip counts rests that can still be
 * SPENT — a rest carried into the final room has nowhere to go, because the delve ends
 * the moment the last room is credited (`delveComplete` → EndEncounter; `shouldRest` in
 * hostLoop.ts refuses for the same reason with `roomsLeft <= 0`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { restBreaksLeft, restsUsableFor, restChipFor } from '../../packages/client/src/components/proving/engineUi.ts';
import { shouldRest } from '../../packages/shared/src/proving/hostLoop.ts';

// ── the break arithmetic ─────────────────────────────────────────────────────

test('a break follows every room but the last', () => {
  assert.equal(restBreaksLeft(0, 3), 2, 'before the first fight: two breaks are still coming');
  assert.equal(restBreaksLeft(1, 3), 2, 'the break the party is in, plus the one after room 2');
  assert.equal(restBreaksLeft(2, 3), 1, 'the break before the finale');
  assert.equal(restBreaksLeft(3, 3), 0, 'the last clear ENDS the delve — no break follows it');
});

test('usable rests are capped by the breaks left, not by the sheet', () => {
  assert.equal(restsUsableFor(2, 3, 2), 1, 'two unspent rests, one break left');
  assert.equal(restsUsableFor(3, 3, 1), 0, 'the reporter\'s case: one rest, nowhere to spend it');
  assert.equal(restsUsableFor(1, 3, 0), 0, 'no rests left is no rests left');
  assert.equal(restsUsableFor(1, 3, 2), 2, 'a full budget with room for it is unchanged');
});

test('the chip says what can be taken, and the tooltip carries the arithmetic', () => {
  const stuck = restChipFor({ restsRemaining: 1, restsUsable: 0 });
  assert.equal(stuck.text, 'no rest left to take', 'never "1 rest left" with no break to take it in');
  assert.equal(stuck.spent, true);
  assert.match(stuck.title, /1 rest unspent/);
  assert.match(stuck.title, /the delve ends when the last room falls/);

  const ok = restChipFor({ restsRemaining: 2, restsUsable: 2 });
  assert.equal(ok.text, '2 rests left');
  assert.equal(ok.spent, false);

  const partial = restChipFor({ restsRemaining: 2, restsUsable: 1 });
  assert.equal(partial.text, '1 rest left', 'the spendable number is the headline');
  assert.match(partial.title, /2 rests unspent/, 'and the sheet total is still stated');

  const none = restChipFor({ restsRemaining: 0, restsUsable: 0 });
  assert.equal(none.text, 'no rests left');
});

test('the bot agrees: no rest after the last room', () => {
  // The same rule, stated in the engine's own sim-tuned call — this is the line that
  // makes "no rest after the 3rd fight" a design decision rather than a bug.
  const worn = { combatants: {}, history: { thisEncounter: {} } } as never;
  assert.equal(shouldRest(worn, { tier: 'veteran', rooms: ['a', 'b', 'c'], restsRemaining: 1, potionRooms: [] }, 3, 1), false);
});

// ── the reset, read off the source ───────────────────────────────────────────

const delveRun = readFileSync(
  new URL('../../packages/client/src/composables/useDelveRun.ts', import.meta.url), 'utf8');

test('onRoomCleared resets the break flag before it branches on which room it was', () => {
  const start = delveRun.indexOf('async function onRoomCleared');
  assert.ok(start > 0, 'onRoomCleared is where the clear is handled');
  const branch = delveRun.indexOf('const idx = pol.rooms.indexOf(roomId);', start);
  assert.ok(branch > start, 'the main-room branch is found');
  const head = delveRun.slice(start, branch);
  assert.match(head, /restUsedThisBreak\.value = false;/,
    'the reset runs for EVERY room, including the side chamber (aghgnNITqPLIfxtZXDOt)');
  // …and no longer only inside the main-room arm, where it used to be the only copy.
  const mainArm = delveRun.slice(branch, delveRun.indexOf('function computeResult', branch));
  const inArm = (mainArm.match(/restUsedThisBreak\.value = false;/g) ?? []).length;
  assert.equal(inArm, 0, 'the main-room arm no longer owns the only reset');
});

test('a side chamber cleared before any main room still opens a rest', () => {
  const canRest = delveRun.match(/canRest: [^\n]*/)![0];
  assert.match(canRest, /cleared > 0 \|\| !!pb\?\.side\?\.cleared/,
    'the side chamber is a fight, and a rest wants a fight behind it');
  assert.match(canRest, /!restUsedThisBreak\.value/, 'one rest per break is still the rule');
  assert.match(canRest, /restsRemaining > 0/, 'and the budget is still the limiter');
});
