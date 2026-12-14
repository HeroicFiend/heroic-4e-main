import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { readFileSync } from 'node:fs';
const sql = readFileSync(new URL('../../scripts/repair-aglarond-background.sql', import.meta.url), 'utf8');
const oldRules = JSON.parse(sql.split('$old$')[1]);
const fixedRules = JSON.parse(sql.split('$fixed$')[1]);

const ID = 'ID_FMP_BACKGROUND_2';
test('Aglarond curated bundle: bonus, language and class skill; recompute, restore and removal', async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setRace('ID_FMP_RACE_2'); // Dwarf, does not already know Elven.
  await store.setClass('ID_FMP_CLASS_9'); // Wizard, Perception not a class skill.
  const base = store.context.stats.get('Perception Misc') ?? 0;
  const bundle = [{ internalId: ID, name: 'Aglarond', elementType: 'Background', rules: oldRules }];
  store.backgroundName = ID;
  store.backgroundBundle = bundle;
  store.recompute();
  assert.equal(store.context.stats.get('Perception Misc'), base + 1);
  assert.ok(!store.languages.includes('Elven'), 'reported old data is missing Elven');
  assert.ok(!store.universalClassSkills.has('Perception'), 'reported old data is missing class skill');
  const fixedBundle = [{ ...bundle[0], rules: fixedRules }];
  store.backgroundBundle = fixedBundle;
  const check = () => {
    assert.equal(store.context.stats.get('Perception Misc'), base + 1);
    assert.equal(store.languages.filter(n => n === 'Elven').length, 1);
    assert.ok(store.universalClassSkills.has('Perception'));
    assert.ok(!store.context.trainedSkills.has('Perception'), 'class skill does not grant training');
    assert.ok(!store.pendingSelections.some(s => s.sourceEntryId === ID), 'fixed language needs no choice');
  };
  store.recompute();
  check();
  store.recompute();
  check();
  const saved = store.serializePayload();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/api/interpreter/entry-bundles') && init?.body?.toString().includes(ID)) {
      const response = await originalFetch(input, init);
      const data = await response.json();
      data.entries = [...data.entries.filter(e => e.internalId !== ID), ...fixedBundle];
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(input, init);
  };
  try {
    await store.restoreFromPayload(saved);
    check();
  } finally { globalThis.fetch = originalFetch; }
  await store.setBackground('');
  assert.equal(store.context.stats.get('Perception Misc') ?? 0, base);
  assert.ok(!store.languages.includes('Elven'));
  assert.ok(!store.universalClassSkills.has('Perception'));
});
