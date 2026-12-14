/**
 * lane V (telemetry, Nov 22–29): the clusters this lane could act on.
 *  - "API 404: /api/interpreter/entry-bundles" / "Failed to fetch" on /sheet: the reload recovery and the ?load= link
 *    had no catch — the failure is now said.
 *  - "Failed to fetch" / "Load failed" from the builder's Class step: the pick's rules request had no catch, and the
 *    class stayed marked as picked with no rules (a second pick did nothing) — said, and the pick let go.
 *  - "Error: invalid origin" on /entry (DuckDuckGo's own injected scripts on iOS): not reported.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isRequestFailure, sheetLoadFailureMessage, classPickFailureMessage } from '../../packages/client/src/utils/requestFailure.ts';
import { isReporterNoise } from '../../packages/client/src/utils/reporterNoise.ts';

test('a request that got no answer, or an error page, reads as a request failure', () => {
  for (const m of ['API 404: /api/interpreter/entry-bundles', 'API 503: /api/x', 'Failed to fetch', 'Load failed',
    'FetchEvent.respondWith received an error: TypeError: Load failed', 'NetworkError when attempting to fetch resource.']) {
    assert.ok(isRequestFailure(new TypeError(m)), m);
  }
  assert.ok(!isRequestFailure(new Error('API 400: /api/x')));
  assert.ok(!isRequestFailure(new Error('Cannot read properties of undefined')));
});

test('what the sheet and the Class step say', () => {
  assert.match(sheetLoadFailureMessage(new Error('API 404: /api/interpreter/entry-bundles')), /rules server did not answer\. Reload/);
  assert.match(sheetLoadFailureMessage(new Error('Missing or insufficient permissions.')), /private/);
  assert.match(sheetLoadFailureMessage('weird'), /could not be loaded/);
  assert.equal(classPickFailureMessage('Warlock', new TypeError('Failed to fetch')), 'Warlock could not be loaded — check your connection and pick it again.');
});

test('"invalid origin" from a browser\'s own scripts is not a report; an error of ours mentioning an origin still is', () => {
  assert.ok(isReporterNoise('Error: invalid origin', undefined, 'https://heroic4e.com'));
  assert.ok(isReporterNoise('invalid origin', undefined, 'https://heroic4e.com'));
  assert.ok(!isReporterNoise('Error: invalid origin for the map share', undefined, 'https://heroic4e.com'));
});

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

test('the sheet catches all three restore paths; the Class step catches its pick and lets it go', () => {
  const sheet = src('pages/SheetPage.vue');
  assert.equal(sheet.split('toast.error(sheetLoadFailureMessage(err))').length - 1, 3);
  assert.doesNotMatch(sheet, /try \{ await store\.load\((?:loadId|lastId)\); \} finally/);
  const step = src('components/builder/steps/ClassStep.vue');
  assert.match(step, /try \{\s+await store\.setClass\(cls\.internalId\);\s+\} catch \(err\) \{[\s\S]{0,200}toast\.error\(classPickFailureMessage\(cls\.name, err\)\);\s+try \{ await store\.setClass\(null\); \}/);
});
