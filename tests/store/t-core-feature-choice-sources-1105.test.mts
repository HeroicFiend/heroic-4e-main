/**
 * 0.8.351 (T-CORE, wUohtD6UvuwZeHzU1jrQ, Nov 5): "Filtered to 'core', but character class features still show
 * some non-core: Psion has 'Shaper Focus' which is Psionic Power; Monk has Desert Wind, Eternal Tide, Iron Soul which
 * are all non-core; Battlemind has 'Persistent Harrier', Wild Focus which are non-core."
 *
 * Driven through the REAL builder store and the REAL Sources filter ("Core books only" preset, useSourceFilter): each
 * class's feature choice (the store's pending `Class Feature` selection) is listed the way the Class step lists it —
 * the category-options response, the option books (looked up through entry-details when the response does not name
 * them, as a cached pre-0.8.351 response would not), then utils/choiceSourceFilter.ts with the pick already made.
 * Books (prod, Nov 5): Shaper Focus, Persistent Harrier, Iron Soul = Psionic Power; Desert Wind, Eternal Tide = Heroes
 * of the Elemental Chaos; Wild Focus = Dark Sun Campaign Setting; the rest Player's Handbook 3.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/t-core-feature-choice-sources-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const PSION = 'ID_FMP_CLASS_437';
const MONK = 'ID_FMP_CLASS_362';
const BATTLEMIND = 'ID_FMP_CLASS_124';
const DISCIPLINE_FOCUS = 'ID_FMP_CLASS_FEATURE_1810';
const MONASTIC_TRADITION = 'ID_FMP_CLASS_FEATURE_1543';
const PSIONIC_STUDY = 'ID_FMP_CLASS_FEATURE_2175';
const SHAPER_FOCUS = 'ID_FMP_CLASS_FEATURE_3097';

async function freshStore(classId: string) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(classId);
  store.recompute();
  return store;
}

/** The "Core books only" preset, through the real composable (as the Sources modal applies it). */
async function coreOnlyExcluded(): Promise<ReadonlySet<string>> {
  const { useSourceFilter, sourcesReady } = await import('../../packages/client/src/composables/useSourceFilter.js');
  await sourcesReady();
  const scope = effectScope();
  const sf: Any = scope.run(() => useSourceFilter());
  sf.applyPreset('core');
  const set = sf.excludedSourceSet.value as ReadonlySet<string>;
  scope.stop();
  return set;
}

/** The feature choice as the Class step lists it under the given filter. */
async function listed(store: Any, featureId: string, excluded: ReadonlySet<string>, showAll = false) {
  const sel = store.pendingSelections.find((s: Any) => s.selectionType === 'Class Feature' && s.sourceEntryId === featureId);
  assert.ok(sel, `the store asks for the ${featureId} choice (pending: ${store.pendingSelections.map((s: Any) => `${s.selectionType}:${s.sourceEntryId}`).join(', ')})`);
  const key = `Class Feature:${featureId}`;
  const res = await fetch(`/api/interpreter/category-options/${encodeURIComponent(sel.category)}?type=${encodeURIComponent('Class Feature')}`);
  const options = ((await res.json()).options ?? []) as Array<{ internalId: string; name: string; sourceBook?: string | null }>;
  const src = await import('../../packages/client/src/composables/choiceOptionSources.js');
  src.rememberChoiceOptionSources(options);
  await src.ensureChoiceOptionSources(options.filter(o => !('sourceBook' in o)).map(o => o.internalId));
  const { partitionChoiceOptionsBySources } = await import('../../packages/client/src/utils/choiceSourceFilter.js');
  const part = partitionChoiceOptionsBySources(
    options.map(o => ({ id: o.internalId, name: o.name })),
    src.choiceOptionSourceBook, excluded, store.resolvedChoices[key] ?? null, showAll, !!sel.optional,
  );
  return {
    names: part.options.map(o => o.name).sort(),
    labelled: part.options.filter(o => o.outsideSources).map(o => `${o.name} (${o.outsideSources})`).sort(),
    hidden: part.hiddenCount,
    allOutside: part.allOutside,
  };
}

test('psion with Shaper Focus already chosen: core-only keeps the pick (labelled Psionic Power), lists the two PHB3 focuses', async () => {
  const store = await freshStore(PSION);
  const key = `Class Feature:${DISCIPLINE_FOCUS}`;
  await store.resolveChoice(key, SHAPER_FOCUS);
  store.recompute();
  const excluded = await coreOnlyExcluded();
  assert.ok(excluded.has('Psionic Power') && !excluded.has("Player's Handbook 3"), 'core-only switches Psionic Power off, PHB3 on');

  const l = await listed(store, DISCIPLINE_FOCUS, excluded);
  assert.deepEqual(l.names, ['Shaper Focus', 'Telekinesis Focus', 'Telepathy Focus'], 'the pick made stays in the list');
  assert.deepEqual(l.labelled, ['Shaper Focus (Psionic Power)'], 'and is labelled with its book');
  assert.equal(l.hidden, 0);
  // The store never drops it: the choice and what it grants survive a recompute under the filter.
  assert.equal(store.resolvedChoices[key], SHAPER_FOCUS, 'the saved pick is kept');
  assert.ok(store.serializePayload().resolvedChoices[key] === SHAPER_FOCUS, 'and saved');

  // Cleared, the non-core focus is hidden (one hidden), the two PHB3 focuses remain.
  store.clearChoice(key);
  store.recompute();
  const after = await listed(store, DISCIPLINE_FOCUS, excluded);
  assert.deepEqual(after.names, ['Telekinesis Focus', 'Telepathy Focus']);
  assert.equal(after.hidden, 1);
});

