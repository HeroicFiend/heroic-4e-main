import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEffectiveSlotLevel } from '../../packages/shared/src/rules/slots.ts';

// PHB replacement schedule (FIFO — replace the oldest still-known power):
//   Encounter 13→(1), 17→(3), 23→(7), 27→(13);
//   Daily     15→(1), 19→(5), 25→(9), 29→(15).

test('level 17: encounter slots pick at 13 / 17 / 7', () => {
  assert.equal(getEffectiveSlotLevel('Encounter', 1, 17), 13);
  assert.equal(getEffectiveSlotLevel('Encounter', 3, 17), 17);
  assert.equal(getEffectiveSlotLevel('Encounter', 7, 17), 7); // replaced at 23
});

test('level 12: no encounter replacement below 13', () => {
  assert.equal(getEffectiveSlotLevel('Encounter', 1, 12), 1);
});

test('chained replacement: L1 encounter slot at level 27 picks at 27', () => {
  // 1 → 13 (at 13) → 27 (at 27)
  assert.equal(getEffectiveSlotLevel('Encounter', 1, 27), 27);
  assert.equal(getEffectiveSlotLevel('Encounter', 1, 23), 13);
});

test('daily chain: FIFO replacement, L1 daily is NOT orphaned', () => {
  // L5 slot: replaced at 19 → 19 (nothing replaces 19). Below 19 it stays 5.
  assert.equal(getEffectiveSlotLevel('Daily', 5, 17), 5);
  assert.equal(getEffectiveSlotLevel('Daily', 5, 25), 19); // 5 → 19
  // L1 daily now upgrades at 15 (the reported bug: it used to be stuck at 1).
  assert.equal(getEffectiveSlotLevel('Daily', 1, 17), 15);
  assert.equal(getEffectiveSlotLevel('Daily', 1, 15), 15);
  assert.equal(getEffectiveSlotLevel('Daily', 1, 29), 29); // 1 → 15 → 29
  // L9 slot: replaced at 25 → 25.
  assert.equal(getEffectiveSlotLevel('Daily', 9, 19), 9);  // nothing yet (25 > 19)
  assert.equal(getEffectiveSlotLevel('Daily', 9, 25), 25);
  // Level-30 endpoint: the three daily slots pick at 29 / 19 / 25.
  assert.equal(getEffectiveSlotLevel('Daily', 1, 30), 29);
  assert.equal(getEffectiveSlotLevel('Daily', 5, 30), 19);
  assert.equal(getEffectiveSlotLevel('Daily', 9, 30), 25);
});

test('at-will and utility slots are never remapped', () => {
  assert.equal(getEffectiveSlotLevel('At-Will', 1, 30), 1);
  assert.equal(getEffectiveSlotLevel('Utility', 2, 30), 2);
});

// ── Update 1 S11 (E5): the schedule from the data, not the table ──────────
import { effectiveSlotLevelsFromSchedule, parsePowerswap } from '../../packages/shared/src/rules/slots.ts';

const PSIONIC_OFFERS = [7, 13, 17, 23, 27].map(l => ({ powerswap: `$$CLASS,at-will,${l}`, level: l }));
const STANDARD_OFFERS = [
  ...[13, 17, 23, 27].map(l => ({ powerswap: `$$CLASS,encounter,${l}`, level: l })),
  ...[15, 19, 25, 29].map(l => ({ powerswap: `$$CLASS,daily,${l}`, level: l })),
];

test('parsePowerswap reads the usage word and the offered level', () => {
  assert.deepEqual(parsePowerswap('$$CLASS,at-will,7'), { usage: 'At-Will', level: 7 });
  assert.deepEqual(parsePowerswap('$$CLASS,encounter,13'), { usage: 'Encounter', level: 13 });
  assert.equal(parsePowerswap('$$CLASS,encounter'), null);
});

test('psionic at-wills: 1, 1, 3 become 7, 1, 3 at level 7 and 17, 23, 27 at level 30 (YZILRPsz)', () => {
  assert.deepEqual(effectiveSlotLevelsFromSchedule('At-Will', [1, 1, 3], PSIONIC_OFFERS, 5), [1, 1, 3]);
  assert.deepEqual(effectiveSlotLevelsFromSchedule('At-Will', [1, 1, 3], PSIONIC_OFFERS, 7), [7, 1, 3]);
  assert.deepEqual(effectiveSlotLevelsFromSchedule('At-Will', [1, 1, 3], PSIONIC_OFFERS, 13), [7, 13, 3]);
  assert.deepEqual(effectiveSlotLevelsFromSchedule('At-Will', [1, 1, 3], PSIONIC_OFFERS, 17), [7, 13, 17]);
  assert.deepEqual(effectiveSlotLevelsFromSchedule('At-Will', [1, 1, 3], PSIONIC_OFFERS, 23), [23, 13, 17]);
  assert.deepEqual(effectiveSlotLevelsFromSchedule('At-Will', [1, 1, 3], PSIONIC_OFFERS, 30), [23, 27, 17]);
});

test('the data schedule agrees with the static table for a standard class', () => {
  for (const lvl of [1, 12, 13, 17, 22, 23, 27, 30]) {
    const enc = effectiveSlotLevelsFromSchedule('Encounter', [1, 3, 7], STANDARD_OFFERS, lvl);
    assert.deepEqual(enc, [1, 3, 7].map(s => getEffectiveSlotLevel('Encounter', s, lvl)), `encounter at ${lvl}`);
    const daily = effectiveSlotLevelsFromSchedule('Daily', [1, 5, 9], STANDARD_OFFERS, lvl);
    assert.deepEqual(daily, [1, 5, 9].map(s => getEffectiveSlotLevel('Daily', s, lvl)), `daily at ${lvl}`);
  }
});

test('an offer the character has not reached is not applied; a usage with no offer falls back to the table', () => {
  const late = [{ powerswap: '$$CLASS,at-will,13', level: 13 }];
  assert.deepEqual(effectiveSlotLevelsFromSchedule('At-Will', [1, 1], late, 12), [1, 1]);
  assert.deepEqual(effectiveSlotLevelsFromSchedule('Encounter', [1, 3], late, 17), [13, 17]);
  assert.deepEqual(effectiveSlotLevelsFromSchedule('Utility', [2, 6], late, 30), [2, 6]);
});
