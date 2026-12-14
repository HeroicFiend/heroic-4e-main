/**
 * 0.8.368 (server hardening): the Proving Grounds weekly seed switches from the public legacy constant to a real
 * secret at a week boundary (packages/server/src/util/provingWeekSeed.ts). Rows: two pinned seeds computed from the
 * legacy constant; weeks before FROM keep them; FROM and later differ and depend on the secret; the year boundary
 * (2026 has a week 53); both variables unset, and either one alone, behave exactly as before; a malformed FROM throws.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  LEGACY_WEEK_SECRET, makeWeekSeedFor, parseIsoWeekId, resolveWeekSecretConfig, weekSecretFor,
} from '../../packages/server/src/util/provingWeekSeed.js';

/** Seeds computed once from the legacy constant (HMAC-SHA256, first four bytes big-endian) — pinned, not derived. */
const PINNED_LEGACY = { '2026-W36': 1760653406, '2026-W50': 4042840484, '2026-W53': 3658357938, '2027-W01': 3749802853 };

const hmac = (secret: string, weekId: string) => createHmac('sha256', secret).update(weekId).digest().readUInt32BE(0);

test('the legacy constant and the pinned seeds', () => {
  assert.equal(LEGACY_WEEK_SECRET, 'heroic4e-proving-grounds-v1');
  for (const [wk, seed] of Object.entries(PINNED_LEGACY)) assert.equal(hmac(LEGACY_WEEK_SECRET, wk), seed, wk);
});

test('both variables unset: every week keeps today\'s seed', () => {
  const seed = makeWeekSeedFor(resolveWeekSecretConfig({}));
  for (const [wk, pinned] of Object.entries(PINNED_LEGACY)) assert.equal(seed(wk), pinned, wk);
  assert.equal(seed('not-a-week'), hmac(LEGACY_WEEK_SECRET, 'not-a-week'), 'any string, as before');
  const blankFrom = makeWeekSeedFor(resolveWeekSecretConfig({ PROVING_WEEK_SECRET_FROM: '' }));
  assert.equal(blankFrom('2026-W50'), PINNED_LEGACY['2026-W50']);
});

test('the route\'s weekSeedFor, with neither variable in the environment, equals the pinned seeds', async () => {
  delete process.env.PROVING_WEEK_SECRET;
  delete process.env.PROVING_WEEK_SECRET_FROM;
  const { weekSeedFor } = await import('../../packages/server/src/routes/proving.js');
  assert.equal(weekSeedFor('2026-W36'), PINNED_LEGACY['2026-W36']);
  assert.equal(weekSeedFor('2026-W50'), PINNED_LEGACY['2026-W50']);
});

test('either variable alone behaves exactly as before (secret alone keys every week; FROM alone changes nothing)', () => {
  const warnings: string[] = [];
  const secretOnly = makeWeekSeedFor(resolveWeekSecretConfig({ PROVING_WEEK_SECRET: 's3cret' }, m => warnings.push(m)));
  assert.equal(secretOnly('2026-W36'), hmac('s3cret', '2026-W36'));
  assert.equal(secretOnly('2027-W01'), hmac('s3cret', '2027-W01'));
  const fromOnly = makeWeekSeedFor(resolveWeekSecretConfig({ PROVING_WEEK_SECRET_FROM: '2026-W51' }, m => warnings.push(m)));
  assert.equal(fromOnly('2026-W36'), PINNED_LEGACY['2026-W36']);
  assert.equal(fromOnly('2027-W01'), PINNED_LEGACY['2027-W01']);
  assert.equal(warnings.length, 2, 'both half-configured cases warn');
});

test('weeks before FROM keep the legacy seed; FROM and later use the secret and depend on it', () => {
  const a = makeWeekSeedFor(resolveWeekSecretConfig({ PROVING_WEEK_SECRET: 'secret-a', PROVING_WEEK_SECRET_FROM: '2026-W51' }));
  const b = makeWeekSeedFor(resolveWeekSecretConfig({ PROVING_WEEK_SECRET: 'secret-b', PROVING_WEEK_SECRET_FROM: '2026-W51' }));
  assert.equal(a('2026-W36'), PINNED_LEGACY['2026-W36']);
  assert.equal(a('2026-W50'), PINNED_LEGACY['2026-W50'], 'the week before FROM is untouched');
  assert.equal(b('2026-W50'), PINNED_LEGACY['2026-W50']);
  for (const wk of ['2026-W51', '2026-W52', '2026-W53', '2027-W01', '2030-W10']) {
    assert.equal(a(wk), hmac('secret-a', wk), wk);
    assert.notEqual(a(wk), hmac(LEGACY_WEEK_SECRET, wk), `${wk} differs from the public seed`);
    assert.notEqual(a(wk), b(wk), `${wk} depends on the secret`);
  }
});

