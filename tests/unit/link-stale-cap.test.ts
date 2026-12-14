/**
 * Delve telemetry: `link_stale` from an abandoned tab is capped per tab (0.8.306, e46bb535 — one run had
 * emitted 40 in 39 minutes, once a minute, each re-subscribe restarting the episode). Field check on
 * 2026-09-23: every run before the cap sent up to 40 (the per-event session cap); the one run since, on
 * 0.8.316, sent exactly 3. This pins the cap and keeps the re-subscribe — the link repair — outside it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('link_stale: three emits per tab; the re-subscribe still runs every episode', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /const PROVING_LINK_STALE_EMIT_CAP = 3;/);
  const watcher = vtt.slice(vtt.indexOf('watch(provingLinkStale, (stale) => {'));
  const body = watcher.slice(0, watcher.indexOf('\n});') + 4);
  const capIf = body.indexOf('if (provingLinkStaleEmits < PROVING_LINK_STALE_EMIT_CAP) {');
  const emit = body.indexOf("provingTrack('link_stale'");
  const resub = body.indexOf('engineClient.resubscribe();');
  assert.ok(capIf > 0 && emit > capIf, 'the emit sits inside the cap');
  assert.ok(resub > body.indexOf('}', emit), 're-subscribing is not capped');
  assert.equal((vtt.match(/provingTrack\('link_stale'/g) ?? []).length, 1, 'no second, uncapped emitter');
  // the per-event session cap in the telemetry module stays as the backstop
  const tel = readFileSync(new URL('../../packages/client/src/proving/telemetry.ts', import.meta.url), 'utf8');
  assert.match(tel, /const CAP_PER_EVENT = 40;/);
});
