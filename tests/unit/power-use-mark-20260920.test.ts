/**
 * 0.8.314 — arBv94a3JRySAwmpfwt6: "Lay on Hands shows as used in the details panel but is not
 * crossed out in the bottom bar."
 *
 * Lay on Hands: Minor Action, Divine/Healing, "a number of times per day equal to your Wisdom modifier
 * (minimum 1), but only once per round". Two surfaces asked two different local Sets and neither asked the
 * engine. `powerUseMark` is the one derivation both read now; this pins its four answers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerUseMark, powerUseMarks } from '../../packages/client/src/components/proving/engineUi.ts';

type Row = Parameters<typeof powerUseMark>[0];

/** Lay on Hands as the engine's view row carries it. */
const layOnHands = (over: Partial<NonNullable<Row>> = {}): Row => ({
  id: 'pw-loh', name: 'Lay on Hands', kind: 'utility', action: 'minor',
  usage: { kind: 'daily', uses: 3 }, expended: false, usesLeft: 3, usable: true,
  ...over,
} as NonNullable<Row>);

test('a counted-uses power prints what is left and is not crossed out', () => {
  const mark = powerUseMark(layOnHands({ usesLeft: 3 }));
  assert.deepEqual(mark, { used: false, note: '3 left', engineTracked: true });
});

test('at zero it is crossed out, with nothing left to count', () => {
  const mark = powerUseMark(layOnHands({ usesLeft: 0 }));
  assert.equal(mark.used, true);
  assert.equal(mark.note, null);
});

test('an expended card is crossed out however its uses read', () => {
  assert.equal(powerUseMark(layOnHands({ expended: true, usesLeft: 2 })).used, true);
});

test('"only once per round" says so — it is not spent for the day', () => {
  const mark = powerUseMark(layOnHands({ usesLeft: 2, usable: false, whyNot: 'once per round' }));
  assert.equal(mark.used, false, 'a card with uses left must not be crossed out');
  assert.equal(mark.note, 'used this round');
});

test('another reason to be unusable (no action left) is not a use mark', () => {
  const mark = powerUseMark(layOnHands({ usesLeft: 2, usable: false, whyNot: 'no minor action left' }));
  assert.deepEqual(mark, { used: false, note: '2 left', engineTracked: true });
});

test('a pooled card reads the pool, not its own flags', () => {
  const pooled = { id: 'pw-a', name: 'Healing Infusion', kind: 'utility', action: 'minor',
    usage: { kind: 'encounter', pool: 'infusion' }, expended: false, usable: true } as NonNullable<Row>;
  assert.equal(powerUseMark(pooled, { pools: { infusion: 2 } }).note, '2 left');
  assert.equal(powerUseMark(pooled, { pools: { infusion: 0 } }).used, true);
});

test('an at-will is never crossed out and counts nothing', () => {
  const atWill = { id: 'pw-b', name: 'Bolstering Strike', kind: 'attack', action: 'standard',
    usage: { kind: 'atWill' }, expended: false, usable: true } as NonNullable<Row>;
  assert.deepEqual(powerUseMark(atWill), { used: false, note: null, engineTracked: true });
});

test('with no engine row the hand toggle decides, and says it is not engine-tracked', () => {
  assert.deepEqual(powerUseMark(null, { manualUsed: true }), { used: true, note: null, engineTracked: false });
  assert.deepEqual(powerUseMark(undefined, { manualUsed: false }), { used: false, note: null, engineTracked: false });
});

test('powerUseMarks keys every card by id', () => {
  const marks = powerUseMarks([layOnHands({ usesLeft: 1 })]);
  assert.deepEqual(Object.keys(marks), ['pw-loh']);
  assert.equal(marks['pw-loh'].note, '1 left');
});
