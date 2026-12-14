/**
 * Header Builders menu on iPad (4e Discord). Below 1440px the header
 * nav is overflow:hidden, which clipped the absolutely placed menu to nothing;
 * and iPadOS sends no document click for a tap on plain content, so it never
 * closed from a tap elsewhere. Browser check: scripts/qa-tmp/laneE-ipad-menus.mjs
 * (WebKit, hasTouch, 820x1180 / 1180x820 / 1366x1024 / 1500x900).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../packages/client/src/layouts/AppLayout.vue', import.meta.url), 'utf8');

test('Builders menu is placed position:fixed from its trigger, so the clipped nav cannot hide it', () => {
  assert.match(src, /ref="buildersTrigger"/);
  assert.match(src, /@click="toggleBuildersMenu"/);
  assert.match(src, /position: 'fixed', top: buildersMenuPos\.top/);
});

test('Builders menu closes on a pointerdown outside it (taps on iPad send no document click)', () => {
  assert.match(src, /document\.addEventListener\('pointerdown', onDocClickForBuilders, true\)/);
  assert.doesNotMatch(src, /document\.addEventListener\('click', onDocClickForBuilders/);
});
