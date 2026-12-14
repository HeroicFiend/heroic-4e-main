/**
 * The stale-tab nudge.
 *
 * A user reported a missing export row that had shipped the day before — their tab was simply still on the old
 * bundle, and the 12-second toast that was supposed to have told them left no trace either way. The bar now
 * stays until it is acted on, returns once after a dismissal, holds off while the player is at a table, and
 * logs every appearance so "did it fire?" is answerable.
 *
 * Driven here with a fake `meta/release` snapshot: no Firestore, no DOM.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReleaseNudge, isAtTheTable, type ReleaseNudgeDeps } from '../../packages/client/src/utils/releaseNudge.js';

function harness(opts: { busy?: boolean; current?: string } = {}) {
  const shown: string[] = [];
  const hidden: number[] = [];
  const logged: Array<[string, string]> = [];
  let reloads = 0;
  let busy = opts.busy ?? false;
  const deps: ReleaseNudgeDeps = {
    currentVersion: opts.current ?? '0.8.305',
    isBusy: () => busy,
    show: (v) => { shown.push(v); },
    hide: () => { hidden.push(1); },
    log: (action, version) => { logged.push([action, version]); },
    reload: () => { reloads += 1; },
  };
  const nudge = createReleaseNudge(deps);
  return {
    nudge, shown, logged,
    reloads: () => reloads,
    setBusy: (b: boolean) => { busy = b; },
    actions: () => logged.map(l => l[0]),
  };
}

/** A `meta/release` document, as the snapshot hands it over. */
const snapshot = (version?: string) => ({ data: () => (version ? { version } : undefined) });

test('a newer version shows the bar once and logs it', () => {
  const h = harness();
  h.nudge.onRelease(snapshot('0.8.306').data()?.version);
  assert.deepEqual(h.shown, ['0.8.306']);
  assert.deepEqual(h.logged, [['shown', '0.8.306']]);
  assert.equal(h.nudge.isVisible(), true);
});

test('the running version, an empty doc and a repeat snapshot change nothing', () => {
  const h = harness();
  h.nudge.onRelease('0.8.305');            // the version this tab is on
  h.nudge.onRelease(snapshot().data()?.version); // an empty meta/release
  h.nudge.onRelease(undefined);
  h.nudge.onRelease('   ');
  assert.deepEqual(h.shown, []);
  h.nudge.onRelease('0.8.306');
  h.nudge.onRelease('0.8.306');            // the snapshot fires again on reconnect
  assert.deepEqual(h.shown, ['0.8.306'], 'one bar per version, however many snapshots arrive');
});

test('it stays put: a route change while visible does not re-show or duplicate', () => {
  const h = harness();
  h.nudge.onRelease('0.8.306');
  h.nudge.onRouteChange();
  h.nudge.onRouteChange();
  assert.deepEqual(h.shown, ['0.8.306']);
  assert.equal(h.nudge.isVisible(), true);
});

test('dismissed once, it comes back on the next route change — and only once more', () => {
  const h = harness();
  h.nudge.onRelease('0.8.306');
  h.nudge.dismiss();
  assert.equal(h.nudge.isVisible(), false);
  h.nudge.onRouteChange();
  assert.deepEqual(h.shown, ['0.8.306', '0.8.306'], 'one re-show');
  h.nudge.dismiss();
  h.nudge.onRouteChange();
  h.nudge.onRouteChange();
  assert.equal(h.shown.length, 2, 'a second dismissal is final for this version');
  assert.equal(h.nudge.pendingVersion(), null);
  assert.deepEqual(h.actions(), ['shown', 'dismissed', 'shown', 'dismissed']);
});

test('never over a live table — it waits for the player to navigate away', () => {
  const h = harness({ busy: true });
  h.nudge.onRelease('0.8.306');
  assert.deepEqual(h.shown, [], 'no bar over the VTT');
  assert.deepEqual(h.actions(), ['deferred']);
  h.nudge.onRouteChange();                       // still at the table
  h.nudge.onRouteChange();
  assert.deepEqual(h.actions(), ['deferred'], 'one deferral logged, not one per route change');
  h.setBusy(false);
  h.nudge.onRouteChange();                       // left the table
  assert.deepEqual(h.shown, ['0.8.306']);
  assert.deepEqual(h.actions(), ['deferred', 'shown']);
});

test('Reload logs the press and reloads', () => {
  const h = harness();
  h.nudge.onRelease('0.8.306');
  h.nudge.reload();
  assert.equal(h.reloads(), 1);
  assert.deepEqual(h.actions(), ['shown', 'reload']);
  assert.equal(h.nudge.isVisible(), false);
  assert.equal(h.nudge.pendingVersion(), null);
  h.nudge.onRouteChange();
  assert.equal(h.shown.length, 1, 'nothing comes back after a reload was asked for');
});

test('a second deploy while the first bar is up takes over', () => {
  const h = harness();
  h.nudge.onRelease('0.8.306');
  h.nudge.dismiss();
  h.nudge.onRelease('0.8.307');
  assert.deepEqual(h.shown, ['0.8.306', '0.8.307']);
  assert.equal(h.nudge.pendingVersion(), '0.8.307');
});

test('dismiss before anything is showing is a no-op', () => {
  const h = harness();
  h.nudge.dismiss();
  assert.deepEqual(h.logged, []);
});

test('the busy routes are the two places play happens', () => {
  assert.equal(isAtTheTable('/campaign/:campaignId/vtt'), true);
  assert.equal(isAtTheTable('/proving-grounds/board'), true);
  assert.equal(isAtTheTable('/proving-grounds'), false);
  assert.equal(isAtTheTable('/builder'), false);
  assert.equal(isAtTheTable('/sheet'), false);
  assert.equal(isAtTheTable('/campaign/:campaignId'), false);
  assert.equal(isAtTheTable('/'), false);
});
