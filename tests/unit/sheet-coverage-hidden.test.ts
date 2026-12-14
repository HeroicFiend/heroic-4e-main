/**
 * Owner's call (the maintainer, 2026-09-12, hotfix/hide-coverage-20260912): players found the HUD's
 * "Sheet: N automated · N controls · N no play effect · N noted · see the Log" line, and the public
 * /proving-grounds/coverage page its "no play effect" part links to, confusing. Both are hidden behind
 * one flag -- `SHOW_SHEET_COVERAGE_LINE` in engineUi.ts -- read by both ProvingRunHud.vue and
 * router/index.ts, so one flip restores both surfaces. Nothing behind them moved: the sheet summary,
 * the Log entries (heroSetup.ts's `sheetSummaryLines`, pinned separately by proving-hero-setup.test.ts),
 * the published residual data and the audit scripts are all untouched.
 *
 * Neither surface can be mounted/resolved in this suite without a DOM (ProvingRunHud is an SFC; and
 * router/index.ts calls vue-router's createWebHistory() at import time, which reads `window`
 * immediately) -- so, matching rest-surges-banner.test.ts's approach of slicing a block out of its own
 * source, this pins the wiring in the raw files: the render/route are OFF, and the computed parts and
 * the real route are still there underneath, ready for the flag to flip back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHOW_SHEET_COVERAGE_LINE } from '../../packages/client/src/components/proving/engineUi.js';

const hud = readFileSync(new URL('../../packages/client/src/components/proving/ProvingRunHud.vue', import.meta.url), 'utf8');
const hudScript = hud.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
// Greedy: the SFC's own <template> nests several `<template v-if="...">` blocks (Vue's grouping
// wrapper), each closed by its own </template> — a lazy match would stop at the first of those
// instead of the outer tag's real close, well before the "active" state section below.
const hudTemplate = hud.match(/<template>([\s\S]*)<\/template>/)![1];
const router = readFileSync(new URL('../../packages/client/src/router/index.ts', import.meta.url), 'utf8');

test('the flag is off: the Sheet line and the coverage route are pinned hidden for now', () => {
  assert.equal(SHOW_SHEET_COVERAGE_LINE, false,
    'flip this pin only alongside actually turning the Sheet line / coverage route back on');
});

test('the HUD template gates the Sheet line on the flag; the computed parts still run underneath', () => {
  assert.match(hudScript, /import \{[^}]*SHOW_SHEET_COVERAGE_LINE[^}]*\} from '\.\/engineUi\.js';/,
    'ProvingRunHud must import the flag from engineUi.js');
  assert.match(hudTemplate, /<p v-if="SHOW_SHEET_COVERAGE_LINE && sheetParts"/,
    'the Sheet line paragraph must be gated behind the flag, not rendered unconditionally');
  // ON assertion: sheetParts/sheetLine keep computing regardless of the flag -- only the render is gated,
  // so the machinery (and a future flip back to true) stays proven.
  assert.match(hudScript, /const sheetParts = computed\(/, 'sheetParts must still be computed (kept, not deleted)');
  assert.match(hudScript, /const sheetLine = computed\(/, 'sheetLine must still be computed (kept, not deleted)');
  assert.match(hudScript, /link: '\/proving-grounds\/coverage'/,
    'the noPlayEffect part must still carry its link to the residual -- only the render is hidden');
});

test('the coverage route stays wired behind the same flag and redirects while it is off', () => {
  assert.match(router, /import \{ SHOW_SHEET_COVERAGE_LINE \} from '\.\.\/components\/proving\/engineUi\.js';/,
    'the router must import the same flag ProvingRunHud reads, so one flip restores both surfaces');
  assert.match(router, /SHOW_SHEET_COVERAGE_LINE\s*\n\s*\?/, 'the coverage route must branch on the flag');
  // ON assertion: the real route (name + page component) stays defined for when the flag flips back.
  assert.match(router, /name: 'proving-coverage'/, 'the route name must stay defined for when the flag is on');
  assert.match(router, /component: \(\) => import\('\.\.\/pages\/ProvingCoveragePage\.vue'\)/,
    'the page component must stay wired -- the component file is never deleted');
  assert.match(router, /redirect: '\/proving-grounds'/, 'the OFF branch must redirect rather than 404');
});
