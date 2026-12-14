/**
 * 0.8.369 (WHpMxJ74): Sources presets live in the preferences store beside the Sources choices themselves, saved the same
 * way (the browser's stored preferences), so they follow the person exactly as the choices do. Through the real store:
 *  1. a saved preset is written beside `disabledSources` and read back by a fresh store;
 *  2. stored junk is cleaned on load (names trimmed, repeats and nameless entries dropped, at most 12);
 *  3. saving presets does not touch the Sources choices.
 * Invented source names only.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/source-presets-1214.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';

const KEY = 'heroic4e_prefs';

async function freshStore() {
  setActivePinia(createPinia());
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.ts');
  return usePreferencesStore();
}

test('a preset is saved beside the Sources choices and read back by a fresh store', async () => {
  localStorage.clear();
  localStorage.setItem(KEY, JSON.stringify({ disabledSources: ['Gazette 101'] }));
  const prefs = await freshStore();
  assert.deepEqual(prefs.disabledSources, ['Gazette 101']);
  assert.deepEqual(prefs.sourcePresets, []);
  const { savePreset } = await import('../../packages/client/src/utils/sourcePresets.ts');
  const r = savePreset(prefs.sourcePresets, ' Friday table ', ['Atlas of Cinders', 'Homebrew: Moth Court']);
  assert.ok(r.ok);
  if (r.ok) prefs.sourcePresets = r.presets;
  await nextTick();
  const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  assert.deepEqual(stored.sourcePresets, [{ name: 'Friday table', disabled: ['Atlas of Cinders', 'Homebrew: Moth Court'] }]);
  assert.deepEqual(stored.disabledSources, ['Gazette 101'], 'the Sources choices are untouched');

  const again = await freshStore();
  assert.deepEqual(again.sourcePresets, [{ name: 'Friday table', disabled: ['Atlas of Cinders', 'Homebrew: Moth Court'] }]);
});

test('stored junk is cleaned on load', async () => {
  localStorage.clear();
  localStorage.setItem(KEY, JSON.stringify({
    sourcePresets: [
      { name: '  Spaced   out  ', disabled: ['Book of Tides', 3] },
      { name: 'spaced out', disabled: [] },
      { name: '', disabled: ['x'] },
      'junk',
      ...Array.from({ length: 15 }, (_, i) => ({ name: `Set ${i}`, disabled: [] })),
    ],
  }));
  const prefs = await freshStore();
  assert.equal(prefs.sourcePresets.length, 12);
  assert.deepEqual(prefs.sourcePresets[0], { name: 'Spaced out', disabled: ['Book of Tides'] });
  localStorage.setItem(KEY, JSON.stringify({ sourcePresets: 'not a list' }));
  const other = await freshStore();
  assert.deepEqual(other.sourcePresets, []);
});
