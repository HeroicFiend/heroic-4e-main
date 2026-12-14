/**
 * The coin purse: starting − spent + ledger.
 *
 * (tracker jGBVebglwiJNd88tKH9h): gold could only be changed by
 * editing starting gold, which fought the computed "spent on gear" figure,
 * and there was nowhere to keep silver and copper at low levels.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePurse, formatCoins, carriedMoneyLine, fromCopper, normalizeLedger, sumLedger, toCopper,
} from '../../packages/client/src/utils/coinLedger.js';

test('coins convert both ways: 100 cp = 10 sp = 1 gp', () => {
  assert.equal(toCopper({ gp: 1, sp: 0, cp: 0 }), 100);
  assert.equal(toCopper({ gp: 0, sp: 10, cp: 0 }), 100);
  assert.equal(toCopper({ gp: 0, sp: 0, cp: 100 }), 100);
  assert.deepEqual(fromCopper(137), { gp: 1, sp: 3, cp: 7 });
  assert.deepEqual(fromCopper(0), { gp: 0, sp: 0, cp: 0 });
});

test('a debt carries its sign on every term', () => {
  assert.deepEqual(fromCopper(-137), { gp: -1, sp: -3, cp: -7 });
});

test('the purse is starting minus spent plus the ledger', () => {
  const purse = computePurse({
    startingGold: 100, spentGold: 35,
    entries: [
      { ts: 1, delta: { gp: 120, sp: 0, cp: 0 }, note: 'dragon hoard' },
      { ts: 2, delta: { gp: -3, sp: -5, cp: 0 }, note: 'inn' },
    ],
  });
  assert.equal(purse.totalGp, 181.5);
  assert.deepEqual({ gp: purse.gp, sp: purse.sp, cp: purse.cp }, { gp: 181, sp: 5, cp: 0 });
  assert.deepEqual(purse.ledger, { gp: 117, sp: -5, cp: 0 });
});

test('silver and copper survive a fractional gear price', () => {
  // A 2.5 gp item and a 7 cp haul must not drift through floats.
  const purse = computePurse({
    startingGold: 10, spentGold: 2.5,
    entries: [{ ts: 1, delta: { gp: 0, sp: 0, cp: 7 } }],
  });
  assert.equal(purse.totalGp, 7.57);
  assert.deepEqual({ gp: purse.gp, sp: purse.sp, cp: purse.cp }, { gp: 7, sp: 5, cp: 7 });
});

test('a character with no ledger reads exactly as before', () => {
  const purse = computePurse({ startingGold: 680, spentGold: 200 });
  assert.equal(purse.totalGp, 480);
  assert.deepEqual(purse.ledger, { gp: 0, sp: 0, cp: 0 });
  assert.equal(formatCoins(purse), '480 gp');
});

test('the line only prints the coins that are there', () => {
  assert.equal(formatCoins({ gp: 0, sp: 4, cp: 2 }), '4 sp 2 cp');
  assert.equal(formatCoins({ gp: 0, sp: 0, cp: 0 }), '0 gp');
  assert.equal(formatCoins({ gp: 0, sp: 0, cp: 0 }, { zero: 'empty' }), 'empty');
  // The SHEET's line follows the reader's locale. Only the .dnd4e
  // CarriedMoney field is pinned to en-US (see carriedMoneyLine), because the
  // offline Character Builder cannot parse a French NBSP where it wants a
  // comma — so this assertion stays locale-agnostic on purpose.
  assert.equal(formatCoins({ gp: 1200, sp: 0, cp: 0 }), (1200).toLocaleString() + ' gp');
  assert.equal(carriedMoneyLine({ gp: 1200, sp: 0, cp: 0 }), '1,200 gp');
});

test('the ledger reads defensively out of a save', () => {
  assert.deepEqual(normalizeLedger(undefined), [], 'a legacy save carries no field');
  assert.deepEqual(normalizeLedger('nonsense'), []);
  const rows = normalizeLedger([
    { ts: 5, delta: { gp: '3', sp: null, cp: undefined }, note: '  loot  ' },
    { ts: 6, delta: { gp: 0, sp: 0, cp: 0 }, note: 'no-op' },
    null,
    { delta: { cp: 4 } },
  ]);
  assert.equal(rows.length, 2, 'the zero row and the junk row are dropped');
  assert.deepEqual(rows[0], { ts: 5, delta: { gp: 3, sp: 0, cp: 0 }, note: 'loot' });
  assert.deepEqual(rows[1], { ts: 0, delta: { gp: 0, sp: 0, cp: 4 } });
  for (const r of rows) {
    for (const v of Object.values(r.delta)) assert.notEqual(v, undefined);
    assert.ok(!('note' in r) || typeof r.note === 'string', 'never an undefined note (Firestore)');
  }
});

test('the ledger net is the entries as entered, un-normalised', () => {
  assert.deepEqual(sumLedger([
    { ts: 1, delta: { gp: 0, sp: 12, cp: 0 } },
    { ts: 2, delta: { gp: 1, sp: 0, cp: 0 } },
  ]), { gp: 1, sp: 12, cp: 0 });
  assert.deepEqual(sumLedger(null), { gp: 0, sp: 0, cp: 0 });
});
