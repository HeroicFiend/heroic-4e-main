/**
 * Lane-4 adversarial probe for the coin ledger
 * (packages/client/src/utils/coinLedger.ts), beyond what
 * tests/unit/coin-ledger.test.ts already pins.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLedger, computePurse, fromCopper, formatCoins } from '../../packages/client/src/utils/coinLedger.js';

test('normalizeLedger on junk: strings, numbers, arrays, null rows are all dropped, never thrown', () => {
  const out = normalizeLedger([
    'a string row',
    42,
    null,
    undefined,
    ['nested', 'array'],
    true,
    { delta: { gp: 1, sp: 2, cp: 3 }, ts: 1000, note: 'good row' },
  ]);
  assert.equal(out.length, 1, 'only the one well-formed row should survive');
  assert.deepEqual(out[0], { ts: 1000, delta: { gp: 1, sp: 2, cp: 3 }, note: 'good row' });
});

test('normalizeLedger: missing delta, non-string note, and an all-zero delta all drop the row (or the key) cleanly', () => {
  const out = normalizeLedger([
    { ts: 1, note: 'no delta at all' },
    { ts: 2, delta: {}, note: 'empty delta object' },
    { ts: 3, delta: { gp: 0, sp: 0, cp: 0 }, note: 'explicit zero delta' },
    { ts: 4, delta: { gp: 5 }, note: 12345 }, // non-string note
    { ts: 5, delta: { gp: -3, sp: -2.9, cp: 7.1 } }, // negative + float, no note
  ]);
  // Rows 1-3 are net zero-value and are dropped by design.
  assert.equal(out.length, 2);
  const withBadNote = out.find(r => r.ts === 4)!;
  assert.ok(withBadNote, 'row 4 (gp:5) must survive');
  assert.equal(Object.prototype.hasOwnProperty.call(withBadNote, 'note'), false,
    'a non-string note must be omitted entirely, not stored as garbage');
  assert.equal(JSON.stringify(withBadNote).includes('undefined'), false);

  const floaty = out.find(r => r.ts === 5)!;
  assert.ok(floaty);
  // int() truncates (Math.trunc), it does not round.
  assert.deepEqual(floaty.delta, { gp: -3, sp: -2, cp: 7 }, 'floats truncate toward zero, not round');
  assert.equal(Object.prototype.hasOwnProperty.call(floaty, 'note'), false);
});

test('normalizeLedger never yields an undefined value under any key, across every row', () => {
  const out = normalizeLedger([
    { ts: 'not-a-number', delta: { gp: '7' as unknown as number, sp: null, cp: undefined } },
    { delta: { gp: 1 } }, // ts missing entirely
  ]);
  for (const row of out) {
    for (const [k, v] of Object.entries(row)) {
      assert.notEqual(v, undefined, `key "${k}" must never be undefined`);
    }
    for (const [k, v] of Object.entries(row.delta)) {
      assert.notEqual(v, undefined, `delta.${k} must never be undefined`);
    }
  }
  assert.equal(out[0].ts, 0, 'an unparsable ts falls back to 0, not NaN');
  assert.equal(out[0].delta.gp, 7, 'a numeric STRING delta still coerces (Number("7") = 7)');
});

test('purse math: starting 100gp, spent 37.5gp, ledger [+3gp5sp, -12cp]', () => {
  const purse = computePurse({
    startingGold: 100,
    spentGold: 37.5,
    entries: [
      { ts: 1, delta: { gp: 3, sp: 5, cp: 0 } },
      { ts: 2, delta: { gp: 0, sp: 0, cp: -12 } },
    ],
  });
  // 100 - 37.5 = 62.50gp; ledger nets +3.50gp - 0.12gp = +3.38gp; total 65.88gp
  assert.equal(purse.gp, 65);
  assert.equal(purse.sp, 8);
  assert.equal(purse.cp, 8);
  assert.equal(purse.totalGp, 65.88);
  assert.deepEqual(purse.ledger, { gp: 3, sp: 5, cp: -12 });
});

test('purse math: large values do not drift under floating point', () => {
  const purse = computePurse({ startingGold: 1_000_000, spentGold: 333_333.33, entries: [] });
  // NOTE: a naive `1_000_000 - 333_333.33` in JS float math gives
  // 666666.6699999999, not 666666.67 — computePurse's round-trip through
  // integer copper is what protects it from that drift. This assertion
  // checks the CORRECT value, not the naive float subtraction (an earlier
  // draft of this probe asserted against the naive value and failed,
  // which was the test being wrong, not the code — see report).
  assert.equal(purse.totalGp, 666666.67);
  // Reconstructing from the split parts in COPPER (integer) math must
  // reproduce the same total — note this deliberately does NOT reconstruct
  // via `gp + sp/10 + cp/100` in floating point: 666666 + 0.6 + 0.07 itself
  // drifts to 666666.6699999999 in JS float math, same root cause as the
  // NOTE above, just relocated into the assertion instead of the code under
  // test. That would be re-discovering JS's float representation, not
  // testing computePurse.
  assert.equal(purse.gp * 100 + purse.sp * 10 + purse.cp, Math.round(purse.totalGp * 100));
});

test('the builder budget with a large negative ledger entry: purse goes negative, sign is consistent across gp/sp/cp', () => {
  const purse = computePurse({
    startingGold: 50,
    spentGold: 0,
    entries: [{ ts: 1, delta: { gp: -200, sp: 0, cp: 0 } }],
  });
  // 50gp - 200gp = -150gp. No floor at zero — the ledger can carry a debt.
  assert.equal(purse.totalGp, -150);
  assert.equal(purse.gp, -150);
  // RESOLVED in the 0.8.314 fix round: the sp/cp terms used to come back as
  // NEGATIVE ZERO (`-0`) whenever the whole amount was negative, because
  // fromCopper did `sign * sp` and `-1 * 0 === -0` in JS. Invisible in every
  // display path, but `Object.is` / `assert.strict.equal` / a shallow
  // reactivity comparison would not treat it as a fresh `0`. fromCopper adds
  // `+ 0` to each term now.
  assert.equal(Object.is(purse.sp, -0), false, 'a zero term is a plain 0, never -0');
  assert.equal(Object.is(purse.cp, -0), false);
  assert.deepEqual({ gp: purse.gp, sp: purse.sp, cp: purse.cp }, { gp: -150, sp: 0, cp: 0 });
  assert.equal(purse.sp == 0, true, 'loose/display equality is unaffected either way');
  // fromCopper's own contract: every non-zero term shares the sign.
  const mixed = fromCopper(-125); // -1gp -2sp -5cp, i.e. -1.25gp as one debt
  assert.equal(mixed.gp, -1);
  assert.equal(mixed.sp, -2);
  assert.equal(mixed.cp, -5);
  // formatCoins renders the negative purse without throwing, using the
  // locale minus sign rather than a doubled sign or "NaN".
  const text = formatCoins(purse);
  assert.ok(!/nan/i.test(text), `must not print NaN — got "${text}"`);
  assert.ok(text.includes('-150'), `must show the negative amount — got "${text}"`);
});

test('formatCoins zero-suppresses sp/cp when they are zero, and honors the zero override', () => {
  assert.equal(formatCoins({ gp: 480, sp: 0, cp: 0 }), '480 gp');
  assert.equal(formatCoins({ gp: 0, sp: 0, cp: 0 }), '0 gp');
  assert.equal(formatCoins({ gp: 0, sp: 0, cp: 0 }, { zero: 'Empty purse' }), 'Empty purse');
});
