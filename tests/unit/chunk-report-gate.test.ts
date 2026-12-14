/**
 * 0.8.351 (decision 22): a chunk failure that a reload did not cure is reported unless the load looks automated —
 * nobody touched the page in this tab session AND nobody is signed in (packages/client/src/utils/chunkReportGate.ts,
 * wired in main.ts's vite:preloadError listener).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkReportLooksAutomated, trackInteraction, INTERACTED_KEY, INTERACTION_EVENTS,
} from '../../packages/client/src/utils/chunkReportGate.js';

function fakeTarget() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener(ev: string, fn: () => void) { (listeners.get(ev) ?? listeners.set(ev, new Set()).get(ev)!).add(fn); },
    removeEventListener(ev: string, fn: () => void) { listeners.get(ev)?.delete(fn); },
    fire(ev: string) { for (const fn of [...(listeners.get(ev) ?? [])]) fn(); },
    count() { return [...listeners.values()].reduce((n, s) => n + s.size, 0); },
  };
}
function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}

test('dropped only when nobody touched the page and nobody is signed in', () => {
  assert.equal(chunkReportLooksAutomated({ interacted: false, signedIn: false }), true);
  assert.equal(chunkReportLooksAutomated({ interacted: true, signedIn: false }), false, 'a player clicked to get there');
  assert.equal(chunkReportLooksAutomated({ interacted: false, signedIn: true }), false, 'a signed-in player on a stale tab');
  assert.equal(chunkReportLooksAutomated({ interacted: true, signedIn: true }), false);
});

test('a pointer, key or touch counts; it is remembered across the guarded reload; listeners go after the first hit', () => {
  for (const ev of INTERACTION_EVENTS) {
    const t = fakeTarget();
    const st = fakeStorage();
    const interacted = trackInteraction(t, st);
    assert.equal(interacted(), false);
    t.fire('scroll');
    assert.equal(interacted(), false, 'scrolling is not a person');
    t.fire(ev);
    assert.equal(interacted(), true, ev);
    assert.equal(st.m.get(INTERACTED_KEY), '1');
    assert.equal(t.count(), 0, 'listeners removed');
    // the page after the reload reads it back from sessionStorage and installs no listeners
    const t2 = fakeTarget();
    const again = trackInteraction(t2, st);
    assert.equal(again(), true);
    assert.equal(t2.count(), 0);
  }
});

test('storage that throws falls back to memory', () => {
  const t = fakeTarget();
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  const interacted = trackInteraction(t, broken);
  assert.equal(interacted(), false);
  t.fire('keydown');
  assert.equal(interacted(), true);
  assert.equal(trackInteraction(fakeTarget(), null)(), false);
});
