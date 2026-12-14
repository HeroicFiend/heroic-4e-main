/**
 * 0.8.342 — Practiced Study, through the REAL store: migration 086 gives the feat the rule row it never had, and the
 * taken feat now evaluates — it is granted, and its `Free Martial Practices` line reaches the store's text properties,
 * where the Rituals step reads the free practice (RitualsSection; rendered in
 * tests/unit/practiced-study-free-practice-1016.test.ts).
 *
 * The feat's bundle is served as the migrated API serves it: the row 086 inserts, read from the migration.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
const PRACTICED_STUDY = 'ID_IWS_FEAT_MARTIALPOWER2-1';
const MIGRATION = readFileSync(new URL('../../packages/db/migrations/086_practiced_study_free_practice.sql', import.meta.url), 'utf8');
const RULES = JSON.parse(/'(\[\{"tag":"textstring".*?\}\])'::jsonb/.exec(MIGRATION)![1]);
const MIGRATED_ENTRY = { internalId: PRACTICED_STUDY, name: 'Practiced Study', elementType: 'Feat', rules: RULES };

function serveMigratedFeat() {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    const path = new URL(url, 'https://heroic4e.com').pathname;
    if (path === `/api/interpreter/entry-bundle/${encodeURIComponent(PRACTICED_STUDY)}` || path === `/api/interpreter/entry-bundle/${PRACTICED_STUDY}`) {
      return new Response(JSON.stringify({ entries: [MIGRATED_ENTRY], count: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const res = await inner(input, init);
    if (path !== '/api/interpreter/entry-bundles' || !res.ok) return res;
    const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
    const body = await res.json();
    if (ids.includes(PRACTICED_STUDY) && !(body.entries ?? []).some((e: Any) => e.internalId === PRACTICED_STUDY)) {
      body.entries = [...(body.entries ?? []), MIGRATED_ENTRY];
      body.count = body.entries.length;
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = inner; } };
}

test('a fighter who takes Practiced Study is granted it, and its free-practice line reaches the Rituals step', async () => {
  const net = serveMigratedFeat();
  try {
    setActivePinia(createPinia());
    localStorage.clear();
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
    const { parseFreePracticeBuckets, remainingFreePicks } = await import('../../packages/client/src/utils/ritualBudget.js');
    const store: Any = useBuilderV3Store();
    await store.init();
    await store.setClass(FIGHTER);
    store.setLevel?.(6);
    await store.setSelectedFeats([{ id: 'f1', internalId: PRACTICED_STUDY, name: 'Practiced Study' }]);
    store.recompute();
    assert.ok(store.grantedIds.has(PRACTICED_STUDY), 'the taken feat is evaluated and granted (it had no rule row before 086)');
    const line = store.textProperties.get('Free Martial Practices');
    assert.equal(line, 'You learn one martial practice of your level or lower.');
    // The step's budget (RitualsSection): one free practice of the character's level or lower.
    const buckets = parseFreePracticeBuckets(line, store.level);
    assert.deepEqual(remainingFreePicks(buckets, []), { totalLeft: 1, maxEligibleLevel: store.level });
    store.addRitual({ id: 'p1', internalId: 'ID_PROBE_PRACTICE', name: 'Probe Practice', level: 1, type: 'Martial Practice' });
    const spent = remainingFreePicks(buckets, store.acquiredRituals.filter((r: Any) => r.type === 'Martial Practice').map((r: Any) => r.level ?? 1));
    assert.equal(spent.totalLeft, 0);
  } finally { net.restore(); }
});

test('without the feat there is no free practice', async () => {
  const net = serveMigratedFeat();
  try {
    setActivePinia(createPinia());
    localStorage.clear();
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
    const store: Any = useBuilderV3Store();
    await store.init();
    await store.setClass(FIGHTER);
    store.recompute();
    assert.equal(store.textProperties.get('Free Martial Practices'), undefined);
  } finally { net.restore(); }
});