test('monk, nothing chosen: core-only lists Centered Breath and Stone Fist, hides 3; "Show them" lists all 5 with the 3 labelled', async () => {
  const store = await freshStore(MONK);
  const excluded = await coreOnlyExcluded();
  const l = await listed(store, MONASTIC_TRADITION, excluded);
  assert.deepEqual(l.names, ['Centered Breath', 'Stone Fist']);
  assert.equal(l.hidden, 3, 'Desert Wind, Eternal Tide, Iron Soul hidden');
  assert.equal(l.allOutside, false);

  const all = await listed(store, MONASTIC_TRADITION, excluded, true);
  assert.deepEqual(all.names, ['Centered Breath', 'Desert Wind', 'Eternal Tide', 'Iron Soul', 'Stone Fist']);
  assert.deepEqual(all.labelled, [
    'Desert Wind (Heroes of the Elemental Chaos)', 'Eternal Tide (Heroes of the Elemental Chaos)', 'Iron Soul (Psionic Power)',
  ]);
  assert.equal(all.hidden, 0);

  // No filter: the list as before 0.8.351, nothing labelled.
  const none = await listed(store, MONASTIC_TRADITION, new Set());
  assert.equal(none.names.length, 5);
  assert.deepEqual(none.labelled, []);
});

test('battlemind with Battle Resilience chosen: core-only hides Persistent Harrier and Wild Focus', async () => {
  const store = await freshStore(BATTLEMIND);
  const excluded = await coreOnlyExcluded();
  const opts = await listed(store, PSIONIC_STUDY, excluded, true);
  const battleRes = opts.names.find(n => n === 'Battle Resilience');
  assert.ok(battleRes, `Battle Resilience is offered (${opts.names.join(', ')})`);
  const res = await fetch(`/api/interpreter/category-options/${PSIONIC_STUDY}?type=${encodeURIComponent('Class Feature')}`);
  const id = ((await res.json()).options as Array<{ internalId: string; name: string }>).find(o => o.name === 'Battle Resilience')!.internalId;
  await store.resolveChoice(`Class Feature:${PSIONIC_STUDY}`, id);
  store.recompute();

  const l = await listed(store, PSIONIC_STUDY, excluded);
  assert.deepEqual(l.names, ['Battle Resilience', 'Speed of Thought']);
  assert.deepEqual(l.labelled, []);
  assert.equal(l.hidden, 2, 'Persistent Harrier (Psionic Power) and Wild Focus (Dark Sun Campaign Setting)');
  assert.deepEqual(opts.labelled, ['Persistent Harrier (Psionic Power)', 'Wild Focus (Dark Sun Campaign Setting)']);
});

test('a 0.8.351 response that names each book needs no entry-details lookup; an unknown book keeps its option', async () => {
  const src = await import('../../packages/client/src/composables/choiceOptionSources.js');
  src.resetChoiceOptionSources();
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (...a: Parameters<typeof fetch>) => { calls++; return realFetch(...a); }) as typeof fetch;
  try {
    src.rememberChoiceOptionSources([
      { internalId: 'ID_X_CORE', sourceBook: "Player's Handbook 3" },
      { internalId: 'ID_X_PP', sourceBook: 'Psionic Power' },
      { internalId: 'ID_X_NONE', sourceBook: null },
    ]);
    await src.ensureChoiceOptionSources(['ID_X_CORE', 'ID_X_PP', 'ID_X_NONE']);
    assert.equal(calls, 0, 'every book was named: no lookup');
  } finally { globalThis.fetch = realFetch; }
  const { partitionChoiceOptionsBySources } = await import('../../packages/client/src/utils/choiceSourceFilter.js');
  const part = partitionChoiceOptionsBySources(
    [{ id: 'ID_X_CORE' }, { id: 'ID_X_PP' }, { id: 'ID_X_NONE' }, { id: 'ID_X_UNKNOWN' }],
    src.choiceOptionSourceBook, new Set(['Psionic Power']),
  );
  assert.deepEqual(part.options.map(o => o.id), ['ID_X_CORE', 'ID_X_NONE', 'ID_X_UNKNOWN'], 'no book / not known yet: kept');
  assert.equal(part.hiddenCount, 1);
});
