/**
 * 0.8.314, lane 3 — adversarial probe against `powerUseMarks()` for a mixed seat row.
 *
 * tests/unit/power-use-mark-20260920.test.ts pins each of `powerUseMark`'s individual answers (counted
 * uses, expended, once-per-round, another unusable reason, a pooled card, an at-will, no engine row, and
 * `powerUseMarks` keying a single card by id).
 *
 * This probe builds one realistic seat row — a daily already expended, an encounter power with 2 of 3
 * uses left, a once-per-round power already used this round, a plain at-will, and an item power reading
 * a shared pool — in a single `powerUseMarks()` call, and checks two things a bar/panel actually depends
 * on: every id gets exactly the right mark (no cross-talk between rows sharing one `opts`), and no mark
 * carries an `undefined` field (a bar that spreads `{...mark}` into a template would silently render
 * "undefined" instead of an empty cell).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { powerUseMark, powerUseMarks } from '../../packages/client/src/components/proving/engineUi.ts';

type Row = Parameters<typeof powerUseMark>[0];

const rows: NonNullable<Row>[] = [
  // A daily, fully expended.
  { id: 'pw-daily', name: 'Daily Nova', kind: 'attack', action: 'standard', usage: { kind: 'daily', uses: 1 }, expended: true, usesLeft: 0, usable: false } as NonNullable<Row>,
  // An encounter power with 2 of 3 uses left.
  { id: 'pw-encounter', name: 'Battle Cry', kind: 'utility', action: 'minor', usage: { kind: 'encounter', uses: 3 }, expended: false, usesLeft: 2, usable: true } as NonNullable<Row>,
  // A once-per-round power, uses left, but already used this round.
  { id: 'pw-loh', name: 'Lay on Hands', kind: 'utility', action: 'minor', usage: { kind: 'daily', uses: 3 }, expended: false, usesLeft: 2, usable: false, whyNot: 'once per round' } as NonNullable<Row>,
  // A plain at-will.
  { id: 'pw-atwill', name: 'Cleave', kind: 'attack', action: 'standard', usage: { kind: 'atWill' }, expended: false, usable: true } as NonNullable<Row>,
  // An item power drawing from a shared pool.
  { id: 'pw-item', name: 'Healing Infusion', kind: 'utility', action: 'minor', usage: { kind: 'encounter', pool: 'infusion' }, expended: false, usable: true } as NonNullable<Row>,
];

test('every row in a mixed seat gets its own correct mark, keyed by id', () => {
  const marks = powerUseMarks(rows, { pools: { infusion: 1 }, round: 3 });
  assert.deepEqual(Object.keys(marks).sort(), ['pw-atwill', 'pw-daily', 'pw-encounter', 'pw-item', 'pw-loh'].sort());
  assert.deepEqual(marks['pw-daily'], { used: true, note: null, engineTracked: true });
  assert.deepEqual(marks['pw-encounter'], { used: false, note: '2 left', engineTracked: true });
  assert.deepEqual(marks['pw-loh'], { used: false, note: 'used this round', engineTracked: true });
  assert.deepEqual(marks['pw-atwill'], { used: false, note: null, engineTracked: true });
  assert.deepEqual(marks['pw-item'], { used: false, note: '1 left', engineTracked: true });
});

test('no mark in a mixed batch carries an undefined field', () => {
  const marks = powerUseMarks(rows, { pools: { infusion: 1 } });
  for (const [id, mark] of Object.entries(marks)) {
    for (const [key, value] of Object.entries(mark)) {
      assert.notEqual(value, undefined, `${id}.${key} is undefined`);
    }
    assert.equal(Object.keys(mark).length, 3, `${id} carries an unexpected shape: ${JSON.stringify(mark)}`);
  }
});

test('a pool at exactly zero crosses the item power out, independent of the other rows in the batch', () => {
  const marks = powerUseMarks(rows, { pools: { infusion: 0 } });
  assert.equal(marks['pw-item'].used, true);
  assert.equal(marks['pw-item'].note, null);
  // …and it does not bleed into the encounter-tracked power sitting next to it in the same call.
  assert.equal(marks['pw-encounter'].used, false);
  assert.equal(marks['pw-encounter'].note, '2 left');
});

test('an empty batch returns an empty object, not a thrown error or undefined', () => {
  assert.deepEqual(powerUseMarks([]), {});
  assert.deepEqual(powerUseMarks(null), {});
  assert.deepEqual(powerUseMarks(undefined), {});
});

test('two rows sharing the same power NAME but different ids are kept separate (no name-collision merge)', () => {
  const dupes: NonNullable<Row>[] = [
    { id: 'a', name: 'Lay on Hands', kind: 'utility', action: 'minor', usage: { kind: 'daily', uses: 1 }, expended: true, usesLeft: 0, usable: false } as NonNullable<Row>,
    { id: 'b', name: 'Lay on Hands', kind: 'utility', action: 'minor', usage: { kind: 'daily', uses: 1 }, expended: false, usesLeft: 1, usable: true } as NonNullable<Row>,
  ];
  const marks = powerUseMarks(dupes);
  assert.equal(marks['a'].used, true, 'the expended companion-owned card');
  assert.equal(marks['b'].used, false, 'the hero\'s own unexpended card, same name, different id');
});
