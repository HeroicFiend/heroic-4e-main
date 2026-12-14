/**
 * The 0.8.279 evening wave (Discord #site-help, #bug-reports, 2026-09-12):
 *
 *  1. krC9wzQEffqNwd0XZbds: the hero card printed "OPTIONAL-AREA:ID_FMP_POWER_1448 1/1" —
 *     the engine's bookkeeping pool for an encounter card's two sizes (heroSetup's `optional-area:` pool)
 *     rendered as if it were a resource. Internal pools stay off the card.
 *  2. A level-1 wizard carrying the homebrew "Magic Missile (Pre-Errata)" could not start a practice
 *     delve — "Could not refresh MM Wiz snapshot: derivation: Referenced homebrew or overlay requires isolated
 *     source support". The isolated snapshot runtime now serves `homebrew:` bundles from the save's own
 *     homebrewSnapshot entries; only overlays (rewrites of official elements) and references with no embedded
 *     body are still refused.
 *
 *  (The Powers bar hidden for a desktop delve host — same ticket — is a one-line visibility rule in
 *  VttPage.vue and is checked in the browser on the live site.)
 *
 * Run: node --import tsx --test tests/unit/delve-wave-20260912-evening.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poolChips, INTERNAL_POOL_KEY } from '../../packages/client/src/components/proving/engineUi.ts';
import { createCharacterSnapshotData } from '../../packages/client/src/api/characterSnapshotData.ts';
import { carryHomebrewSnapshot, checkHomebrewReferences, homebrewSnapshotSources } from '../../packages/client/src/utils/homebrewSnapshotSources.ts';

// ── 1. Internal pools ────────────────────────────────────────────────────────────────────────────────

test('the optional-area bookkeeping pool is not a hero-card chip; real pools still are', () => {
  const pools = { 'optional-area:ID_FMP_POWER_1448': 1, pp: 4 };
  const max = { 'optional-area:ID_FMP_POWER_1448': 1, pp: 6 };
  const chips = poolChips(pools, max);
  assert.deepEqual(chips.map(c => c.key), ['pp']);
  assert.equal(chips[0].label, 'PP');
  assert.equal(chips[0].value, 4);
  assert.equal(chips[0].max, 6);
  assert.ok(INTERNAL_POOL_KEY.test('optional-area:ID_FMP_POWER_9402'));
  assert.equal(INTERNAL_POOL_KEY.test('pp'), false);
  // A pool present only in the max map is still hidden when internal.
  assert.deepEqual(poolChips(undefined, { 'optional-area:X': 1 }), []);
});

// ── 2. Homebrew from the save's own snapshot ─────────────────────────────────────────────────────────

const MM = 'homebrew:samplePack0000000001:sampleEntry000000001';
const mmEntry = { internalId: MM, name: 'Magic Missile (Pre-Errata)', rules: [] as unknown[] };
const mmChild = { internalId: `${MM}#trait0`, name: 'Magic Missile (Pre-Errata) — trait', rules: [] as unknown[] };

function payloadWith(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 3, level: 1, classId: 'ID_FMP_CLASS_5', raceId: 'ID_FMP_RACE_7',
    selectedPowers: { 'At-Will:0': { id: MM, internalId: MM, name: 'Magic Missile (Pre-Errata)' } },
    homebrewSnapshot: { entries: [mmEntry, mmChild], packs: [{ id: 'samplePack0000000001', name: 'Pre-Errata Classics' }], snapshotAt: 1 },
    ...extra,
  };
}

test('homebrewSnapshotSources reads the embedded bundles, their roots, and any overlay targets', () => {
  const src = homebrewSnapshotSources(payloadWith());
  assert.deepEqual(src.entries.map(e => e.internalId), [MM, `${MM}#trait0`]);
  assert.deepEqual([...src.roots], [MM]);
  assert.equal(src.overlayTargets.size, 0);
  const withOverlay = homebrewSnapshotSources(payloadWith({ homebrewSnapshot: { entries: [mmEntry, { internalId: 'homebrew:p:o', targetId: 'ID_FMP_POWER_1', rules: [] }] } }));
  assert.deepEqual([...withOverlay.overlayTargets], ['ID_FMP_POWER_1']);
  // Junk in the snapshot is ignored, never served.
  assert.equal(homebrewSnapshotSources({ homebrewSnapshot: { entries: [null, 'x', { internalId: 'ID_OFFICIAL', rules: [] }, { internalId: MM }] } }).entries.length, 0);
});

test('a homebrew pick whose body the save embeds passes the reference check (the reporter\'s wizard)', () => {
  const entries = checkHomebrewReferences(payloadWith());
  assert.deepEqual(entries.map(e => e.internalId), [MM, `${MM}#trait0`]);
});

test('a homebrew pick with no embedded body, and any overlay target, are still refused', () => {
  assert.throws(() => checkHomebrewReferences(payloadWith({ homebrewSnapshot: { entries: [] } })), /not in the character's saved snapshot/);
  assert.throws(() => checkHomebrewReferences(payloadWith({
    paragonPathId: 'ID_FMP_PARAGON_PATH_1',
    homebrewSnapshot: { entries: [mmEntry, { internalId: 'homebrew:p:o', targetId: 'ID_FMP_PARAGON_PATH_1', rules: [] }] },
  })), /overlay requires isolated source support/);
  // A resolvedChoices value is a reference too.
  assert.throws(() => checkHomebrewReferences(payloadWith({ resolvedChoices: { 'Class Feature:X': 'homebrew:p:missing' } })), /not in the character's saved snapshot/);
});

test('the isolated runtime serves homebrew bundles from the snapshot and official ones from the API', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    calls.push(`${url.replace(/^.*\/api/, '/api')}:${(body.ids ?? []).join(',')}`);
    if (url.endsWith('/api/interpreter/entry-bundles')) {
      // The API knows nothing of homebrew: a homebrew id in the request would come back missing.
      const entries = (body.ids as string[]).filter(id => !id.startsWith('homebrew:')).map(id => ({ internalId: id, name: id, rules: [] }));
      return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  };
  const runtime = createCharacterSnapshotData({ fetch: fetcher, homebrewEntries: [mmEntry as never, mmChild as never] });
  try {
    const out = await runtime.loadEntryBundles([MM, 'ID_FMP_CLASS_5', `${MM}#trait0`]);
    assert.deepEqual(out.map(e => e.internalId).sort(), ['ID_FMP_CLASS_5', MM, `${MM}#trait0`]);
    // Only the official id went to the API.
    assert.deepEqual(calls, ['/api/interpreter/entry-bundles:ID_FMP_CLASS_5']);
    // Served copies are the runtime's own, not the caller's objects.
    assert.notEqual(out.find(e => e.internalId === MM), mmEntry);
    assert.equal(runtime.failures.length, 0);
    // A homebrew id with no snapshot body is a hard miss, recorded as a failure.
    await assert.rejects(runtime.loadEntryBundles(['homebrew:p:absent']), /Missing homebrew bundle root/);
    assert.ok(runtime.failures.some(f => /Missing homebrew bundle root/.test(f.message)));
  } finally {
    runtime.dispose();
  }
});

test("the derived payload keeps the save's homebrew snapshot, so the run clone can derive again at Start", () => {
  const input = payloadWith();
  const serialized = { version: 3, level: 1, selectedPowers: input.selectedPowers } as Record<string, unknown>;
  const out = carryHomebrewSnapshot(input, serialized);
  assert.deepEqual(out.homebrewSnapshot, input.homebrewSnapshot);
  assert.notEqual(out.homebrewSnapshot, input.homebrewSnapshot);
  // A serializer that produced its own snapshot wins; an input with no usable entries adds nothing.
  const own = { homebrewSnapshot: { entries: [mmEntry] } } as Record<string, unknown>;
  assert.equal(carryHomebrewSnapshot(input, own).homebrewSnapshot, own.homebrewSnapshot);
  assert.equal('homebrewSnapshot' in carryHomebrewSnapshot({ homebrewSnapshot: { entries: [] } }, { a: 1 }), false);
  assert.equal('homebrewSnapshot' in carryHomebrewSnapshot({}, { a: 1 }), false);
});