test('the year boundary: 2026-W53 sits before 2027-W01, and FROM in one year orders weeks of the next', () => {
  const fromNewYear = { mode: 'switch' as const, secret: 'k', fromWeekId: '2027-W01' };
  assert.equal(weekSecretFor(fromNewYear, '2026-W53'), LEGACY_WEEK_SECRET);
  assert.equal(weekSecretFor(fromNewYear, '2026-W52'), LEGACY_WEEK_SECRET);
  assert.equal(weekSecretFor(fromNewYear, '2027-W01'), 'k');
  assert.equal(weekSecretFor(fromNewYear, '2027-W02'), 'k');
  const fromW53 = { mode: 'switch' as const, secret: 'k', fromWeekId: '2026-W53' };
  assert.equal(weekSecretFor(fromW53, '2026-W52'), LEGACY_WEEK_SECRET);
  assert.equal(weekSecretFor(fromW53, '2026-W53'), 'k');
  assert.equal(weekSecretFor(fromW53, '2027-W01'), 'k');
  assert.equal(weekSecretFor(fromW53, '2025-W52'), LEGACY_WEEK_SECRET);
  const fromW02 = { mode: 'switch' as const, secret: 'k', fromWeekId: '2027-W02' };
  assert.equal(weekSecretFor(fromW02, '2026-W53'), LEGACY_WEEK_SECRET);
  assert.equal(weekSecretFor(fromW02, '2027-W01'), LEGACY_WEEK_SECRET);
  assert.equal(weekSecretFor(fromW02, '2028-W01'), 'k');
});

test('a week id that is not a real ISO week never gets the public constant once the switch is on', () => {
  const cfg = { mode: 'switch' as const, secret: 'k', fromWeekId: '2027-W01' };
  for (const odd of ['2025-W53', '2026-W5', '2026-W00', '2026-w50', ' 2026-W50', '2026-W50x', 'test-week', '']) {
    assert.equal(weekSecretFor(cfg, odd), 'k', JSON.stringify(odd));
  }
});

test('parseIsoWeekId: the exact shape and a week that exists', () => {
  assert.deepEqual(parseIsoWeekId('2026-W53'), { year: 2026, week: 53 });
  assert.deepEqual(parseIsoWeekId('2027-W01'), { year: 2027, week: 1 });
  assert.equal(parseIsoWeekId('2025-W53'), null, '2025 has 52 weeks');
  assert.equal(parseIsoWeekId('2026-W54'), null);
  assert.equal(parseIsoWeekId('2026-W00'), null);
  assert.equal(parseIsoWeekId('2026W50'), null);
  assert.equal(parseIsoWeekId(202650), null);
});

test('a malformed FROM, or FROM with an empty secret, throws at startup', () => {
  for (const bad of ['2026-W5', '2026-52', 'W52', 'next week', '2025-W53', '2026-W54']) {
    assert.throws(() => resolveWeekSecretConfig({ PROVING_WEEK_SECRET: 'k', PROVING_WEEK_SECRET_FROM: bad }), /PROVING_WEEK_SECRET_FROM/, bad);
    assert.throws(() => resolveWeekSecretConfig({ PROVING_WEEK_SECRET_FROM: bad }), /PROVING_WEEK_SECRET_FROM/, `${bad} without a secret`);
  }
  assert.throws(() => resolveWeekSecretConfig({ PROVING_WEEK_SECRET: '', PROVING_WEEK_SECRET_FROM: '2026-W51' }), /empty/);
  assert.deepEqual(resolveWeekSecretConfig({ PROVING_WEEK_SECRET: 'k', PROVING_WEEK_SECRET_FROM: ' 2026-W51 ' }),
    { mode: 'switch', secret: 'k', fromWeekId: '2026-W51' });
});
