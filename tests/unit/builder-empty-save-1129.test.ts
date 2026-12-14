/**
 * (jSwkUxBA): "Saving an empty character soft-locks the character builder." The signed-in save refused a
 * character with no race and no class by writing the refusal into the store's page-level `error`; BuilderPage draws that
 * error INSTEAD of the builder, `reset()` (New) never cleared it and Retry called `init()`, which returns at once when
 * the data is loaded — so every new character met the same error until a reload. A refusal is now `saveError` (a toast),
 * reset clears both, and Retry on a loaded store drops the message.
 *
 * Run: node --import tsx --test tests/unit/builder-empty-save-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { emptySaveRefusal, retryAction } from '../../packages/client/src/utils/builderSaveGuard.ts';

const store = fs.readFileSync(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../../packages/client/src/pages/BuilderPage.vue', import.meta.url), 'utf8');

test('an empty character is refused with a sentence naming what is missing; race or class alone is enough', () => {
  const msg = emptySaveRefusal({ raceInternalId: null, classInternalId: null });
  assert.ok(msg && /no race and no class/.test(msg), String(msg));
  assert.equal(emptySaveRefusal({ raceInternalId: 'ID_FMP_RACE_1', classInternalId: null }), null);
  assert.equal(emptySaveRefusal({ raceInternalId: undefined, classInternalId: 'ID_FMP_CLASS_1' }), null);
});

test('Retry on a loaded builder clears the message instead of calling a no-op init', () => {
  assert.equal(retryAction(true), 'clear');
  assert.equal(retryAction(false), 'init');
});

test('save() never writes the page-level error; reset() clears error and saveError', () => {
  const saveBody = store.slice(store.indexOf('async function save(): Promise<string | null>'), store.indexOf('async function restoreFromPayload('));
  assert.ok(saveBody.length > 200);
  assert.doesNotMatch(saveBody, /\berror\.value\s*=/, 'save() must not set the page-level error');
  assert.match(saveBody, /emptySaveRefusal\(/);
  assert.match(saveBody, /saveError\.value = refusal/);
  const resetBody = store.slice(store.indexOf('function reset() {'), store.indexOf('function reset() {') + 400);
  assert.match(resetBody, /error\.value = null;/);
  assert.match(resetBody, /saveError\.value = null;/);
});

test('the page refuses before the name prompt, never toasts "saved" on a failed save, and Retry is not store.init()', () => {
  const fn = page.slice(page.indexOf('async function saveCharacter()'), page.indexOf('function retryBuilder()'));
  assert.ok(fn.indexOf('emptySaveRefusal(') < fn.indexOf('promptDialog('), 'refusal before the name prompt');
  assert.match(fn, /if \(!savedId\)/);
  assert.match(page, /@click="retryBuilder"/);
  assert.doesNotMatch(page, /@click="store\.init\(\)"/);
});
