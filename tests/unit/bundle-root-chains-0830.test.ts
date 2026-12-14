/**
 * 0.8.330 (ITbF1hcMmEYDz40rT8CF): a batch bundle response is split back into each root's own grant
 * chain before it is cached (packages/client/src/api/bundleRootChains.ts), mirroring the server's walk
 * (services/interpreter.ts getEntryBundles: `grant` nodes, 6 levels counting the root).
 *
 * Run: node --import tsx --test tests/unit/bundle-root-chains-0830.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rootGrantChain, splitBundleByRoot, BUNDLE_GRANT_DEPTH } from '../../packages/client/src/api/bundleRootChains.ts';

type E = { internalId: string; name: string; rules: Array<{ tag: 'grant' | 'select' | 'statadd'; attrs: Record<string, string> }> };
const grant = (name: string) => ({ tag: 'grant' as const, attrs: { name } });
const e = (id: string, ...grants: string[]): E => ({ internalId: id, name: id, rules: grants.map(grant) });

// One merged response for three roots: a race, a class and a feat — the shape a save restore asks for.
const merged: E[] = [
  e('RACE', 'GRANTS_RACE'), e('GRANTS_RACE', 'TRAIT_A', 'TRAIT_B', 'SHARED'), e('TRAIT_A'), e('TRAIT_B'),
  e('CLASS', 'GRANTS_CLASS'), e('GRANTS_CLASS', 'FEATURE_1', 'SHARED'), e('FEATURE_1'),
  e('SHARED'),
  e('FEAT'),
];

test('each root keeps only what its own grants reach', () => {
  const ids = (list: E[]) => list.map(x => x.internalId);
  assert.deepEqual(ids(rootGrantChain(merged, 'FEAT') as E[]), ['FEAT']);
  assert.deepEqual(new Set(ids(rootGrantChain(merged, 'RACE') as E[])), new Set(['RACE', 'GRANTS_RACE', 'TRAIT_A', 'TRAIT_B', 'SHARED']));
  assert.deepEqual(new Set(ids(rootGrantChain(merged, 'CLASS') as E[])), new Set(['CLASS', 'GRANTS_CLASS', 'FEATURE_1', 'SHARED']));
});

test('the union of the per-root chains is the merged response again', () => {
  const split = splitBundleByRoot(merged, ['RACE', 'CLASS', 'FEAT']);
  const union = new Set([...split.values()].flat().map(x => x.internalId));
  assert.deepEqual(union, new Set(merged.map(x => x.internalId)));
});

test('an id the response does not carry yields an empty chain (the server skips missing rows too)', () => {
  assert.deepEqual(rootGrantChain(merged, 'NOT_THERE'), []);
});

test('the depth cap matches the server: 6 levels counting the root', () => {
  assert.equal(BUNDLE_GRANT_DEPTH, 6);
  // L0 → L1 → … → L7: a single-id request stops after L5.
  const chain: E[] = Array.from({ length: 8 }, (_, i) => e(`L${i}`, ...(i < 7 ? [`L${i + 1}`] : [])));
  assert.deepEqual(rootGrantChain(chain, 'L0').map(x => x.internalId), ['L0', 'L1', 'L2', 'L3', 'L4', 'L5']);
  // …while a second root deeper in the chain still reaches past it in the same merged list.
  assert.deepEqual(rootGrantChain(chain, 'L2').map(x => x.internalId), ['L2', 'L3', 'L4', 'L5', 'L6', 'L7']);
});

test('grant cycles terminate', () => {
  const cyclic: E[] = [e('A', 'B'), e('B', 'A', 'C'), e('C')];
  assert.deepEqual(new Set(rootGrantChain(cyclic, 'A').map(x => x.internalId)), new Set(['A', 'B', 'C']));
});
