/**
 * O-OPS (Nov 3 2026): the error reporter's new noise filters (utils/reporterNoise.ts), each from the 30-day review
 * of error_reports — and the reports that must keep coming (anything that could be ours).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isExtensionOnlyStack, isReporterNoise } from '../../packages/client/src/utils/reporterNoise.js';

const ORIGIN = 'https://heroic4e.com';

test('an extension-only stack is noise (M_ID ×3, chrome-extension executors)', () => {
  const stack = "TypeError: Cannot read properties of undefined (reading 'M_ID')\n"
    + '    at Y (chrome-extension://abcdefghijklmnopabcdefghijklmnop/executors/200.js:1:761)\n'
    + '    at E (chrome-extension://abcdefghijklmnopabcdefghijklmnop/executors/200.js:1:1442)';
  assert.equal(isReporterNoise("Cannot read properties of undefined (reading 'M_ID')", stack, ORIGIN), true);
  for (const scheme of ['moz-extension', 'safari-web-extension', 'safari-extension']) {
    assert.equal(isExtensionOnlyStack(`x\n    at f (${scheme}://id/content.js:1:2)`, ORIGIN), true, scheme);
  }
});

test('a stack through an extension AND our code stays a report', () => {
  const mixed = 'TypeError: x is null\n'
    + '    at a (chrome-extension://id/inject.js:1:1)\n'
    + '    at b (https://heroic4e.com/assets/VttPage-BZILU8ZI.js:1:2000)';
  assert.equal(isReporterNoise('x is null', mixed, ORIGIN), false);
  assert.equal(isExtensionOnlyStack('x\n    at a (chrome-extension://id/inject.js:1:1)\n    at b (/assets/index-MfmSj3TZ.js:1:1)'), false);
  assert.equal(isExtensionOnlyStack('x\n    at a (chrome-extension://id/inject.js:1:1)\n    at b (http://localhost:5173/src/main.ts:1:1)'), false);
});

test('content-script and storage-wipe messages are noise', () => {
  assert.equal(isReporterNoise("TypeError: undefined is not an object (evaluating 'contentScriptData.init_ts')"), true);
  assert.equal(isReporterNoise('Error: Key not found: tabId'), true);
  assert.equal(isReporterNoise('Key not found: tabId'), true);
  assert.equal(isReporterNoise('Database deleted by request of the user'), true);
});

test('what could be ours keeps reporting', () => {
  for (const m of [
    "Cannot read properties of undefined (reading 'M_ID')",            // without the extension stack
    'Failed to fetch dynamically imported module: https://heroic4e.com/assets/BuilderPage-DDR2uBmN.js',
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource.',
    "can't access property \"nextSibling\", e is null",
    'Assertion failed: our own invariant',                              // not Firebase's prefix (0.8.351)
    'Missing or insufficient permissions.',
    "Cannot access 'L' before initialization",
    "Failed to execute 'writeText' on 'Clipboard': Document is not focused.",
    'Error: Key not found: tabIdx',
    'ResizeObserver loop completed with undelivered notifications.',
  ]) {
    assert.equal(isReporterNoise(m, `Error\n    at f (${ORIGIN}/assets/x-abc.js:1:1)`, ORIGIN), false, m);
  }
  assert.equal(isExtensionOnlyStack(null), false);
  assert.equal(isExtensionOnlyStack(''), false);
});

test('main.ts drops reporter noise before it takes a report slot', () => {
  const main = readFileSync(new URL('../../packages/client/src/main.ts', import.meta.url), 'utf8');
  const report = main.slice(main.indexOf('async function reportError('));
  const noise = report.indexOf('if (isReporterNoise(message, stack, window.location.origin)) return;');
  assert.ok(noise > 0, 'reportError asks isReporterNoise');
  assert.ok(noise < report.indexOf('errorCount++'), 'before the per-session cap counts it');
});

test('0.8.351: Firebase Auth "INTERNAL ASSERTION FAILED" is on the ignore list (decision 22), on its own prefix only', () => {
  for (const m of [
    'INTERNAL ASSERTION FAILED: Pending promise was never set',
    'Error: INTERNAL ASSERTION FAILED: Pending promise was never set',
    'FirebaseError: Firebase: INTERNAL ASSERTION FAILED: Expected a class definition',
  ]) assert.equal(isReporterNoise(m, `Error\n    at f (${ORIGIN}/assets/index-abc.js:1:1)`, ORIGIN), true, m);
  for (const m of ['Something INTERNAL ASSERTION FAILED later in the line', 'internal assertion failed']) {
    assert.equal(isReporterNoise(m, null, ORIGIN), false, m);
  }
});
