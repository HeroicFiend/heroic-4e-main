/**
 * 0.8.349 (q3x1XcOywpW4uTX0gTuE): a load renumbered each usage's power picks 0, 1, 2…, so a Hybrid
 * Blackguard|Warlord's level-7 encounter (On My Mark, `Encounter:2`) came back in the empty level-3 slot
 * (`Encounter:1`). utils/slotKeys.ts keeps every pick in its slot and moves only a pick saved PAST the slots the build
 * earns, into an empty earned slot.
 *
 * Run: node --import tsx --test tests/unit/slot-keys-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { relocateUnearnedSlotPicks } from '../../packages/client/src/utils/slotKeys.ts';

const p = (name: string) => ({ id: name, internalId: name, name });

test('a level-7 pick with the level-3 slot still empty stays in the level-7 slot', () => {
  const picks = { 'Encounter:0': p('Powerful Warning'), 'Encounter:2': p('On My Mark'), 'At-Will:0': p('Viper Strike') };
  const out = relocateUnearnedSlotPicks(picks, { 'At-Will': 2, Encounter: 3, Daily: 2, Utility: 3 });
  assert.equal(out, picks, 'nothing moves — the same object comes back');
  assert.equal(out['Encounter:2'].name, 'On My Mark');
  assert.equal(out['Encounter:1'], undefined, 'the level-3 slot stays open for its own pick');
});

test('a pick saved past the earned slots moves into the first EMPTY slot of its usage (Sariel’s Frigid Blade)', () => {
  const picks = { 'At-Will:0': p('Magic Missile'), 'At-Will:2': p('Frigid Blade') };
  const out = relocateUnearnedSlotPicks(picks, { 'At-Will': 2 });
  assert.deepEqual(Object.keys(out).sort(), ['At-Will:0', 'At-Will:1']);
  assert.equal(out['At-Will:1'].name, 'Frigid Blade');
  assert.equal(out['At-Will:0'].name, 'Magic Missile', 'the in-range pick never moves');
});

test('two stranded picks fill the open slots in index order; a third with nowhere to go stays put', () => {
  const picks = { 'Daily:1': p('B'), 'Daily:4': p('D'), 'Daily:3': p('C'), 'Daily:5': p('E') };
  const out = relocateUnearnedSlotPicks(picks, { Daily: 3 });
  assert.equal(out['Daily:0'].name, 'C', 'the lowest stranded index takes the lowest open slot');
  assert.equal(out['Daily:1'].name, 'B');
  assert.equal(out['Daily:2'].name, 'D');
  assert.equal(out['Daily:5'].name, 'E', 'no open slot left — kept where it was (the advisory names it)');
  assert.equal(out['Daily:3'], undefined);
  assert.equal(out['Daily:4'], undefined);
});

test('a usage the schedule does not mention, and no schedule at all, move nothing', () => {
  const picks = { 'At-Will:3': p('Eldritch Blast'), 'Encounter:4': p('X') };
  assert.equal(relocateUnearnedSlotPicks(picks, { Encounter: 5 }), picks, 'At-Will unknown, Encounter in range');
  assert.equal(relocateUnearnedSlotPicks(picks, null), picks);
});

test('keys that are not usage slots ride through untouched', () => {
  const picks = { 'Encounter:3': p('Y'), 'Bonus:7': p('Z'), weird: p('W') };
  const out = relocateUnearnedSlotPicks(picks, { Encounter: 1 });
  assert.equal(out['Encounter:0'].name, 'Y');
  assert.equal(out['Bonus:7'].name, 'Z');
  assert.equal(out.weird.name, 'W');
});

test('the store restore no longer renumbers picks, and the heal runs only on a known schedule', () => {
  const src = readFileSync(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
  assert.match(src, /selectedPowerMap\.value = \{ \.\.\.rawPowers \};/);
  assert.match(src, /powerSlotScheduleKnown\.value\s*\n?\s*\? relocateUnearnedSlotPicks\(withoutGranted, earnedPowerSlotCounts\.value\)/);
  assert.doesNotMatch(src, /function compactSlotKeys/);
});
