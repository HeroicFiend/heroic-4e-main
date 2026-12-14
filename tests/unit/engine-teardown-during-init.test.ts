/**
 * Leaving a map page while its canvas is still starting (lane client-1003, prod telemetry 0.8.329).
 *
 * Two reports, one phone, 0.4 s apart, on the Map Editor: "this._cancelResize is not a function" in the unmount hook,
 * then "Cannot read properties of null (reading 'style')" in the mount hook. Pixi v8's Application.init() is async;
 * the page unmounted before it resolved, `app.destroy()` threw (its resize plugin is set up inside init), the throw
 * skipped `engine = null`, and when init resolved the mount continued against the unmounted container. The VTT had
 * the same shape (a 0.8.284 report from a campaign table).
 *
 * Pixi needs a browser, so this pins the wiring, not a run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('the engine destroys the Pixi app only once its init has resolved, and init finishes a teardown that came first', () => {
  const engine = src('packages/client/src/engine/MapEditorEngine.ts');
  assert.match(engine, /this\.appReady = true;\s*\/\/[^\n]*\n\s*if \(this\.destroyed\) \{\s*this\.app\.destroy\(true, \{ children: true, texture: true \}\);\s*return;\s*\}/,
    'init: a destroy() that ran while the renderer was starting is finished here, and nothing is built');
  assert.match(engine, /if \(this\.appReady\) this\.app\.destroy\(true, \{ children: true, texture: true \}\);/,
    'destroy: Pixi is not asked to destroy an app whose init has not resolved');
  assert.match(engine, /get isDestroyed\(\): boolean \{ return this\.destroyed; \}/);
});

test('both map pages stop after the awaited init when the page has gone, and clear their engine before destroying it', () => {
  for (const page of ['packages/client/src/pages/MapEditorPage.vue', 'packages/client/src/pages/VttPage.vue']) {
    const s = src(page);
    assert.match(s, /const starting = new MapEditorEngine\(\);\s*engine = starting;\s*await starting\.init\(/, `${page}: the engine being started is held locally`);
    assert.match(s, /if \(engine !== starting \|\| starting\.isDestroyed[^)]*\) return;/, `${page}: nothing runs against a page that unmounted mid-init`);
    assert.match(s, /const leaving = engine;\s*engine = null;\s*leaving\?\.destroy\(\);/, `${page}: the page lets go of the engine even if its destroy throws`);
  }
  assert.match(src('packages/client/src/pages/VttPage.vue'), /await initEngine\(\);\s*\/\/[^\n]*\n\s*if \(liveDisposed\) return;/,
    'the table starts no listeners for a page that closed while the canvas was starting');
});
