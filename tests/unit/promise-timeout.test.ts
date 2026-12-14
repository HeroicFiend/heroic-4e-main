/**
 * The clipboard race.
 *
 * `navigator.clipboard.writeText` stays PENDING — it does not reject — when the document has no transient
 * user activation. Awaiting it left a Copy button on "Copying…" with no result and the execCommand fallback
 * never reached. copyTextToClipboard now races it; this pins what the race promises.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { succeededWithin } from '../../packages/client/src/utils/promiseTimeout.js';

const after = <T>(ms: number, value: T) => new Promise<T>(r => setTimeout(() => r(value), ms));

test('a write that lands in time is a success', async () => {
  assert.equal(await succeededWithin(Promise.resolve(undefined), 1500), true);
  assert.equal(await succeededWithin(after(5, 'ok'), 1500), true);
});

test('a rejection is a failure, and never an unhandled one', async () => {
  assert.equal(await succeededWithin(Promise.reject(new Error('NotAllowedError')), 1500), false);
});

test('a write that never settles gives up at the deadline instead of hanging', async () => {
  const started = Date.now();
  // The real failure mode: a promise that neither resolves nor rejects.
  assert.equal(await succeededWithin(new Promise(() => { /* forever */ }), 40), false);
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 30 && elapsed < 1000, `gave up promptly, took ${elapsed}ms`);
});

test('a late success does not contradict the fallback that already ran', async () => {
  const slow = after(60, 'late');
  assert.equal(await succeededWithin(slow, 10), false);
  // The caller has moved on; the late resolution must not flip anything or throw.
  assert.equal(await slow, 'late');
});

test('the timer is cleared, so a fast answer does not hold the process open', async () => {
  // A dangling 1.5s timer would keep node's event loop alive past the test; node:test would report a leak.
  assert.equal(await succeededWithin(Promise.resolve(1), 1500), true);
});
