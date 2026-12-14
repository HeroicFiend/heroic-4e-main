/**
 * 0.8.351 (B-RULES2, owed 27): stamp versions and the campaign table's bounded re-derivation (utils/stampVersion,
 * utils/refreshStamp) — owner only, outdated only, written back, bounded by a timeout.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareStampVersions, stampIsOutdated, stampVersionField } from '../../packages/client/src/utils/stampVersion.ts';
import { refreshedStampFor } from '../../packages/client/src/utils/refreshStamp.ts';

test('versions compare numerically; a stamp with none (pre-0.8.351) is outdated; no current version = never', () => {
  assert.equal(compareStampVersions('0.8.99', '0.8.351'), -1);
  assert.equal(compareStampVersions('0.8.351', '0.8.351'), 0);
  assert.equal(compareStampVersions('0.9.0', '0.8.351'), 1);
  assert.equal(compareStampVersions('dev', '0.8.351'), null);
  assert.equal(stampIsOutdated({ maxHp: 30 }, '0.8.351'), true);
  assert.equal(stampIsOutdated({ maxHp: 30, stampVersion: '0.8.350' }, '0.8.351'), true);
  assert.equal(stampIsOutdated({ maxHp: 30, stampVersion: '0.8.351' }, '0.8.351'), false);
  assert.equal(stampIsOutdated({ maxHp: 30 }, null), false, 'dev/tests: never');
  assert.equal(stampIsOutdated(undefined, '0.8.351'), false, 'no stamp: nothing to refresh');
  assert.deepEqual(stampVersionField('0.8.351'), { stampVersion: '0.8.351' });
  assert.deepEqual(stampVersionField(null), {});
});

const char = { id: 'c1', ownerUid: 'u1', payload: { version: 3 }, cachedStats: { maxHp: 30 } };
const resolved = (stamp: Record<string, unknown>) => async () => ({ status: 'resolved' as const, stamp });

test('the table re-derives an outdated stamp for its owner and writes it back', async () => {
  const writes: unknown[] = [];
  const fresh = await refreshedStampFor(char, 'u1', {
    current: '0.8.351', derive: resolved({ maxHp: 34, stampVersion: '0.8.351' }), write: async (id, s) => { writes.push([id, s]); },
  });
  assert.deepEqual(fresh, { maxHp: 34, stampVersion: '0.8.351' });
  assert.deepEqual(writes, [['c1', { maxHp: 34, stampVersion: '0.8.351' }]]);
});

test('not the owner, a current stamp, an unresolved derivation or a slow one: the saved stamp stands', async () => {
  let derived = 0;
  const derive = async () => { derived++; return { status: 'resolved' as const, stamp: { maxHp: 34 } }; };
  const write = async () => { throw new Error('must not write'); };
  assert.equal(await refreshedStampFor(char, 'someone-else', { current: '0.8.351', derive, write }), null);
  assert.equal(await refreshedStampFor({ ...char, cachedStats: { maxHp: 30, stampVersion: '0.8.351' } }, 'u1', { current: '0.8.351', derive, write }), null);
  assert.equal(derived, 0, 'nothing derived for either');
  assert.equal(await refreshedStampFor(char, 'u1', { current: '0.8.351', derive: async () => ({ status: 'unresolved' as const }), write }), null);
  const slowWrites: unknown[] = [];
  const slow = await refreshedStampFor(char, 'u1', {
    current: '0.8.351', timeoutMs: 20,
    derive: () => new Promise(r => setTimeout(() => r({ status: 'resolved', stamp: { maxHp: 35 } }), 80)),
    write: async (_id, s) => { slowWrites.push(s); },
  });
  assert.equal(slow, null, 'timed out: the caller goes on with the saved stamp');
  await new Promise(r => setTimeout(r, 120));
  assert.deepEqual(slowWrites, [{ maxHp: 35 }], 'the write still lands when the derivation finishes');
});
