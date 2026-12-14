/**
 * A card that targets nobody is USED with nobody.
 *
 * vjjYna1iRzTFUdAGm0Y4 (drow druid Vultryx): "cloud of darkness is
 * still asking for targets and complaining that my PC isn't an enemy."
 *
 * 0.8.305 taught the engine that a card with no printed Target line and no
 * attack — the drow's Cloud of Darkness and 215 other place-only cards —
 * compiles with `targets.count: 0`, and `view.ts` then omits `targets` from the
 * ViewPower, so the bar's verb is already "Use". The reported run's stamped setup
 * (schema 69) carries exactly that:
 *
 *   { id: 'ID_FMP_POWER_2473', name: 'Cloud of Darkness', kind: 'utility',
 *     action: 'minor', area: { kind: 'closeBurst', size: 1 },
 *     targets: { count: 0, filter: 'enemy' }, effect: [ { kind: 'zone', … } ] }
 *
 * The PRESS was the half that never learned: it took the self-only path and
 * sent the caster as the target, and `resolveTargets` measures every id it is
 * handed against the card's own filter — five `UsePower … targetIds:[Vultryx]`
 * in that record, each rejected with "Vultryx is not a legal target (enemy)".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { powerUseIntent, powerButtonLabel } from '../../packages/client/src/components/proving/engineUi.ts';

const ME = 'hero-1';

/** Cloud of Darkness as the delve view hands it to the seat (targets omitted: count 0). */
const cloudOfDarkness = {
  id: 'ID_FMP_POWER_2473', name: 'Cloud of Darkness', kind: 'utility', action: 'minor',
  usage: { kind: 'encounter' }, expended: false, usesLeft: null, usable: true,
  area: { kind: 'closeBurst', size: 1 },
} as never;

test('Cloud of Darkness is used with no targets at all', () => {
  assert.equal(powerButtonLabel(cloudOfDarkness).label, 'Use', 'the bar already says Use');
  const intent = powerUseIntent(cloudOfDarkness, ME);
  assert.equal(intent.action, 'use');
  assert.deepEqual(intent.targetIds, [], 'the caster is not a target of his own cloud');
});

test('a place-only card whose shape must be placed still places it', () => {
  // A wall or an area burst that targets nobody: the engine needs the origin square.
  const wall = { ...(cloudOfDarkness as object), name: 'Wall of Fire', area: { kind: 'wall', size: 8, within: 10 } } as never;
  const burst = { ...(cloudOfDarkness as object), name: 'Stinking Cloud', area: { kind: 'areaBurst', size: 1, within: 10 } } as never;
  for (const card of [wall, burst]) {
    assert.equal(powerButtonLabel(card).label, 'Place template');
    assert.equal(powerUseIntent(card, ME).action, 'placeTemplate',
      `${(card as { name: string }).name} must be placed, not fired at nobody`);
  }
});

test('a personal card still sends the user — its target line IS the user', () => {
  const personal = { ...(cloudOfDarkness as object), name: 'Shield of Faith', area: { kind: 'personal' } } as never;
  assert.deepEqual(powerUseIntent(personal, ME), { action: 'use', targetIds: [ME] });
  const selfLine = { ...(cloudOfDarkness as object), name: 'Second Skin', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'one', filter: 'self' } } as never;
  assert.deepEqual(powerUseIntent(selfLine, ME), { action: 'use', targetIds: [ME] });
});

test('a card with a real target line is untouched', () => {
  const attack = { ...(cloudOfDarkness as object), name: 'Thorn Whip', kind: 'attack', area: { kind: 'ranged', normal: 5, long: 5 }, targets: { count: 'one', filter: 'enemy' } } as never;
  assert.equal(powerUseIntent(attack, ME).action, 'chooseTargets');
  const heal = { ...(cloudOfDarkness as object), name: 'Healing Word', kind: 'utility', area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' } } as never;
  assert.equal(powerUseIntent(heal, ME).action, 'placeTemplate', 'a burst 5 is still placed');
  const ranged = { ...(cloudOfDarkness as object), name: 'Inspiring Word', kind: 'utility', area: { kind: 'ranged', normal: 5, long: 5 }, targets: { count: 'one', filter: 'ally' } } as never;
  assert.equal(powerUseIntent(ranged, ME).action, 'chooseTargets');
});

test('the delve press reads the intent — no second copy of the rule in the page', () => {
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /powerUseIntent\(vp, me\.id\)/,
    'provingUsePower must take its branch from powerUseIntent');
  assert.doesNotMatch(vtt, /type: 'UsePower', actorId: me\.id, powerId: vp\.id, targetIds: \[me\.id\] \}\)/,
    'the old always-send-the-caster press is gone');
});
