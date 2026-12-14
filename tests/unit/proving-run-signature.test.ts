/**
 * provingRunSignature — the Start / late-join precommit comparison must see
 * the run's CONTENT and not the host's own liveness bookkeeping.
 *
 * Pass 68 evidence (rules-compiler/pass68-two-seat-diag.md): a two-seat
 * preparation ran 34.4s, the host's own 20s lease heartbeat rewrote
 * `proving.hostLease.ts` 16s into that window, the whole-block JSON compare
 * tripped, and `start()` threw 'The party or a character changed while
 * preparing. Please retry.' before writing anything — a lobby with no
 * `starting` marker and no `startError`. So: a hostLease change must NOT move
 * the signature; every content field still must.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { provingRunSignature } from '../../packages/client/src/proving/runSignature.js';
import type { ProvingBlock } from '../../packages/shared/src/proving/runTypes.js';

function block(overrides: Partial<ProvingBlock> = {}): ProvingBlock {
  return {
    mode: 'practice', tier: 'adventurer', level: 1, partySize: 2,
    seed: 1706024805, weekId: null, delveGenVersion: 7,
    state: 'lobby', currentRoom: 0,
    restsRemaining: 3, milestoneAwarded: false,
    rooms: [], spawnCells: [{ x: 1, y: 23 }, { x: 2, y: 24 }],
    mapId: 'sampleMap00000000001', result: null,
    companion: null, twist: null,
    hostLease: { clientId: 'tab-a', ts: { seconds: 1789132500, nanoseconds: 526000000 } },
    startedAt: null, endedAt: null,
    ...overrides,
  } as ProvingBlock;
}

test('the host renewing its own lease does not move the signature', () => {
  const atEntry = provingRunSignature(block());
  // One beat later: same tab, a fresh serverTimestamp.
  const oneBeatLater = provingRunSignature(block({
    hostLease: { clientId: 'tab-a', ts: { seconds: 1789132520, nanoseconds: 706000000 } },
  }));
  assert.equal(oneBeatLater, atEntry);
});

test('the latency-compensated local echo (ts still null) does not move it either', () => {
  const atEntry = provingRunSignature(block());
  const localEcho = provingRunSignature(block({ hostLease: { clientId: 'tab-a', ts: null } }));
  assert.equal(localEcho, atEntry);
});

test('a lease handover or a missing lease does not move it — hasLease() guards that, not this', () => {
  const atEntry = provingRunSignature(block());
  assert.equal(provingRunSignature(block({ hostLease: { clientId: 'tab-b', ts: { seconds: 1789132520, nanoseconds: 0 } } })), atEntry);
  assert.equal(provingRunSignature(block({ hostLease: null })), atEntry);
  const { hostLease: _dropped, ...withoutLease } = block();
  assert.equal(provingRunSignature(withoutLease as ProvingBlock), atEntry);
});

test('every content field still moves the signature', () => {
  const atEntry = provingRunSignature(block());
  const changes: Array<[string, Partial<ProvingBlock>]> = [
    ['seed', { seed: 999 }],
    ['level', { level: 4 }],
    ['state', { state: 'active' }],
    ['companion', { companion: { key: 'hireling-guard' } }],
    ['twist', { twist: { key: 'gloom', name: 'Gloom', note: 'dim light' } }],
    ['partySize', { partySize: 3 }],
    ['mode', { mode: 'gauntlet' }],
    ['tier', { tier: 'veteran' }],
    ['currentRoom', { currentRoom: 2 }],
    ['restsRemaining', { restsRemaining: 2 }],
    ['mapId', { mapId: 'another-map' }],
    ['spawnCells', { spawnCells: [{ x: 9, y: 9 }] }],
    ['starting', { starting: { clientId: 'tab-a', ts: null } }],
    ['startError', { startError: 'boom' }],
  ];
  for (const [name, patch] of changes) {
    assert.notEqual(provingRunSignature(block(patch)), atEntry, `${name} must change the signature`);
  }
});

test('the order Firestore hands the map back in is not content', () => {
  // One unchanged run, three key orders — exactly what a solo Start saw on
  // 2026-09-18 as the local write was acked mid-preparation. The old
  // stringify read each as a different run and refused the Start.
  const atEntry = provingRunSignature(block());
  const b = block();
  const reversed = Object.fromEntries(Object.entries(b).reverse()) as ProvingBlock;
  assert.equal(provingRunSignature(reversed), atEntry, 'a re-ordered block is the same run');
  const shuffled = Object.fromEntries(
    Object.entries(b).sort((x, y) => x[0].length - y[0].length || x[0].localeCompare(y[0])),
  ) as ProvingBlock;
  assert.equal(provingRunSignature(shuffled), atEntry);
  // Nested maps re-order too (twist, companion, the room rows).
  const nested = block({ twist: { name: 'Gloom', note: 'dim light', key: 'gloom' } });
  const nestedOther = block({ twist: { key: 'gloom', name: 'Gloom', note: 'dim light' } });
  assert.equal(provingRunSignature(nested), provingRunSignature(nestedOther));
  // An array's own order is content and still moves it.
  assert.notEqual(
    provingRunSignature(block({ spawnCells: [{ x: 2, y: 24 }, { x: 1, y: 23 }] })),
    atEntry, 'the spawn order is content');
});

test('null and undefined are handled without throwing', () => {
  assert.equal(provingRunSignature(null), 'null');
  assert.equal(provingRunSignature(undefined), 'null');
});
