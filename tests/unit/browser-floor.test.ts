/**
 * 0.8.317 round 2: the browser floor (O-OPS Nov 2026: dismissible). 0.8.351 (O-OPS-B, decision 18): the floor is
 * Safari 16.0 now — the rules grammar has no regex lookbehind left (scripts/check-no-lookbehind.mjs keeps it out of
 * every chunk) and the CSS target writes max-width breakpoints again — so index.html's classic script asks only for
 * module scripts (the app starts) and container queries (Safari 16.0: the layouts fit).
 * These tests run that script (public/browser-floor.js, loaded from index.html's head) against a fake page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../../packages/client/index.html', import.meta.url), 'utf8');
// The script is a file (packages/client/public/browser-floor.js) that index.html loads as a blocking classic script
// in the head — not inline, so the site's script policy never has to allow inline code.
const script = readFileSync(new URL('../../packages/client/public/browser-floor.js', import.meta.url), 'utf8');

type Fake = {
  id: string; attrs: Record<string, string>; style: { cssText: string }; innerHTML: string; children: Fake[];
  parentNode: { removeChild(el: Fake): void } | null; listeners: Record<string, () => void>;
  setAttribute(k: string, v: string): void; appendChild(el: Fake): void; addEventListener(ev: string, f: () => void): void;
};
function run({ lookbehind = true, noModule = true, bodyReady = true, containerQueries = true, cssSupports = true, stored = {} as Record<string, string>, storageThrows = false } = {}) {
  const inserted: Fake[] = [];
  let ready: (() => void) | null = null;
  const body = {
    firstChild: null,
    insertBefore: (el: Fake) => { inserted.push(el); el.parentNode = body; },
    removeChild: (el: Fake) => { inserted.splice(inserted.indexOf(el), 1); el.parentNode = null; },
  };
  const element = (): Fake => ({
    id: '', attrs: {}, style: { cssText: '' }, innerHTML: '', children: [], parentNode: null, listeners: {},
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    appendChild(el: Fake) { this.children.push(el); },
    addEventListener(ev: string, f: () => void) { this.listeners[ev] = f; },
  });
  const document = {
    body: bodyReady ? body : null,
    createElement: (tag: string) => tag === 'script' ? (noModule ? { noModule: false } : {}) : element(),
    getElementById: (id: string) => inserted.find(e => e.id === id) ?? null,
    addEventListener: (ev: string, f: () => void) => { if (ev === 'DOMContentLoaded') ready = f; },
  };
  // Safari before 16.4: the RegExp constructor refuses a lookbehind group (the script must not care any more).
  const OldRegExp = function (this: unknown, p: string) {
    if (p.includes('(?<=') || p.includes('(?<!')) throw new SyntaxError('Invalid regular expression: invalid group specifier name');
    return new RegExp(p);
  };
  const store = { ...stored };
  const localStorage = {
    getItem: (k: string) => { if (storageThrows) throw new Error('SecurityError'); return k in store ? store[k] : null; },
    setItem: (k: string, v: string) => { if (storageThrows) throw new Error('SecurityError'); store[k] = v; },
  };
  const window: Record<string, unknown> = { localStorage };
  // Safari before 16.0 has no container queries: CSS.supports says no.
  if (cssSupports) window.CSS = { supports: (prop: string, value: string) => prop === 'container-type' && value === 'inline-size' ? containerQueries : true };
  vm.runInNewContext(script, { window, document, RegExp: lookbehind ? RegExp : OldRegExp });
  return { inserted, window, store, fireReady: () => { (document as { body: unknown }).body = body; ready?.(); } };
}

test('a current browser sees nothing', () => {
  const r = run();
  assert.equal(r.inserted.length, 0);
  assert.equal(r.window.__h4eUnsupportedBrowser, undefined);
});

test('Safari 16.0–16.3 (no lookbehind, container queries) sees nothing now — its chunks parse and its errors are reported', () => {
  const r = run({ lookbehind: false });
  assert.equal(r.inserted.length, 0);
  assert.equal(r.window.__h4eUnsupportedBrowser, undefined);
});

test('a browser without module scripts (the app can never start) gets the notice at the top of the page, and the app is told', () => {
  const r = run({ noModule: false });
  assert.equal(r.inserted.length, 1);
  const bar = r.inserted[0];
  assert.equal(bar.id, 'h4e-old-browser');
  assert.equal(bar.attrs.role, 'alert');
  assert.match(bar.innerHTML, /too old for Heroic 4e/);
  assert.match(bar.innerHTML, /Safari 16 or newer/);
  assert.match(bar.innerHTML, /iOS 16 or newer/);
  assert.match(bar.innerHTML, /Chrome, Firefox or Edge/);
  assert.doesNotMatch(bar.innerHTML, /16\.4/, 'the 16.4 floor is gone');
  assert.equal(bar.children.length, 1, 'with a dismiss button');
  assert.equal(bar.children[0].attrs['aria-label'], 'Dismiss this notice');
  assert.equal(r.window.__h4eUnsupportedBrowser, true);
});

test('before <body> exists it waits for DOMContentLoaded, and shows once', () => {
  const r = run({ noModule: false, bodyReady: false });
  assert.equal(r.inserted.length, 0);
  r.fireReady();
  assert.equal(r.inserted.length, 1);
});

test('the script is ES5 with no regex at all, sits before the app bundle, and leaves the SEO anchor alone', () => {
  assert.doesNotMatch(script, /=>|\blet\b|\bconst\b|`/);
  assert.doesNotMatch(script, /[=(,:]\s*\/[^/*]/, 'no regex literal');
  assert.ok(!script.includes('(?<'), 'no lookbehind test left');
  const tag = '<script src="/browser-floor.js"></script>';
  assert.ok(html.includes(tag), 'index.html loads the floor script');
  assert.ok(html.indexOf(tag) < html.indexOf('</head>'), 'in the head: it runs before the page body and the app');
  assert.ok(html.indexOf(tag) < html.indexOf('<script type="module" src="/src/main.ts">'));
  // No inline executable script is left in the shell (the structured-data block is data, never run).
  const inline = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .filter(m => m[2].trim() && !/type="application\/ld\+json"/.test(m[1] ?? ''));
  assert.deepEqual(inline.map(m => m[0].slice(0, 60)), []);
  assert.match(html, /<div id="app"><\/div>/, 'entrySeo.injectIntoShell anchors on the empty #app div');
});

test('a browser without container queries (before Safari 16.0) gets the layout notice — feature-tested', () => {
  const r = run({ containerQueries: false });
  assert.equal(r.inserted.length, 1);
  assert.match(r.inserted[0].innerHTML, /out of date for Heroic 4e/);
  assert.match(r.inserted[0].innerHTML, /may not fit the screen/);
  assert.match(r.inserted[0].innerHTML, /Safari 16 or newer/);
  // its chunks parse, so main.ts keeps reporting everything it throws
  assert.equal(r.window.__h4eUnsupportedBrowser, undefined);
  // missing both: the blank-pages notice wins
  const both = run({ containerQueries: false, noModule: false });
  assert.match(both.inserted[0].innerHTML, /too old for Heroic 4e/);
  assert.equal(both.window.__h4eUnsupportedBrowser, true);
  // no CSS.supports at all: the module test decides
  assert.equal(run({ cssSupports: false }).inserted.length, 0);
});

test('dismissing the notice removes it and remembers that on this browser; the app still knows', () => {
  const r = run({ noModule: false });
  const bar = r.inserted[0];
  bar.children[0].listeners.click();
  assert.equal(r.inserted.length, 0, 'gone from the page');
  assert.equal(r.store['h4e-old-browser-dismissed'], '1');
  const again = run({ noModule: false, stored: { 'h4e-old-browser-dismissed': '1' } });
  assert.equal(again.inserted.length, 0, 'not shown on the next visit');
  assert.equal(again.window.__h4eUnsupportedBrowser, true, 'main.ts still mutes the floor failures');
});

test('with storage blocked the notice still shows, and dismiss still closes it (for this visit)', () => {
  const r = run({ noModule: false, storageThrows: true });
  assert.equal(r.inserted.length, 1);
  r.inserted[0].children[0].listeners.click();
  assert.equal(r.inserted.length, 0);
});

test('the floor test reads features, never the user agent', () => {
  assert.doesNotMatch(script, /userAgent|navigator\./);
  assert.ok(script.includes("window.CSS.supports('container-type', 'inline-size')"));
  assert.ok(script.includes("'noModule' in document.createElement('script')"));
});

test('main.ts neither reloads for nor reports such a browser\'s chunk failures (they are the known floor)', () => {
  const main = readFileSync(new URL('../../packages/client/src/main.ts', import.meta.url), 'utf8');
  const flag = main.indexOf('const unsupportedBrowser = (window as Window & { __h4eUnsupportedBrowser?: boolean }).__h4eUnsupportedBrowser === true;');
  assert.ok(flag > 0 && flag < main.indexOf("window.addEventListener('vite:preloadError'"), 'read before any handler is installed');
  // only the failures the floor explains are muted — anything else such a browser throws is still a report
  const report = main.slice(main.indexOf('async function reportError('));
  assert.match(report.slice(0, 300), /if \(unsupportedBrowser && isFloorFailure\(message, errorName\)\) return;/);
  assert.match(main, /function isFloorFailure\(message: string, errorName\?: string\): boolean \{\s*return errorName === 'SyntaxError' \|\| \/invalid regular expression\|invalid group specifier\/i\.test\(message\)\s*\|\| isChunkLoadError\(message\);/);
  // a chunk that fails to PARSE on old Safari also raises vite:preloadError — no stale-chunk reload or bar for it
  assert.match(main, /if \(unsupportedBrowser \|\| isStaleReloadStarted\(\)\) return;/);
  assert.match(main, /if \(!unsupportedBrowser && !isStaleReloadStarted\(\)\) recoverChunkFailure\(\);/);
});
