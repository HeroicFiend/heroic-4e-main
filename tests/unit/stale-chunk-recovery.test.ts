/**
 * 0.8.317 round 2: a dynamic import that fails in a stale tab ("Failed to fetch dynamically imported module
 * …/assets/router-*.js") takes one path — a reload already under way covers it, at a table the bar asks, anywhere
 * else one guarded reload, and a failure the reload did not cure gets the bar — instead of an unhandled rejection.
 * The router-*.js cluster itself was a facade chunk main.ts created by importing the router dynamically.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  STALE_CHUNK_MESSAGE, chunkFailureWorthReporting, handleChunkFailure, hideReleaseBar, showStaleChunkBar,
  type ChunkFailureDeps,
} from '../../packages/client/src/utils/releaseNudge.js';

function deps(over: Partial<{ started: boolean; atTable: boolean; reloadOk: boolean }> = {}) {
  const calls = { reload: 0, nudge: 0 };
  const d: ChunkFailureDeps = {
    reloadStarted: () => over.started ?? false,
    atTheTable: () => over.atTable ?? false,
    tryReload: () => { calls.reload++; return over.reloadOk ?? true; },
    nudge: () => { calls.nudge++; },
  };
  return { d, calls };
}

test('away from a table: one guarded reload', () => {
  const { d, calls } = deps();
  assert.equal(handleChunkFailure(d), 'reloading');
  assert.deepEqual(calls, { reload: 1, nudge: 0 });
});

test('a reload already under way covers every later chunk error', () => {
  const { d, calls } = deps({ started: true });
  assert.equal(handleChunkFailure(d), 'ignored');
  assert.deepEqual(calls, { reload: 0, nudge: 0 });
});

test('at a table it never reloads under live play — the bar asks', () => {
  const { d, calls } = deps({ atTable: true });
  assert.equal(handleChunkFailure(d), 'nudged');
  assert.deepEqual(calls, { reload: 0, nudge: 1 });
});

test('when the guard refuses (a reload a moment ago did not cure it) the bar asks', () => {
  const { d, calls } = deps({ reloadOk: false });
  assert.equal(handleChunkFailure(d), 'nudged');
  assert.deepEqual(calls, { reload: 1, nudge: 1 });
});

test('only an uncured failure away from a table is worth a report', () => {
  assert.equal(chunkFailureWorthReporting('nudged', false), true);
  assert.equal(chunkFailureWorthReporting('nudged', true), false);
  assert.equal(chunkFailureWorthReporting('reloading', false), false);
  assert.equal(chunkFailureWorthReporting('ignored', false), false);
});

test('the stale-chunk bar: its own words, Reload reloads, Not now takes it down', () => {
  type El = { id: string; tag: string; textContent: string; children: El[]; style: { cssText: string }; attrs: Record<string, string>;
    listeners: Record<string, () => void>; type?: string; setAttribute(k: string, v: string): void; append(...c: El[]): void;
    addEventListener(k: string, f: () => void): void; remove(): void };
  const body: El[] = [];
  const make = (tag: string): El => ({
    id: '', tag, textContent: '', children: [], style: { cssText: '' }, attrs: {}, listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); },
    addEventListener(k, f) { this.listeners[k] = f; }, remove() { body.splice(body.indexOf(this), 1); },
  });
  const g = globalThis as unknown as { document?: unknown };
  const had = g.document;
  g.document = {
    createElement: make,
    getElementById: (id: string) => body.find(e => e.id === id) ?? null,
    body: { appendChild: (e: El) => { body.push(e); } },
  };
  try {
    let reloads = 0;
    showStaleChunkBar(() => { reloads++; });
    assert.equal(body.length, 1);
    const bar = body[0];
    assert.equal(bar.attrs.role, 'status');
    assert.equal(bar.children[0].textContent, STALE_CHUNK_MESSAGE);
    const [, reload, notNow] = bar.children;
    assert.equal(reload.textContent, 'Reload');
    reload.listeners.click();
    assert.equal(reloads, 1);
    assert.equal(notNow.textContent, 'Not now');
    notNow.listeners.click();
    assert.equal(body.length, 0);
    showStaleChunkBar(() => {});
    showStaleChunkBar(() => {});
    assert.equal(body.length, 1, 'a second failure replaces the bar, never stacks it');
    hideReleaseBar();
  } finally {
    g.document = had;
  }
});

test('main.ts: the router helpers are static imports — no facade chunk to 404 — and every handler takes the one path', () => {
  const main = readFileSync(new URL('../../packages/client/src/main.ts', import.meta.url), 'utf8');
  const code = main.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(code, /import router, \{[\s\S]*?isChunkLoadError, recoverFromStaleChunk, isStaleReloadStarted,[\s\S]*?\} from '\.\/router\/index\.js';/);
  assert.doesNotMatch(code, /import\(\s*['"`]\.\/router\/index\.js['"`]\s*\)/);
  assert.doesNotMatch(code, /import\(\s*['"`]\.\/utils\/releaseNudge\.js['"`]\s*\)/);
  // vite:preloadError waits a tick (router.onError first), no longer swallows the error, and is the ONE place a
  // chunk failure is reported — only when a reload did not cure it away from a table
  const preload = code.slice(code.indexOf("window.addEventListener('vite:preloadError'"), code.indexOf('function looksLikeBackdrop'));
  assert.match(preload, /setTimeout\(\(\) => \{\s*if \(unsupportedBrowser \|\| isStaleReloadStarted\(\)\) return;/);
  assert.match(preload, /if \(!chunkFailureWorthReporting\(recoverChunkFailure\(\), atTable\)\) return;/);
  // 0.8.351: through the automated-load gate (utils/chunkReportGate.ts), which then files the same report
  assert.match(preload, /void reportChunkFailure\(err\);/);
  const gate = code.slice(code.indexOf('async function reportChunkFailure('), code.indexOf('let lastChunkRecoveryLogAt'));
  assert.match(gate, /if \(chunkReportLooksAutomated\(\{ interacted: hasInteracted\(\), signedIn: await signedInNow\(\) \}\)\) return;/);
  assert.match(gate, /reportError\(err\.message, 'vite:preloadError'/);
  assert.doesNotMatch(preload, /preventDefault/);
  // both error handlers only recover a chunk error — they return before any report
  const vueHandler = code.slice(code.indexOf('app.config.errorHandler'), code.indexOf("window.addEventListener('unhandledrejection'"));
  assert.match(vueHandler, /if \(isChunkLoadError\(e\.message\)\) \{ recoverChunkErrorFromHandler\(\); return; \}/);
  assert.ok(vueHandler.indexOf('recoverChunkErrorFromHandler()') < vueHandler.indexOf('reportError('));
  const rejection = code.slice(code.indexOf("window.addEventListener('unhandledrejection'"), code.indexOf("app.mount('#app')"));
  assert.match(rejection, /if \(isChunkLoadError\(msg\)\) \{ recoverChunkErrorFromHandler\(\); return; \}/);
  assert.ok(rejection.indexOf('recoverChunkErrorFromHandler()') < rejection.indexOf('reportError('));
  // web vitals: nothing left un-caught
  const vitals = code.slice(code.indexOf("import('web-vitals')"));
  assert.match(vitals, /logAnalyticsEvent\('web_vital'[\s\S]*?\}\)\.catch\(/);
});

test('router: one guard, and a page that started a reload says so', () => {
  const router = readFileSync(new URL('../../packages/client/src/router/index.ts', import.meta.url), 'utf8');
  const fn = router.slice(router.indexOf('export function recoverFromStaleChunk'), router.indexOf('router.onError((err'));
  assert.match(fn, /if \(staleReloadStarted\) return false;/);
  assert.ok(fn.indexOf('staleReloadStarted = true;') < fn.indexOf('window.location.href ='));
  assert.match(router, /export function isStaleReloadStarted\(\): boolean \{\s*return staleReloadStarted;/);
});
